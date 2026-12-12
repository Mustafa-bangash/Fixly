import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/authRoutes.js';
import repairRequestRoutes from '../src/routes/repairRequestRoutes.js';
import * as auth from '../src/services/authService.js';
import * as pendingService from '../src/services/pendingProviderService.js';
import * as otpService from '../src/services/otpService.js';
import { sendVerificationEmail, sendPasswordResetEmail } from '../src/services/emailService.js';
import { signupLimiter, loginLimiter, otpRequestLimiter, otpVerifyLimiter, pendingRegistrationStatusLimiter } from '../src/middleware/rateLimitMiddleware.js';

// Real controllers, services, bcrypt, JWT, cookies and route middleware. Only
// persistence and outgoing Brevo requests are replaced; no app startup jobs run.
const networkFetch = globalThis.fetch;
const envNames = ['JWT_SECRET', 'JWT_EXPIRES_IN', 'BREVO_API_KEY', 'BREVO_SENDER_EMAIL', 'NODE_ENV'];
const previousEnv = Object.fromEntries(envNames.map(key => [key, process.env[key]]));
const originals = { user: {}, otpCode: {}, pendingProviderRegistration: {}, transaction: prisma.$transaction, quotaSafetyUpdate: prisma.emailQuotaSafety.updateMany };
let pending, users, profiles, codes, sent, mailMode, conflict, databaseFailure, failUserUpdate;
let server, base, nextId, lockTail = Promise.resolve();
const signup = { fullName: ' Test Provider ', email: ' Provider@Example.com ', phone: '03001234567', password: 'OriginalPassword!' };
const publicKeys = ['id', 'role', 'fullName', 'email', 'phone', 'isVerified', 'profilePhotoUrl', 'createdAt'];
const neutral = { message: 'If this email belongs to an unverified account, a verification code will be sent if eligible.' };
const clone = value => value == null ? value : structuredClone(value);
function matches(row, where = {}) {
  return !!row && Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some(item => matches(row, item));
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      return Object.entries(value).every(([op, bound]) => ({
        gt: () => row[key] > bound, gte: () => row[key] >= bound,
        lt: () => row[key] < bound, lte: () => row[key] <= bound,
      })[op]());
    }
    return row[key] === value;
  });
}
function project(row, select) {
  if (!row) return null;
  return clone(select ? Object.fromEntries(Object.keys(select).map(key => [key, row[key]])) : row);
}
async function fixture(role = 'PROVIDER', verified = true) {
  const row = { id: `user-${++nextId}`, role, fullName: 'Fixture User', email: `${role.toLowerCase()}@example.com`, phone: `0300000000${nextId}`, passwordHash: await bcrypt.hash(signup.password, 4), isVerified: verified, tokenVersion: 0, profilePhotoUrl: null, createdAt: new Date(), updatedAt: new Date(), privateFutureField: 'must not escape' };
  users.push(row);
  return row;
}
async function request(path, body, { cookie, method = 'POST', token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await networkFetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text(), cookie: response.headers.get('set-cookie'), headers: response.headers };
}
function quiet(method, action) {
  const original = console[method];
  const logs = [];
  console[method] = (...args) => logs.push(args);
  return Promise.resolve().then(() => action(logs)).finally(() => { console[method] = original; });
}
const wrongCode = code => code === '111111' ? '222222' : '111111';

before(async () => {
  prisma.emailQuotaSafety.updateMany = async () => ({});
  process.env.JWT_SECRET = 'isolated-provider-auth-test-secret';
  process.env.JWT_EXPIRES_IN = '1h';
  process.env.BREVO_API_KEY = 'fake-brevo-key';
  process.env.BREVO_SENDER_EMAIL = 'test@example.invalid';
  process.env.NODE_ENV = 'test';
  const methods = {
    pendingProviderRegistration: {
      findUnique: async ({ where }) => clone(pending.find(row => matches(row, where)) || null),
      create: async ({ data }) => {
        if (conflict || pending.some(row => row.email === data.email)) throw { code: 'P2002' };
        const row = { id: `pending-${++nextId}`, attemptCount: 0, requestTimes: [], createdAt: new Date(), ...data };
        pending.push(row); return clone(row);
      },
      update: async ({ where, data }) => {
        const row = pending.find(item => matches(item, where));
        for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === 'object' && 'increment' in value ? row[key] + value.increment : value;
        return clone(row);
      },
      delete: async ({ where }) => { const row = pending.find(item => matches(item, where)); pending = pending.filter(item => !matches(item, where)); return clone(row); },
      deleteMany: async ({ where }) => { const count = pending.filter(item => matches(item, where)).length; pending = pending.filter(item => !matches(item, where)); return { count }; },
    },
    user: {
      findFirst: async ({ where, select }) => {
        if (databaseFailure) throw new Error('secret query password OTP bearer-token');
        return project(users.find(row => matches(row, where)), select);
      },
      findUnique: async ({ where, select }) => project(users.find(row => matches(row, where)), select),
      create: async ({ data, select }) => {
        if (conflict || users.some(row => row.email === data.email || row.phone === data.phone)) throw { code: 'P2002' };
        const row = { id: `user-${++nextId}`, tokenVersion: 0, isVerified: false, profilePhotoUrl: null, createdAt: new Date(), ...data };
        if (data.providerProfile) profiles.push({ userId: row.id, isVerified: false });
        delete row.providerProfile;
        delete row.customerProfile;
        users.push(row);
        return project(row, select);
      },
      update: async ({ where, data }) => {
        if (failUserUpdate) throw new Error('simulated transaction failure');
        const row = users.find(item => matches(item, where));
        for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === 'object' ? row[key] + value.increment : value;
        return clone(row);
      },
    },
    otpCode: {
      findFirst: async ({ where }) => clone(codes.filter(row => matches(row, where)).sort((a, b) => b.createdAt - a.createdAt)[0] || null),
      count: async ({ where }) => codes.filter(row => matches(row, where)).length,
      create: async ({ data }) => {
        const row = { id: `otp-${++nextId}`, createdAt: new Date(), isUsed: false, ...data };
        codes.push(row); return clone(row);
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const row of codes.filter(item => matches(item, where))) {
          for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === 'object' ? row[key] + value.increment : value;
          count++;
        }
        return { count };
      },
    },
  };
  for (const [model, entries] of Object.entries(methods)) {
    for (const [name, replacement] of Object.entries(entries)) {
      originals[model][name] = prisma[model][name];
      prisma[model][name] = replacement;
    }
  }
  prisma.$transaction = async operation => {
    const previous = lockTail;
    let release;
    lockTail = new Promise(resolve => { release = resolve; });
    await previous;
    const snapshot = clone({ users, codes, profiles, pending });
    const tx = { pendingProviderRegistration: prisma.pendingProviderRegistration, user: prisma.user, otpCode: prisma.otpCode, $queryRaw: async (_sql, userId) => users.filter(row => row.id === userId).map(({ id }) => ({ id })) };
    try { return await operation(tx); }
    catch (error) { ({ users, codes, profiles, pending } = snapshot); throw error; }
    finally { release(); }
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    const body = JSON.parse(options.body);
    sent.push(body);
    if (mailMode === 'throw') throw new Error('secret recipient OTP token provider-error');
    if (mailMode === 'reject') return { ok: false, status: 503, text: async () => { throw new Error('Provider body must not be read or logged'); } };
    return { ok: true, status: 201 };
  };
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api/auth', routes);
  app.use('/api/repair-requests', repairRequestRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}/api/auth`;
});
beforeEach(() => {
  pending = []; users = []; profiles = []; codes = []; sent = []; nextId = 0;
  mailMode = 'ok'; conflict = databaseFailure = failUserUpdate = false;
  for (const limiter of [signupLimiter, loginLimiter, otpRequestLimiter, otpVerifyLimiter, pendingRegistrationStatusLimiter]) limiter.resetKey('127.0.0.1');
});
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  globalThis.fetch = networkFetch;
  for (const model of ['user', 'otpCode', 'pendingProviderRegistration']) Object.assign(prisma[model], originals[model]);
  prisma.$transaction = originals.transaction;
  prisma.emailQuotaSafety.updateMany = originals.quotaSafetyUpdate;
  for (const key of envNames) {
    if (previousEnv[key] === undefined) delete process.env[key]; else process.env[key] = previousEnv[key];
  }
  await prisma.$disconnect();
});

test('restricting a customer preserves login and profile access but blocks creating and submitting requests', async () => {
  const customer = await fixture('CUSTOMER');
  customer.customerRestricted = true;
  const login = await request('/customer/login', { identifier: customer.email, password: signup.password });
  assert.equal(login.status, 200);
  const cookie = login.cookie.split(';')[0];
  assert.equal((await request('/me', undefined, { method: 'GET', cookie })).status, 200);
  for (const path of ['/drafts', '/existing-draft/submit']) {
    const blocked = await request('/../repair-requests' + path, {}, { cookie });
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.message, /cannot open new service requests/);
  }
});

test('suspension blocks customer login and existing sessions while provider login is unaffected', async () => {
  const customer = await fixture('CUSTOMER');
  const provider = await fixture('PROVIDER');
  const oldToken = jwt.sign({ id: customer.id, role: customer.role, tokenVersion: 0 }, process.env.JWT_SECRET);
  customer.customerSuspended = true;
  const signIn = (role, email) => request('/' + role + '/login', { identifier: email, password: signup.password });
  assert.equal((await signIn('customer', customer.email)).status, 401);
  assert.equal((await request('/me', undefined, { method: 'GET', token: oldToken })).status, 401);
  assert.equal((await signIn('provider', provider.email)).status, 200);
  customer.customerSuspended = false;
  customer.tokenVersion = 1;
  assert.equal((await request('/me', undefined, { method: 'GET', token: oldToken })).status, 401);
  const restored = await signIn('customer', customer.email);
  assert.equal(restored.status, 200);
  assert.equal((await request('/me', undefined, { method: 'GET', cookie: restored.cookie.split(';')[0] })).status, 200);
});

for (const role of ['customer']) {
  test(`${role} signup creates the right role, hashes password, issues a private OTP and public response`, async () => {
    const result = await request(`/${role}/signup`, { ...signup, role: 'ADMIN' });
    assert.equal(result.status, 201);
    assert.deepEqual(Object.keys(result.body.user).sort(), [...publicKeys].sort());
    assert.equal(result.body.user.role, role.toUpperCase());
    assert.equal(users[0].email, 'provider@example.com');
    assert.equal(users[0].fullName, 'Test Provider');
    assert.equal(await bcrypt.compare(signup.password, users[0].passwordHash), true);
    assert.match(users[0].passwordHash, /^\$2[ab]\$10\$/);
    assert.equal(profiles.length, role === 'provider' ? 1 : 0);
    if (profiles.length) assert.equal(profiles[0].userId, users[0].id);
    assert.equal(sent.length, 1);
    const code = sent[0].textContent.match(/\b\d{6}\b/)[0];
    assert.equal(await bcrypt.compare(code, codes[0].codeHash), true);
    assert.equal(codes[0].purpose, 'ACCOUNT_VERIFICATION');
    assert.ok(codes[0].expiresAt - Date.now() <= 300000 && codes[0].expiresAt - Date.now() > 290000);
    assert.equal(result.cookie, null);
  });
}
for (const field of ['email', 'phone']) test(`duplicate ${field} returns 409 without another account or email`, async () => {
  const row = await fixture();
  const result = await request('/provider/signup', { ...signup, [field]: row[field] });
  assert.equal(result.status, 409); assert.equal(users.length, 1); assert.equal(sent.length, 0);
});
test('concurrent pending signup uniqueness conflict maps to 409 without permanent accounts', async () => {
  const results = await Promise.all([request('/provider/signup', signup), request('/provider/signup', signup)]);
  assert.deepEqual(results.map(row => row.status).sort(), [201, 409]);
  assert.equal(users.length, 0); assert.equal(profiles.length, 0); assert.equal(pending.length, 1); assert.equal(sent.length, 1);
});
test('database P2002 after precheck maps to 409', async () => {
  conflict = true;
  assert.equal((await request('/provider/signup', signup)).status, 409);
  assert.equal(users.length, 0); assert.equal(sent.length, 0);
});
test('malformed signup bodies and field types return 400 before persistence', async () => {
  for (const body of [null, [], 5, 'bad', undefined, {}, ...['fullName', 'email', 'phone', 'password'].flatMap(field => [null, 123, {}, []].map(value => ({ ...signup, [field]: value })))]) {
    // Direct service validation also protects non-HTTP callers.
    await assert.rejects(auth.signupUser(body, 'PROVIDER'), error => error.status === 400);
  }
  for (const body of [null, [], {}, { ...signup, fullName: 123 }]) assert.equal((await request('/provider/signup', body)).status, 400);
  assert.equal(users.length, 0);
});
for (const [label, password, valid] of [
  ['minimum', 'a'.repeat(8), true], ['too short', 'a'.repeat(7), false],
  ['72 ASCII bytes', 'a'.repeat(72), true], ['73 ASCII bytes', 'a'.repeat(73), false],
  ['72 multibyte bytes', 'é'.repeat(36), true], ['74 multibyte bytes', 'é'.repeat(37), false],
  ['72 emoji bytes', '😀'.repeat(18), true], ['76 emoji bytes', '😀'.repeat(19), false],
]) test(`signup and reset enforce ${label}`, async () => {
  if (valid) {
    assert.equal((await auth.signupUser({ ...signup, password }, 'CUSTOMER')).role, 'CUSTOMER');
    users[0].isVerified = true;
    await auth.requestPasswordReset(users[0].email);
    const code = sent.at(-1).textContent.match(/\b\d{6}\b/)[0];
    await auth.resetUserPassword({ email: users[0].email, otp: code, newPassword: password });
    assert.equal(await bcrypt.compare(password, users[0].passwordHash), true);
  } else {
    await assert.rejects(auth.signupUser({ ...signup, password }, 'PROVIDER'), error => error.status === 400);
    await assert.rejects(auth.resetUserPassword({ email: 'provider@example.com', otp: '123456', newPassword: password }), error => error.status === 400);
    assert.equal(users.length, 0);
  }
});
for (const identifier of ['email', 'phone']) test(`provider ${identifier} login returns only public fields and a working cookie`, async () => {
  const user = await fixture();
  const result = await request('/provider/login', { identifier: identifier === 'email' ? ` ${user.email.toUpperCase()} ` : user.phone, password: signup.password });
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.body), ['user']);
  assert.deepEqual(Object.keys(result.body.user).sort(), [...publicKeys].sort());
  assert.match(result.cookie, /HttpOnly/); assert.match(result.cookie, /SameSite=Lax/); assert.match(result.cookie, /Path=\//);
  assert.match(result.cookie, /Max-Age=3[56]\d\d/);
  assert.doesNotMatch(result.cookie, /; Secure/);
  const cookie = result.cookie.split(';')[0];
  const decoded = jwt.verify(decodeURIComponent(cookie.split('=')[1]), process.env.JWT_SECRET);
  assert.equal(decoded.tokenVersion, 0); assert.equal(decoded.role, 'PROVIDER'); assert.equal(decoded.exp - decoded.iat, 3600);
  const restored = await request('/me', undefined, { method: 'GET', cookie });
  assert.equal(restored.status, 200); assert.deepEqual(restored.body, result.body);
});
test('production login uses Secure cookie and logout clears it with matching attributes', async () => {
  const user = await fixture(); process.env.NODE_ENV = 'production';
  try {
    const login = await request('/provider/login', { identifier: user.email, password: signup.password });
    assert.match(login.cookie, /; Secure/);
    const logout = await request('/logout');
    assert.equal(logout.status, 200); assert.match(logout.cookie, /fixly_token=;/);
    for (const pattern of [/HttpOnly/, /Secure/, /SameSite=Lax/, /Path=\//, /Expires=.*1970/]) assert.match(logout.cookie, pattern);
  } finally { process.env.NODE_ENV = 'test'; }
});
test('malformed login types, blank identifiers and overlong passwords return 400', async () => {
  for (const body of [{}, { identifier: 42, password: 'password' }, { identifier: 'x', password: {} }, { identifier: ' ', password: 'password' }, { identifier: 'x', password: 'é'.repeat(37) }]) {
    assert.equal((await request('/provider/login', body)).status, 400);
  }
});
for (const role of ['CUSTOMER', 'ADMIN']) test(`${role} cannot log in through provider endpoint`, async () => {
  const user = await fixture(role);
  const response = await request('/provider/login', { identifier: user.email, password: signup.password });
  assert.equal(response.status, 401); assert.deepEqual(response.body, { message: 'Invalid credentials' }); assert.equal(response.cookie, null);
});
test('wrong password and unknown account share 401 response; unverified provider receives 403', async () => {
  const user = await fixture('PROVIDER', false);
  const wrong = await request('/provider/login', { identifier: user.email, password: 'wrong' });
  const unknown = await request('/provider/login', { identifier: 'missing@example.com', password: signup.password });
  assert.equal(wrong.status, 401); assert.deepEqual(wrong.body, unknown.body);
  assert.equal((await request('/provider/login', { identifier: user.email, password: signup.password })).status, 403);
});
test('customer login and session restoration preserve the public contract', async () => {
  const user = await fixture('CUSTOMER');
  const result = await request('/customer/login', { identifier: user.email, password: signup.password });
  assert.equal(result.status, 200); assert.equal(result.body.user.role, 'CUSTOMER');
  assert.equal((await request('/me', undefined, { method: 'GET', cookie: result.cookie.split(';')[0] })).status, 200);
});
test('session middleware rejects missing, expired, stale and wrong-role provider tokens', async () => {
  const user = await fixture();
  const claims = { id: user.id, role: user.role, tokenVersion: 0 };
  for (const token of [undefined, 'invalid', jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: -1 }), jwt.sign({ ...claims, tokenVersion: 1 }, process.env.JWT_SECRET), jwt.sign({ ...claims, role: 'CUSTOMER' }, process.env.JWT_SECRET)]) {
    assert.equal((await request('/me', undefined, { method: 'GET', token })).status, 401);
  }
});
for (const role of ['provider', 'customer']) test(`${role} verification is single-use and role-isolated`, async () => {
  const user = await fixture(role.toUpperCase(), false);
  const code = await otpService.createEmailVerificationOtp(user.id);
  assert.equal((await request(`/${role === 'provider' ? 'customer' : 'provider'}/verify-email`, { email: user.email, otp: code })).status, 400);
  assert.equal(users[0].isVerified, false);
  assert.equal((await request(`/${role}/verify-email`, { email: user.email, otp: code })).status, 200);
  assert.equal(users[0].isVerified, true); assert.equal(codes[0].isUsed, true);
  assert.equal((await request(`/${role}/verify-email`, { email: user.email, otp: code })).status, 409);
  await assert.rejects(otpService.verifyEmailOtp(user.id, code), error => error.status === 400);
});
test('verification rejects malformed, expired and exhausted codes', async () => {
  const user = await fixture('PROVIDER', false);
  const code = await otpService.createEmailVerificationOtp(user.id);
  for (const otp of [123456, 'abc123', '12345', null]) await assert.rejects(auth.verifyUserEmail({ email: user.email, otp }, 'PROVIDER'), error => error.status === 400);
  codes[0].expiresAt = new Date(Date.now() - 1);
  await assert.rejects(otpService.verifyEmailOtp(user.id, code), error => error.status === 400);
  codes[0].expiresAt = new Date(Date.now() + 300000);
  for (let i = 0; i < 5; i++) await assert.rejects(otpService.verifyEmailOtp(user.id, wrongCode(code)), error => error.status === 400);
  await assert.rejects(otpService.verifyEmailOtp(user.id, code), error => error.status === 429);
  assert.equal(codes[0].attemptCount, 5); assert.equal(users[0].isVerified, false);
});
test('concurrent verification consumes one code once', async () => {
  const user = await fixture('PROVIDER', false);
  const code = await otpService.createEmailVerificationOtp(user.id);
  const results = await Promise.allSettled([otpService.verifyEmailOtp(user.id, code), otpService.verifyEmailOtp(user.id, code)]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
});
test('verification transaction rolls back consumption if user update fails', async () => {
  const user = await fixture('PROVIDER', false);
  const code = await otpService.createEmailVerificationOtp(user.id);
  failUserUpdate = true;
  await assert.rejects(otpService.verifyEmailOtp(user.id, code));
  assert.equal(codes[0].isUsed, false); assert.equal(users[0].isVerified, false);
});
for (const role of ['provider', 'customer']) test(`${role} resend hides account-specific cooldown and delivery failures`, async () => {
  await quiet('error', async logs => quiet('info', async () => {
    const user = await fixture(role.toUpperCase(), false);
    const results = [];
    results.push(await request(`/${role}/resend-otp`, { email: 'unknown@example.com' }));
    results.push(await request(`/${role}/resend-otp`, { email: user.email }));
    results.push(await request(`/${role}/resend-otp`, { email: user.email }));
    assert.equal(sent.length, 1); assert.equal(codes.length, 1);
    codes[0].createdAt = new Date(Date.now() - 61000); mailMode = 'throw';
    results.push(await request(`/${role}/resend-otp`, { email: user.email }));
    user.isVerified = true;
    results.push(await request(`/${role}/resend-otp`, { email: user.email }));
    for (const result of results) { assert.equal(result.status, 200); assert.deepEqual(result.body, neutral); }
    assert.equal(codes[0].isUsed, true); assert.equal(codes.length, 2);
    assert.equal((await request(`/${role}/resend-otp`, { email: user.email })).status, 429);
    assert.doesNotMatch(JSON.stringify(logs), /secret|recipient|provider-error|\d{6}/);
  }));
});
test('wrong-role resend never issues a code', async () => {
  const user = await fixture('CUSTOMER', false);
  assert.deepEqual((await request('/provider/resend-otp', { email: user.email })).body, neutral);
  assert.equal(sent.length, 0); assert.equal(codes.length, 0);
});
test('hourly limit and concurrent resend cooldown remain enforced', async () => quiet('info', async () => {
  const user = await fixture('PROVIDER', false);
  const results = await Promise.all([auth.resendUserVerificationOtp(user.email, user.role), auth.resendUserVerificationOtp(user.email, user.role)]);
  assert.deepEqual(results, [neutral, neutral]); assert.equal(codes.length, 1);
  for (let i = 1; i < 5; i++) {
    codes.at(-1).createdAt = new Date(Date.now() - (6 - i) * 61000);
    assert.deepEqual(await auth.resendUserVerificationOtp(user.email, user.role), neutral);
  }
  codes.at(-1).createdAt = new Date(Date.now() - 61000);
  assert.deepEqual(await auth.resendUserVerificationOtp(user.email, user.role), neutral);
  assert.equal(codes.length, 5); assert.equal(sent.length, 5);
}));
for (const role of ['PROVIDER', 'CUSTOMER']) test(`${role} accepts correct fifth reset attempt and revokes old sessions`, async () => {
  const user = await fixture(role);
  const oldToken = jwt.sign({ id: user.id, role, tokenVersion: 0 }, process.env.JWT_SECRET);
  assert.equal((await request('/forgot-password', { email: user.email })).status, 200);
  const code = sent[0].textContent.match(/\b\d{6}\b/)[0];
  for (let i = 0; i < 4; i++) await assert.rejects(otpService.resetPasswordWithOtp(user.id, wrongCode(code), 'unused'), error => error.status === 400);
  assert.equal((await request('/reset-password', { email: user.email, otp: code, newPassword: 'NewPassword123!' })).status, 200);
  assert.equal(codes[0].attemptCount, 5); assert.equal(codes[0].isUsed, true);
  assert.equal(users[0].tokenVersion, 1); assert.equal(await bcrypt.compare('NewPassword123!', users[0].passwordHash), true);
  assert.equal((await request('/reset-password', { email: user.email, otp: code, newPassword: 'AnotherPassword!' })).status, 400);
  assert.equal((await request('/me', undefined, { method: 'GET', token: oldToken })).status, 401);
  assert.equal((await request(`/${role.toLowerCase()}/login`, { identifier: user.email, password: 'NewPassword123!' })).status, 200);
});
test('five wrong reset attempts reject subsequent correct input', async () => {
  const user = await fixture(); const old = user.passwordHash;
  const code = await otpService.createPasswordResetOtp(user.id);
  for (let i = 0; i < 5; i++) await assert.rejects(otpService.resetPasswordWithOtp(user.id, wrongCode(code), 'unused'), error => error.status === 400);
  await assert.rejects(otpService.resetPasswordWithOtp(user.id, code, 'unused'), error => error.status === 429);
  assert.equal(codes[0].attemptCount, 5); assert.equal(codes[0].isUsed, false); assert.equal(users[0].passwordHash, old);
});
test('concurrent reset guesses reserve at most five attempts', async () => {
  const user = await fixture(); const code = await otpService.createPasswordResetOtp(user.id);
  const outcomes = await Promise.allSettled(Array.from({ length: 12 }, () => otpService.resetPasswordWithOtp(user.id, wrongCode(code), 'unused')));
  assert.ok(outcomes.every(row => row.status === 'rejected'));
  assert.equal(codes[0].attemptCount, 5); assert.equal(users[0].tokenVersion, 0);
});
test('concurrent correct resets consume once and increment token version once', async () => {
  const user = await fixture(); const code = await otpService.createPasswordResetOtp(user.id);
  const hash = await bcrypt.hash('NewPassword123!', 4);
  const results = await Promise.allSettled([otpService.resetPasswordWithOtp(user.id, code, hash), otpService.resetPasswordWithOtp(user.id, code, hash)]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1); assert.equal(users[0].tokenVersion, 1);
});
test('reset expiry and transaction failure preserve password and session version', async () => {
  const user = await fixture(); const old = user.passwordHash;
  const code = await otpService.createPasswordResetOtp(user.id);
  codes[0].expiresAt = new Date(Date.now() - 1);
  await assert.rejects(otpService.resetPasswordWithOtp(user.id, code, 'unused'), error => error.status === 400);
  codes[0].expiresAt = new Date(Date.now() + 300000); failUserUpdate = true;
  await assert.rejects(otpService.resetPasswordWithOtp(user.id, code, 'unused'));
  assert.equal(codes[0].isUsed, false); assert.equal(users[0].passwordHash, old); assert.equal(users[0].tokenVersion, 0);
});
test('missing email configuration fails safely in production and development', async () => {
  const previousKey = process.env.BREVO_API_KEY; delete process.env.BREVO_API_KEY;
  try {
    await quiet('log', async logs => {
      for (const env of ['production', 'development']) {
        process.env.NODE_ENV = env;
        for (const send of [sendVerificationEmail, sendPasswordResetEmail]) await assert.rejects(send('private@example.com', '123456'), /not configured/);
      }
      assert.deepEqual(logs, []); assert.equal(sent.length, 0);
    });
    await quiet('error', async logs => {
      assert.equal((await request('/provider/signup', signup)).status, 503);
      assert.equal(users.length, 0); assert.equal(profiles.length, 0); assert.equal(pending.length, 1);
      assert.doesNotMatch(JSON.stringify(logs), /private@example.com|123456|fake-brevo-key/);
    });
  } finally { process.env.BREVO_API_KEY = previousKey; process.env.NODE_ENV = 'test'; }
});
test('Brevo failures omit raw response bodies and successful payloads still contain the code', async () => quiet('error', async logs => {
  mailMode = 'reject';
  for (const send of [sendVerificationEmail, sendPasswordResetEmail]) await assert.rejects(send('private@example.com', '123456'), /Unable to send/);
  assert.doesNotMatch(JSON.stringify(logs), /private@example.com|123456|fake-brevo-key|secret/);
  mailMode = 'ok';
  for (const send of [sendVerificationEmail, sendPasswordResetEmail]) assert.equal(await send('private@example.com', '123456'), true);
  assert.equal(sent.length, 4); assert.equal(sent.at(-1).to[0].email, 'private@example.com'); assert.match(sent.at(-1).textContent, /123456/);
}));
test('unexpected database failures return 500 and sanitized diagnostics', async () => quiet('error', async logs => {
  databaseFailure = true;
  const result = await request('/provider/login', { identifier: 'provider@example.com', password: signup.password });
  assert.equal(result.status, 500); assert.doesNotMatch(JSON.stringify(logs), /secret|password|OTP|bearer-token/);
}));
test('signup and login IP limits remain active', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await request('/provider/signup', {})).status, 400);
  assert.equal((await request('/provider/signup', {})).status, 429);
  for (let i = 0; i < 10; i++) assert.equal((await request('/provider/login', {})).status, 400);
  assert.equal((await request('/provider/login', {})).status, 429);
});

const pendingCookie = response => response.cookie.split(';')[0];
const mailedOtp = () => sent.at(-1).textContent.match(/\b\d{6}\b/)[0];
const recoverySecret = () => sent.at(-1).textContent.match(/recovery secret: ([a-f0-9]{64})/)[1];
const cookieToken = cookie => decodeURIComponent(cookie.split('=')[1]);
async function pendingSignup() {
  const response = await request('/provider/signup', signup);
  assert.equal(response.status, 201);
  return { cookie: pendingCookie(response), otp: mailedOtp(), response };
}
test('pending signup hashes secrets, sets scoped private cookie and creates no permanent account', async () => {
  const { response, cookie, otp } = await pendingSignup();
  assert.deepEqual(Object.keys(response.body).sort(), ['expiresAt', 'message', 'pending']);
  assert.equal(users.length, 0); assert.equal(profiles.length, 0); assert.equal(codes.length, 0);
  assert.equal(pending[0].email, 'provider@example.com');
  assert.equal(await bcrypt.compare(signup.password, pending[0].passwordHash), true);
  assert.equal(await bcrypt.compare(otp, pending[0].codeHash), true);
  assert.notEqual(pending[0].challengeHash, cookieToken(cookie));
  for (const pattern of [/HttpOnly/, /SameSite=Lax/, /Path=\/api\/auth\/provider/]) assert.match(response.cookie, pattern);
  assert.ok(pending[0].expiresAt - Date.now() > 86390000);
  assert.ok(pending[0].otpExpiresAt - Date.now() <= 300000);
  assert.equal((await request('/provider/login', { identifier: signup.email, password: signup.password })).status, 401);
  assert.equal((await request('/me', undefined, { method: 'GET', cookie })).status, 401);
});
test('pending verification requires bound challenge, creates one verified user and unverified professional profile', async () => {
  const { cookie, otp } = await pendingSignup();
  assert.equal((await request('/provider/verify-email', { email: signup.email, otp })).status, 400);
  assert.equal((await request('/provider/verify-email', { otp }, { cookie: 'fixly_pending_provider=' + 'a'.repeat(64) })).status, 400);
  assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 200);
  assert.equal(users.length, 1); assert.equal(profiles.length, 1); assert.equal(pending.length, 0);
  assert.equal(users[0].isVerified, true); assert.equal(users[0].role, 'PROVIDER'); assert.equal(profiles[0].isVerified, false);
  assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 400);
  assert.equal((await request('/provider/login', { identifier: users[0].email, password: signup.password })).status, 200);
});
test('invalid, expired, exhausted and concurrent wrong pending OTP attempts never create accounts', async () => {
  const { cookie, otp } = await pendingSignup();
  for (const bad of [null, 123456, 'abcdef']) assert.equal((await request('/provider/verify-email', { otp: bad }, { cookie })).status, 400);
  pending[0].otpExpiresAt = new Date(Date.now() - 1);
  assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 400);
  pending[0].otpExpiresAt = new Date(Date.now() + 300000);
  const outcomes = await Promise.allSettled(Array.from({ length: 10 }, () => pendingService.verifyPendingProvider(cookieToken(cookie), wrongCode(otp))));
  assert.ok(outcomes.every(row => row.status === 'rejected'));
  assert.equal(pending[0].attemptCount, 5);
  await assert.rejects(pendingService.verifyPendingProvider(cookieToken(cookie), otp), error => error.status === 429);
  assert.equal(users.length, 0); assert.equal(profiles.length, 0);
});
test('same browser resumes without signup details; email alone cannot read pending data', async () => {
  const { cookie } = await pendingSignup();
  const resumed = await request('/provider/pending-registration', undefined, { method: 'GET', cookie });
  assert.equal(resumed.status, 200); assert.deepEqual(Object.keys(resumed.body).sort(), ['expiresAt', 'pending']);
  assert.equal((await request('/provider/pending-registration?email=provider@example.com', undefined, { method: 'GET' })).status, 400);
});
test('provider registration status checks have a separate bounded budget from OTP verification', async () => {
  const { cookie, otp } = await pendingSignup();
  const status = () => request('/provider/pending-registration', undefined, { method: 'GET', cookie });
  for (let i = 0; i < 30; i++) assert.equal((await status()).status, 200);
  const limited = await status();
  assert.equal(limited.status, 429);
  assert.equal(limited.body.message, 'Too many registration status checks. Please try again later.');
  assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 200);
});
test('pending OTP attempts are isolated per registration and reset after a permitted resend', async () => {
  const first = await pendingSignup();
  const signupResponse = await request('/provider/signup', {
    ...signup, email: 'second@example.com', phone: '03001234568',
  });
  assert.equal(signupResponse.status, 201);
  const second = { cookie: pendingCookie(signupResponse), otp: mailedOtp() };
  const verify = (cookie, otp) => request('/provider/verify-email', { otp }, { cookie });
  for (let i = 0; i < 5; i++) {
    const invalid = await verify(first.cookie, wrongCode(first.otp));
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.message, 'Invalid verification code');
  }
  const exhausted = await verify(first.cookie, first.otp);
  assert.equal(exhausted.status, 429);
  assert.equal(exhausted.body.message, 'Too many incorrect attempts. Request a new code.');
  assert.equal(exhausted.headers.get('retry-after'), null);
  assert.equal((await verify(second.cookie, second.otp)).status, 200);
  pending[0].lastSentAt = new Date(Date.now() - 61000);
  assert.equal((await request('/provider/resend-otp', {}, { cookie: first.cookie })).status, 200);
  assert.equal(pending[0].attemptCount, 0);
  assert.equal((await verify(first.cookie, mailedOtp())).status, 200);
});
test('verification IP limit remains shared and expires after its advertised window', async t => {
  const { cookie, otp } = await pendingSignup();
  const start = Date.now();
  const clock = t.mock.method(Date, 'now', () => start);
  const verify = otp => request('/provider/verify-email', { otp }, { cookie });
  for (let i = 0; i < 10; i++) {
    assert.equal((await request('/customer/verify-email', { otp: null })).status, 400);
  }
  const limited = await verify(otp);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.message, 'Too many verification attempts. Please try again later.');
  const delay = Number(limited.headers.get('retry-after'));
  assert.equal(delay, 900);
  clock.mock.mockImplementation(() => start + (delay - 1) * 1000);
  assert.equal((await verify(otp)).status, 429);
  clock.mock.mockImplementation(() => start + delay * 1000);
  // Represent the passage of time for the service's Date constructor as well.
  pending[0].otpExpiresAt = new Date(start - 1);
  const expired = await verify(otp);
  assert.equal(expired.status, 400);
  assert.equal(expired.body.message, 'Verification code has expired');
  assert.equal((await request('/provider/resend-otp', {}, { cookie })).status, 200);
  assert.equal((await verify(mailedOtp())).status, 200);
});
test('cross-device recovery needs emailed secret and new password, rotates challenge and consumes secret once', async () => {
  const { cookie: oldCookie } = await pendingSignup();
  pending[0].lastSentAt = new Date(Date.now() - 61000);
  const known = await request('/provider/recover-registration', { email: signup.email });
  const unknown = await request('/provider/recover-registration', { email: 'unknown@example.com' });
  assert.deepEqual(known.body, unknown.body); assert.equal(known.cookie, null);
  const recoveryToken = recoverySecret(); const otp = mailedOtp();
  assert.equal((await request('/provider/recover-registration/confirm', { recoveryToken: 'a'.repeat(64), newPassword: 'ChangedPassword!' })).status, 400);
  assert.equal((await request('/provider/recover-registration/confirm', { recoveryToken })).status, 400);
  const redeemed = await request('/provider/recover-registration/confirm', { recoveryToken, newPassword: 'ChangedPassword!' });
  assert.equal(redeemed.status, 200); assert.equal(users.length, 0);
  assert.equal((await request('/provider/pending-registration', undefined, { method: 'GET', cookie: oldCookie })).status, 400);
  assert.equal((await request('/provider/recover-registration/confirm', { recoveryToken, newPassword: 'ChangedAgain!' })).status, 400);
  assert.equal((await request('/provider/verify-email', { otp }, { cookie: pendingCookie(redeemed) })).status, 200);
  assert.equal(await bcrypt.compare('ChangedPassword!', users[0].passwordHash), true);
  assert.equal(await bcrypt.compare(signup.password, users[0].passwordHash), false);
});
test('pending resend cooldown and hourly cap apply; old OTP is replaced', async () => {
  const { cookie, otp } = await pendingSignup();
  assert.equal((await request('/provider/resend-otp', {}, { cookie })).status, 429);
  for (let i = 0; i < 4; i++) {
    pending[0].lastSentAt = new Date(Date.now() - 61000);
    await pendingService.resendPendingProvider(cookieToken(cookie));
  }
  pending[0].lastSentAt = new Date(Date.now() - 61000);
  await assert.rejects(pendingService.resendPendingProvider(cookieToken(cookie)), error => error.status === 429);
  assert.equal(sent.length, 5); assert.equal(pending[0].requestTimes.length, 5);
  if (otp !== mailedOtp()) assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 400);
});
test('expired pending registration permits restart and invalidates old browser', async () => {
  const { cookie, otp } = await pendingSignup(); pending[0].expiresAt = new Date(Date.now() - 1);
  assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 400);
  const next = await pendingSignup(); assert.notEqual(next.cookie, cookie);
  assert.equal(pending.length, 1); assert.equal(users.length, 0);
});
test('duplicate pending email cannot overwrite signup details', async () => {
  await pendingSignup(); const hash = pending[0].passwordHash;
  assert.equal((await request('/provider/signup', { ...signup, password: 'AttackerPassword!' })).status, 409);
  assert.equal(pending[0].passwordHash, hash); assert.equal(sent.length, 1);
});
test('concurrent pending verification creates one account and profile', async () => {
  const { cookie, otp } = await pendingSignup();
  const results = await Promise.all([request('/provider/verify-email', { otp }, { cookie }), request('/provider/verify-email', { otp }, { cookie })]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
  assert.equal(users.length, 1); assert.equal(profiles.length, 1); assert.equal(pending.length, 0);
});
test('account uniqueness conflict at final verification rolls back pending consumption', async () => {
  const { cookie, otp } = await pendingSignup(); await fixture('CUSTOMER'); users[0].email = pending[0].email;
  assert.equal((await request('/provider/verify-email', { otp }, { cookie })).status, 409);
  assert.equal(users.length, 1); assert.equal(profiles.length, 0); assert.equal(pending.length, 1);
});
test('delivery failure preserves resumable pending cookie without permanent account', async () => quiet('error', async logs => {
  mailMode = 'throw'; const response = await request('/provider/signup', signup);
  assert.equal(response.status, 503); assert.equal(response.body.pending, true);
  assert.equal(users.length, 0); assert.equal(profiles.length, 0);
  assert.equal((await request('/provider/pending-registration', undefined, { method: 'GET', cookie: pendingCookie(response) })).status, 200);
  pending[0].lastSentAt = new Date(Date.now() - 61000); mailMode = 'ok';
  assert.equal((await request('/provider/resend-otp', {}, { cookie: pendingCookie(response) })).status, 200);
  assert.doesNotMatch(JSON.stringify(logs), /recipient|provider-error|secret|\d{6}/);
}));
test('expired recovery token cannot change pending password or browser', async () => {
  await pendingSignup(); pending[0].lastSentAt = new Date(Date.now() - 61000);
  await request('/provider/recover-registration', { email: signup.email });
  const recoveryToken = recoverySecret(); const original = pending[0].challengeHash;
  pending[0].recoveryExpiresAt = new Date(Date.now() - 1);
  assert.equal((await request('/provider/recover-registration/confirm', { recoveryToken, newPassword: 'ChangedPassword!' })).status, 400);
  assert.equal(pending[0].challengeHash, original);
});
test('pending request history enforces rolling hour and allows requests as old entries expire', async () => {
  const { cookie } = await pendingSignup();
  const token = cookieToken(cookie);
  pending[0].lastSentAt = new Date(Date.now() - 61000);
  pending[0].requestTimes = Array.from({ length: 5 }, (_, i) => new Date(Date.now() - 3500000 + i * 60000));
  await assert.rejects(pendingService.resendPendingProvider(token), error => error.status === 429);
  pending[0].requestTimes[0] = new Date(Date.now() - 3600001);
  await pendingService.resendPendingProvider(token);
  assert.equal(pending[0].requestTimes.length, 5);
});
test('concurrent pending resend requests issue at most one fresh OTP', async () => {
  const { cookie } = await pendingSignup(); pending[0].lastSentAt = new Date(Date.now() - 61000);
  const outcomes = await Promise.allSettled([pendingService.resendPendingProvider(cookieToken(cookie)), pendingService.resendPendingProvider(cookieToken(cookie))]);
  assert.equal(outcomes.filter(row => row.status === 'fulfilled').length, 1); assert.equal(sent.length, 2);
});
test('correct fifth pending attempt succeeds; pending cookie is Secure in production', async () => {
  process.env.NODE_ENV = 'production';
  try {
    const { cookie, otp, response } = await pendingSignup(); assert.match(response.cookie, /; Secure/);
    for (let i = 0; i < 4; i++) await assert.rejects(pendingService.verifyPendingProvider(cookieToken(cookie), wrongCode(otp)), error => error.status === 400);
    await pendingService.verifyPendingProvider(cookieToken(cookie), otp);
    assert.equal(users.length, 1); assert.equal(pending.length, 0);
  } finally { process.env.NODE_ENV = 'test'; }
});
test('recovery does not bypass cooldown or hourly limits, or reveal expired registrations', async () => {
  await pendingSignup();
  assert.deepEqual(await pendingService.recoverPendingProvider(signup.email), pendingService.recoveryResponse);
  assert.equal(sent.length, 1);
  pending[0].lastSentAt = new Date(Date.now() - 61000);
  pending[0].requestTimes = Array.from({ length: 5 }, () => new Date(Date.now() - 120000));
  assert.deepEqual(await pendingService.recoverPendingProvider(signup.email), pendingService.recoveryResponse);
  assert.equal(sent.length, 1);
  pending[0].expiresAt = new Date(Date.now() - 1);
  assert.deepEqual(await pendingService.recoverPendingProvider(signup.email), pendingService.recoveryResponse);
  assert.equal(sent.length, 1);
});
test('malformed recovery confirmation bodies fail validation without persistence', async () => {
  for (const body of [null, [], {}, 123, { recoveryToken: 'bad', newPassword: 'ValidPassword!' }]) {
    assert.equal((await request('/provider/recover-registration/confirm', body)).status, 400);
  }
  assert.equal(users.length, 0); assert.equal(pending.length, 0);
});
