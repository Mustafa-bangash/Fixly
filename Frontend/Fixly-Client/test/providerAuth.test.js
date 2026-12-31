import { backModule, renderBack } from './helpers/customerBack.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { transformWithOxc } from 'vite';
import { signUpSchema, resetPasswordSchema, providerRegistrationRecoverySchema } from '../src/schemas/authSchemas.js';
import { authRole, authPath, providerLoginDestination } from '../src/utils/authNavigation.js';
import { ROUTES } from '../src/utils/routes.js';

// Render existing JSX handlers using isolated hooks/router/store boundaries and
// the real API adapter and schemas. No browser, database or email is contacted.
const moduleUrl = code => `data:text/javascript,${encodeURIComponent(code)}`;
const apiUrl = moduleUrl((await readFile(new URL('../src/api/axiosInstance.js', import.meta.url), 'utf8'))
  .replace("'axios'", JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const authApiUrl = moduleUrl((await readFile(new URL('../src/api/authApi.js', import.meta.url), 'utf8')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)).replace("'./liveLocationApi.js'", JSON.stringify('data:text/javascript,export function stopLocationSharingOnLogout() {}')).replace("adapter: 'fetch'", 'adapter: config => api.defaults.adapter(config)'));
const hooks = moduleUrl(`
export const useState=v=>globalThis.providerUI.useState(v);
export const useRef=v=>globalThis.providerUI.useRef(v);
export const useEffect=(fn,deps)=>globalThis.providerUI.useEffect(fn,deps);
`);
const pendingHookUrl = moduleUrl((await readFile(new URL('../src/hooks/usePendingProviderRegistration.js', import.meta.url), 'utf8'))
  .replace("'react'", JSON.stringify(hooks))
  .replace("'../api/authApi.js'", JSON.stringify(authApiUrl))
  .replace("'../utils/pendingRegistration.js'", JSON.stringify(import.meta.resolve('../src/utils/pendingRegistration.js'))));
const forms = moduleUrl(`export const useForm=o=>globalThis.providerUI.useForm(o);export const useWatch=()=>globalThis.providerUI.email;`);
const router = moduleUrl(`export const Link='a';export const Navigate='navigate';export const Outlet='outlet';export const useLocation=()=>globalThis.providerUI.location;export const useNavigate=()=>globalThis.providerUI.navigate;`);
const redux = moduleUrl(`export const useDispatch=()=>globalThis.providerUI.dispatch;export const useSelector=fn=>fn(globalThis.providerUI.state);`);
const auth = moduleUrl(`
export const setUser=user=>({type:'auth/setUser',payload:user});
export const setPendingAuth=data=>({type:'auth/setPendingAuth',payload:data});
export const clearUser=()=>({type:'auth/clearUser'});
export const clearPendingAuth=()=>({type:'auth/clearPendingAuth'});
export const restoreSession=()=>({type:'auth/restoreSession'});
export const selectPendingEmail=s=>s.auth.pendingEmail;
export const selectPendingRole=s=>s.auth.pendingRole;
export const selectCurrentUser=s=>s.auth.user;
export const selectIsAuthenticated=s=>s.auth.isAuthenticated;
export const selectAuthInitialized=s=>s.auth.authInitialized;
export const selectSessionError=s=>s.auth.sessionError;
`);
const layout = moduleUrl('export default function Layout({children}){return children;}');
async function load(relative) {
  let code = await readFile(new URL(`../src/${relative}.jsx`, import.meta.url), 'utf8');
  code = code.replaceAll('setInterval(', 'globalThis.providerUI.setInterval(').replaceAll('clearInterval(', 'globalThis.providerUI.clearInterval(');
  for (const [specifier, url] of Object.entries({
    react: hooks,'../../components/common/CustomerBack.jsx': backModule,  'react-hook-form': forms, 'react-router-dom': router, 'react-redux': redux,
    '@hookform/resolvers/zod': import.meta.resolve('@hookform/resolvers/zod'),
    '../../api/authApi.js': authApiUrl, '../../store/authSlice.js': auth,
    '../../schemas/authSchemas.js': import.meta.resolve('../src/schemas/authSchemas.js'),
    '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js'),
    '../../utils/authNavigation.js': import.meta.resolve('../src/utils/authNavigation.js'),
    '../../components/legal/RegistrationPolicy.jsx': moduleUrl("export default function RegistrationPolicy(){return null;}"),
    '../../components/auth/AuthControls.jsx': moduleUrl("export const inputStyle='', secondaryLink='', submitStyle='', PasswordToggle='button';"),
    '../../layouts/AuthLayout.jsx': layout,
    '../../hooks/usePendingProviderRegistration.js': pendingHookUrl,
    '../../utils/pendingRegistration.js': import.meta.resolve('../src/utils/pendingRegistration.js'),
  })) code = code.replace(`'${specifier}'`, JSON.stringify(url));
  const transformed = await transformWithOxc(code, `${relative}.jsx`, { jsx: { runtime: 'automatic' } });
  return (await import(moduleUrl(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)))).default;
}
const SignIn = await load('pages/auth/SignInPage');
const SignUp = await load('pages/auth/SignUpPage');
const Verify = await load('pages/auth/VerifyEmailPage');
const Forgot = await load('pages/auth/ForgotPasswordPage');
const Reset = await load('pages/auth/ResetPasswordPage');
const Recover = await load('pages/auth/RecoverProviderRegistrationPage');
const ProviderRoute = await load('components/common/ProviderOnlyRoute');
const CustomerRoute = await load('components/common/CustomerOnlyRoute');
function all(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(child => all(child, predicate));
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)];
}
const text = node => ['string', 'number'].includes(typeof node) ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : '';
function harness(Page, { role = 'provider', location = {}, authState = {}, pending = null, statusResponse } = {}) {
  const slots = [], effects = [], calls = [], statusCalls = [], actions = [], navigation = [];
  const timers = new Map();
  let timerId = 0;
  let cursor = 0, tree, formOptions, values = {}, working = false, formErrors = {};
  let statusRespond = statusResponse || (async () => { if (pending) return pending; throw { response: { status: 400, data: { message: "Invalid or expired pending registration challenge" } } }; });
  const user = { id: 'provider-1', role: 'PROVIDER', email: 'provider@example.com' };
  let respond = async config => config.url === '/auth/provider/signup' || config.url.endsWith('/recover-registration/confirm')
    ? { pending: true, expiresAt: new Date(Date.now() + 86400000).toISOString() }
    : ({ user, message: Page === Verify ? 'If this email belongs to an unverified account, a verification code will be sent if eligible.' : 'Accepted' });
  api.defaults.adapter = async config => {
    const statusRequest = config.url === '/auth/provider/pending-registration';
    (statusRequest ? statusCalls : calls).push(config);
    return { data: await (statusRequest ? statusRespond(config) : respond(config)), status: 200, statusText: 'OK', headers: {}, config };
  };
  const ui = {
    location: { search: '', state: null, ...location }, email: '',
    state: { auth: { pendingEmail: '', pendingRole: 'customer', user: null, authInitialized: true, isAuthenticated: false, sessionError: '', ...authState } },
    navigate: (...args) => navigation.push(args),
    dispatch: action => { actions.push(action); if (action.type === 'auth/setPendingAuth') Object.assign(ui.state.auth, { pendingEmail: action.payload.email, pendingRole: action.payload.role }); },
    setInterval(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearInterval(id) { timers.delete(id); },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return slots[index] ||= { current: initial }; },
    useEffect(fn, deps) {
      const index = cursor++, old = slots[index];
      if (!old || deps.some((value, i) => value !== old.deps[i])) {
        old?.cleanup?.(); slots[index] = { deps }; effects.push(() => { slots[index].cleanup = fn(); });
      }
    },
    useForm(options) {
      formOptions = options;
      if (!Object.keys(values).length) values = { ...options.defaultValues };
      return { control: {}, register: name => ({ name }), handleSubmit: fn => async data => {
        const parsed = await options.resolver(data, {}, { criteriaMode: 'firstError', fields: {}, shouldUseNativeValidation: false });
        formErrors = parsed.errors;
        if (!Object.keys(formErrors).length) return fn(parsed.values);
      },
        setValue: (name, value) => { values[name] = value; },
        reset: () => { values = { ...options.defaultValues }; },
        formState: { errors: formErrors, isSubmitting: working } };
    },
  };
  function render() {
    cursor = 0; globalThis.providerUI = ui; ui.email = values.email || '';
    tree = renderBack(Page({ role }));
    while (effects.length) effects.shift()();
    return tree;
  }
  render();
  return {
    calls, statusCalls, actions, navigation, ui, render,
    async flush() { for (let i = 0; i < 3; i++) { await yieldTurn(); render(); } },
    statusRespond(fn) { statusRespond = fn; },
    tick(seconds) { for (let i = 0; i < seconds; i++) { for (const callback of [...timers.values()]) callback(); render(); } },
    get tree() { return tree; }, get defaults() { return formOptions.defaultValues; },
    respond(fn) { respond = fn; },
    async submit(data) { await this.flush(); working = true; render(); try { return await all(tree, node => node.type === 'form')[0].props.onSubmit(data); } finally { working = false; render(); } },
    async click(label) { await this.flush(); const button = all(tree, node => node.type === 'button' && text(node).includes(label))[0]; assert.ok(button, `Button ${label} exists`); globalThis.providerUI = ui; await button.props.onClick(); render(); },
    enterEmail(email) { all(tree, node => node.type === 'input' && node.props.id === 'email')[0].props.onChange({ target: { value: email } }); render(); },
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}
const loginInput = { identifier: 'provider@example.com', password: 'Password123!' };
const signupInput = { fullName: 'Test Provider', email: 'provider@example.com', phone: '03001234567', password: 'Password123!', confirmPassword: 'Password123!', agreeToTerms: true };
const resetInput = { email: 'provider@example.com', otp: '123456', newPassword: 'Password123!', confirmPassword: 'Password123!' };
const reject = (status, message) => { throw { response: { status, data: { message } } }; };
const link = (h, to) => all(h.tree, node => node.type === 'a' && node.props.to === to)[0];

test('direct provider login reaches the dashboard registered in the router', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /path: ROUTES.providerDashboard, element: <ProviderDashboardPage/);
  const h = harness(SignIn); await h.submit(loginInput);
  assert.equal(h.navigation[0][0], ROUTES.providerDashboard);
  assert.equal(h.calls[0].url, '/auth/provider/login'); assert.equal(h.calls[0].withCredentials, true);
  assert.equal(h.actions[0].payload.role, 'PROVIDER');
});
test('safe requested provider destinations preserve search and hash', async () => {
  for (const pathname of [ROUTES.providerDashboard, ROUTES.providerPerformance, ROUTES.providerOnboarding, ROUTES.providerRequests, ROUTES.providerEarnings, ROUTES.providerReviews, '/provider/job/job-123']) {
    const h = harness(SignIn, { location: { state: { from: { pathname, search: '?tab=active', hash: '#details' } } } });
    await h.submit(loginInput); assert.equal(h.navigation[0][0], `${pathname}?tab=active#details`);
  }
});
test('unsafe, external, unknown and customer destinations fall back to provider dashboard', () => {
  for (const pathname of ['/dashboard', '/profile', '/requests', '/provider/login', '/provider/unknown', '//evil.example', 'https://evil.example', '/provider/job/../login', '/provider/job/%2f%2fevil.example', '/provider/job/abc/extra', '/provider/dashboard\\evil', '/provider/job/']) {
    assert.equal(providerLoginDestination({ pathname }), ROUTES.providerDashboard);
  }
  for (const from of [null, {}, { pathname: ROUTES.providerRequests, search: '//evil' }, { pathname: ROUTES.providerRequests, hash: '\n//evil' }, { pathname: ROUTES.providerRequests, search: {} }]) assert.equal(providerLoginDestination(from), ROUTES.providerDashboard);
});
test('provider login rejects customer destinations at the rendered handler', async () => {
  const h = harness(SignIn, { location: { state: { from: { pathname: '/dashboard' } } } }); await h.submit(loginInput);
  assert.equal(h.navigation[0][0], ROUTES.providerDashboard);
});
test('customer default and intended destination behavior stays unchanged', async () => {
  for (const from of [null, { pathname: '/requests', search: '?status=OPEN', hash: '#request' }]) {
    const h = harness(SignIn, { role: 'customer', location: { state: { from } } });
    h.respond(async () => ({ user: { id: 'customer-1', role: 'CUSTOMER' } })); await h.submit(loginInput);
    assert.equal(h.calls[0].url, '/auth/customer/login'); assert.equal(h.navigation[0][0], from ? '/requests?status=OPEN#request' : ROUTES.dashboard);
  }
});
test('wrong-role login responses never establish frontend authentication', async () => {
  const h = harness(SignIn); h.respond(async () => ({ user: { id: 'customer-1', role: 'CUSTOMER' } })); await h.submit(loginInput);
  assert.equal(h.actions.length, 0); assert.equal(h.navigation.length, 0); assert.match(text(h.tree), /Invalid email or password/);
});
test('late login responses after navigation cannot restore a previous user', async () => {
  const h = harness(SignIn); let finish;
  h.respond(() => new Promise(resolve => { finish = resolve; }));
  const pending = h.submit(loginInput); await h.flush();
  h.unmount(); finish({ user: { id: 'old-provider', role: 'PROVIDER' } }); await pending;
  assert.equal(h.actions.length, 0); assert.equal(h.navigation.length, 0);
});
test('duplicate login submissions are blocked while the original request is in flight', async () => {
  const h = harness(SignIn); let finish;
  h.respond(() => new Promise(resolve => { finish = resolve; }));
  const pending = h.submit(loginInput); await h.flush();
  h.respond(async () => ({ user: { id: 'new-provider', role: 'PROVIDER' } })); await h.submit(loginInput);
  assert.equal(h.calls.length, 1);
  finish({ user: { id: 'original-provider', role: 'PROVIDER' } }); await pending;
  assert.deepEqual(h.actions.map(action => action.payload.id), ['original-provider']);
});
test('provider forgot/reset navigation keeps role context across refresh and back links', async () => {
  const login = harness(SignIn);
  assert.deepEqual(link(login, '/forgot-password?role=provider').props.state, { role: 'provider' });
  for (const location of [{ state: { role: 'provider' } }, { search: '?role=provider' }]) {
    const forgot = harness(Forgot, { location }); await forgot.submit({ email: ' PROVIDER@example.com ' });
    assert.equal(forgot.calls[0].url, '/auth/forgot-password');
    assert.deepEqual(link(forgot, '/reset-password?role=provider').props.state, { email: 'provider@example.com', role: 'provider' });
    assert.ok(link(forgot, ROUTES.providerLogin));
    const reset = harness(Reset, { location }); await reset.submit(resetInput);
    assert.equal(reset.calls[0].url, '/auth/reset-password'); assert.equal(reset.navigation[0][0], ROUTES.providerLogin);
    assert.ok(link(reset, '/forgot-password?role=provider')); assert.ok(link(reset, ROUTES.providerLogin));
    assert.doesNotMatch(JSON.stringify(reset.navigation), /123456|Password123/);
  }
});
test('direct recovery visits default to customer and invalid roles never select arbitrary endpoints', () => {
  assert.equal(authRole({ search: '' }), 'customer');
  assert.equal(authRole({ search: '?role=admin' }), 'customer');
  assert.equal(authPath(ROUTES.forgotPassword, 'customer'), ROUTES.forgotPassword);
  assert.ok(link(harness(Forgot), ROUTES.login)); assert.ok(link(harness(Reset), ROUTES.login));
});
test('unverified provider phone login offers blank registered-email entry, never another pending email', async () => {
  const h = harness(SignIn); h.respond(async () => reject(403, 'Please verify your account before logging in'));
  await h.submit({ ...loginInput, identifier: '03001234567' }); await h.click('Click here to verify');
  assert.equal(h.navigation[0][0], '/verify-email?role=provider');
  assert.deepEqual(h.navigation[0][1].state, { email: '', role: 'provider', enterEmail: true, legacyVerification: true });
  const verify = harness(Verify, { location: h.navigation[0][1], authState: { pendingEmail: 'someone-else@example.com', pendingRole: 'provider' } });
  assert.equal(verify.defaults.email, ''); assert.doesNotMatch(text(verify.tree), /03001234567|someone-else/);
  await verify.click('Resend verification code'); assert.equal(verify.calls.length, 0);
  assert.match(text(verify.tree), /Enter your registered email/);
  verify.enterEmail('provider@example.com'); await verify.click('Resend verification code');
  assert.equal(verify.calls[0].url, '/auth/provider/resend-otp'); assert.deepEqual(JSON.parse(verify.calls[0].data), { email: 'provider@example.com' });
});
test('unverified provider email login preserves the entered email for verification', async () => {
  const h = harness(SignIn); h.respond(async () => reject(403, 'Please verify your account before logging in'));
  await h.submit({ ...loginInput, identifier: ' PROVIDER@example.com ' }); await h.click('Click here to verify');
  assert.equal(h.navigation[0][1].state.email, 'provider@example.com');
});
test('provider signup delivery failure recovers the created account without claiming mail delivery', async () => {
  const h = harness(SignUp);
  const message = 'Registration pending, but email delivery failed. Please request a new code later.';
  const expiresAt = new Date(Date.now() + 86400000).toISOString();
  h.respond(async () => { throw { response: { status: 503, data: { message, pending: true, expiresAt } } }; }); await h.submit(signupInput);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, '/auth/provider/signup');
  assert.deepEqual(h.actions[0].payload, { email: signupInput.email, role: 'provider' });
  assert.equal(h.navigation[0][0], '/verify-email?role=provider');
  const verify = harness(Verify, { location: h.navigation[0][1], pending: { pending: true, expiresAt } });
  await verify.flush();
  assert.match(text(verify.tree), /email delivery failed/); assert.doesNotMatch(text(verify.tree), /We sent|has been sent/);
  assert.equal(verify.defaults.email, signupInput.email);
  verify.tick(60);
  await verify.click('Resend verification code');
  assert.equal(verify.calls[0].url, '/auth/provider/resend-otp');
  assert.match(text(verify.tree), /If this email belongs/);
  assert.doesNotMatch(text(verify.tree), /has been sent|We sent|delivery failed/);
  assert.doesNotMatch(JSON.stringify(h.navigation), /Password123/);
});
test('unrelated signup 503 and duplicate-account errors do not claim account creation', async () => {
  for (const status of [503, 409, 500]) {
    const h = harness(SignUp); h.respond(async () => reject(status, 'Please try again later')); await h.submit(signupInput);
    assert.equal(h.navigation.length, 0); assert.equal(h.actions.length, 0); assert.match(text(h.tree), /Please try again later/);
  }
});
test('successful provider signup and OTP verification use existing contracts and provider login', async () => {
  const h = harness(SignUp); await h.submit(signupInput);
  assert.equal(h.navigation[0][0], '/verify-email?role=provider');
  const verify = harness(Verify, { location: h.navigation[0][1], pending: { pending: true, expiresAt: h.navigation[0][1].state.expiresAt } }); await verify.submit({ otp: '123456' });
  assert.equal(verify.calls[0].url, '/auth/provider/verify-email');
  assert.deepEqual(JSON.parse(verify.calls[0].data), { otp: '123456' });
  assert.equal(verify.navigation[0][0], ROUTES.providerLogin);
});
test('verification query role survives refresh without leaking another role pending email', async () => {
  const h = harness(Verify, { location: { search: '?role=provider' }, authState: { pendingEmail: 'customer@example.com', pendingRole: 'customer' } });
  assert.equal(h.defaults.email, ''); await h.flush(); await h.click('Verify an existing provider account'); await h.submit({ email: signupInput.email, otp: '123456' });
  assert.equal(h.calls[0].url, '/auth/provider/verify-email'); assert.equal(h.navigation[0][0], ROUTES.providerLogin);
});
for (const [password, valid] of [['x'.repeat(7), false], ['x'.repeat(8), true], ['x'.repeat(72), true], ['x'.repeat(73), false], ['é'.repeat(36), true], ['é'.repeat(37), false], ['😀'.repeat(18), true], ['😀'.repeat(19), false]]) {
  test(`signup/reset UTF-8 boundary: ${new TextEncoder().encode(password).length} bytes, valid=${valid}`, () => {
    assert.equal(signUpSchema.safeParse({ ...signupInput, password, confirmPassword: password }).success, valid);
    assert.equal(resetPasswordSchema.safeParse({ ...resetInput, newPassword: password, confirmPassword: password }).success, valid);
  });
}
test('provider/customer protected routes admit only their own authenticated role', () => {
  for (const [Page, accepted, loginRoute] of [[ProviderRoute, 'PROVIDER', ROUTES.providerLogin], [CustomerRoute, 'CUSTOMER', ROUTES.login]]) {
    assert.equal(harness(Page).tree.props.to, loginRoute);
    for (const role of ['CUSTOMER', 'PROVIDER', 'ADMIN']) {
      const h = harness(Page, { authState: { user: { id: role, role }, isAuthenticated: true } });
      assert.equal(h.tree.type, role === accepted ? 'outlet' : 'navigate');
      if (role !== accepted) assert.equal(h.tree.props.to, ROUTES.home);
    }
    const waiting = harness(Page, { authState: { authInitialized: false } }); assert.match(text(waiting.tree), /Checking your account/);
    const failed = harness(Page, { authState: { sessionError: 'Unable to check your account' } }); assert.equal(failed.tree.props.role, 'alert');
  }
});

test('provider resend cooldown prevents repeated calls and 429 remains retryable', async () => {
  const h = harness(Verify, { location: { search: '?role=provider', state: { email: signupInput.email, enterEmail: true, legacyVerification: true } } });
  h.respond(async () => reject(429, 'Too many OTP requests. Please try again later.'));
  await h.click('Resend verification code');
  assert.match(text(h.tree), /Too many OTP requests/); assert.doesNotMatch(text(h.tree), /has been sent/);
  h.respond(async () => ({ message: 'If this email belongs to an unverified account, a verification code will be sent if eligible.' }));
  assert.equal(all(h.tree, node => node.type === 'button' && text(node).includes('Resend verification code')).length, 0); assert.equal(h.calls.length, 1);
  h.tick(60); await h.click('Resend verification code');
  assert.equal(h.calls.length, 2); assert.match(text(h.tree), /60\s*s/);
  h.tick(60); await h.click('Resend verification code'); assert.equal(h.calls.length, 3);
});
test('customer signup and verification still use customer endpoints and login', async () => {
  const h = harness(SignUp, { role: 'customer' }); await h.submit(signupInput);
  assert.equal(h.calls[0].url, '/auth/customer/signup'); assert.equal(h.navigation[0][0], ROUTES.verifyEmail);
  const verify = harness(Verify, { location: h.navigation[0][1] }); await verify.submit({ email: signupInput.email, otp: '123456' });
  assert.equal(verify.calls[0].url, '/auth/customer/verify-email'); assert.equal(verify.navigation[0][0], ROUTES.login);
});

const pendingResponse = () => ({ pending: true, expiresAt: new Date(Date.now() + 86400000).toISOString() });
const recoveryInput = { recoveryToken: 'a'.repeat(64), newPassword: 'NewPassword123!', confirmPassword: 'NewPassword123!' };
const genericRecovery = 'If an eligible pending registration exists, recovery instructions will be emailed if permitted.';
const freshVerify = () => harness(Verify, { location: { search: '?role=provider', state: { enterEmail: true } }, pending: pendingResponse() });
const didAuthenticate = h => h.actions.some(action => action.type === 'auth/setUser');

test('pending provider signup uses structured pending response, never a user or authenticated session', async () => {
  const h = harness(SignUp); await h.submit(signupInput);
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].withCredentials, true);
  assert.deepEqual(JSON.parse(h.calls[0].data), { fullName: signupInput.fullName, email: signupInput.email, phone: signupInput.phone, password: signupInput.password });
  assert.equal(h.navigation[0][1].state.pendingRegistration, true);
  assert.equal(didAuthenticate(h), false); assert.equal(h.ui.state.auth.isAuthenticated, false);
  assert.doesNotMatch(JSON.stringify(h.navigation), /Password123|confirmPassword|userId/);
});
test('old permanent-user signup response and malformed pending response never claim pending success', async () => {
  for (const response of [{ user: { id: 'old-provider' } }, { pending: true }, { pending: true, expiresAt: 'bad' }, { pending: true, expiresAt: new Date(Date.now() - 1).toISOString() }]) {
    const h = harness(SignUp); h.respond(async () => response); await h.submit(signupInput);
    assert.equal(h.navigation.length, 0); assert.equal(h.actions.length, 0);
  }
});
test('provider signup validation errors are displayed and no account/session is assumed', async () => {
  const h = harness(SignUp); h.respond(async () => { throw { response: { status: 400, data: { message: 'Invalid input', errors: ['A valid phone is required'] } } }; });
  await h.submit(signupInput); assert.match(text(h.tree), /A valid phone is required/); assert.equal(h.navigation.length, 0);
});
test('signup and provider login check pending status once per entry and offer resume', async () => {
  for (const Page of [SignUp, SignIn]) {
    const h = harness(Page, { pending: pendingResponse() }); await h.flush();
    for (let i = 0; i < 10; i++) h.render();
    assert.equal(h.statusCalls.length, 1); assert.equal(h.statusCalls[0].withCredentials, true);
    const resume = link(h, '/verify-email?role=provider'); assert.ok(resume); assert.match(text(resume), /Continue pending/);
    assert.ok(link(h, ROUTES.providerRegistrationRecovery)); assert.equal(didAuthenticate(h), false);
  }
});
test('same-browser verification resumes using cookie and OTP without an email or stored signup details', async () => {
  const h = harness(Verify, { location: { search: '?role=provider' }, pending: pendingResponse(), authState: { pendingEmail: 'stale@example.com', pendingRole: 'provider' } });
  await h.flush(); assert.equal(all(h.tree, node => node.type === 'input' && node.props.id === 'email').length, 0);
  assert.doesNotMatch(text(h.tree), /stale@example.com/); await h.submit({ otp: ' 123456 ' });
  assert.deepEqual(JSON.parse(h.calls[0].data), { otp: '123456' }); assert.equal(h.calls[0].withCredentials, true);
  assert.equal(h.navigation[0][0], ROUTES.providerLogin); assert.equal(didAuthenticate(h), false);
});
test('missing or expired pending cookie shows restart/recovery without sending an email-only pending verification', async () => {
  const h = harness(Verify, { location: { search: '?role=provider' } }); await h.flush();
  assert.match(text(h.tree), /No valid pending registration/); assert.ok(link(h, ROUTES.providerRegistrationRecovery));
  await h.submit({ email: signupInput.email, otp: '123456' }); assert.equal(h.calls.length, 0); assert.equal(h.navigation.length, 0);
});
test('an expired success-shaped pending status is not accepted as a valid registration', async () => {
  const h = harness(Verify, { location: { search: '?role=provider' }, pending: { pending: true, expiresAt: new Date(Date.now() - 1).toISOString() } }); await h.flush();
  assert.match(text(h.tree), /Unable to check/); await h.submit({ email: signupInput.email, otp: '123456' }); assert.equal(h.calls.length, 0);
});
test('pending status network/server failure is retryable without redirect loops or signup-detail exposure', async () => {
  const h = harness(Verify, { location: { search: '?role=provider' }, statusResponse: async () => { throw new Error('Network down'); } }); await h.flush();
  assert.match(text(h.tree), /Unable to check/); assert.equal(h.navigation.length, 0); assert.equal(h.statusCalls.length, 1);
  h.statusRespond(async () => pendingResponse()); await h.click('Check again'); await h.flush();
  assert.equal(h.statusCalls.length, 2); await h.submit({ otp: '123456' }); assert.equal(h.navigation[0][0], ROUTES.providerLogin);
});
test('aborted pending check cannot offer stale resume or set authenticated state', async () => {
  let finish; const h = harness(SignUp, { statusResponse: () => new Promise(resolve => { finish = resolve; }) }); await h.flush();
  h.unmount(); finish(pendingResponse()); await h.flush(); assert.equal(link(h, '/verify-email?role=provider'), undefined); assert.equal(didAuthenticate(h), false);
});
for (const message of ['Invalid verification code', 'Verification code has expired']) test(`pending OTP failure stays unverified: ${message}`, async () => {
  const h = freshVerify(); h.respond(async () => reject(400, message)); await h.submit({ otp: '123456' });
  assert.match(text(h.tree), new RegExp(message)); assert.equal(h.navigation.length, 0); assert.equal(didAuthenticate(h), false);
});
test('exhausted OTP requires a fresh resend before another verification attempt', async () => {
  const h = freshVerify(); h.respond(async () => reject(429, 'Too many incorrect attempts. Request a new code.'));
  await h.submit({ otp: '123456' }); await h.submit({ otp: '123456' }); assert.equal(h.calls.length, 1); assert.match(text(h.tree), /Request a fresh code/);
  h.respond(async () => ({ message: 'Verification code sent' })); await h.click('Resend verification code');
  assert.equal(h.calls[1].url, '/auth/provider/resend-otp'); assert.deepEqual(JSON.parse(h.calls[1].data), {});
  await h.submit({ otp: '123456' }); assert.equal(h.navigation[0][0], ROUTES.providerLogin);
});
test('pending resend respects server Retry-After and never fabricates delivery success', async () => {
  const h = freshVerify(); h.respond(async () => { throw { response: { status: 429, data: { message: 'Rate limited' }, headers: { 'retry-after': '120' } } }; });
  await h.click('Resend verification code'); assert.match(text(h.tree), /Rate limited/); assert.match(text(h.tree), /120/); assert.doesNotMatch(text(h.tree), /Verification code sent/);
  h.tick(119); assert.equal(all(h.tree, node => node.type === 'button' && text(node).includes('Resend verification code')).length, 0);
  h.tick(1); h.respond(async () => ({ message: 'Verification code sent' })); await h.click('Resend verification code'); assert.equal(h.calls.length, 2);
});
test('verification IP Retry-After disables guesses until the advised interval', async () => {
  const h = freshVerify(); h.respond(async () => { throw { response: { status: 429, data: { message: 'Rate limited' }, headers: { 'retry-after': '90' } } }; });
  await h.submit({ otp: '123456' }); await h.submit({ otp: '123456' }); assert.equal(h.calls.length, 1);
  h.tick(90); h.respond(async () => ({ message: 'Email verified successfully' })); await h.submit({ otp: '123456' }); assert.equal(h.navigation[0][0], ROUTES.providerLogin);
});
test('malformed verification and resend success bodies do not navigate or announce mail success', async () => {
  const h = freshVerify(); h.respond(async () => ({})); await h.submit({ otp: '123456' }); assert.equal(h.navigation.length, 0);
  await h.click('Resend verification code'); assert.doesNotMatch(text(h.tree), /Verification code sent/); assert.match(text(h.tree), /Failed to resend/);
});
test('duplicate signup, OTP verification and resend operations send one request', async () => {
  for (const kind of ['signup', 'verify', 'resend']) {
    const h = kind === 'signup' ? harness(SignUp) : freshVerify(); await h.flush();
    let finish; h.respond(() => new Promise(resolve => { finish = resolve; }));
    const resend = kind === 'resend' ? all(h.tree, node => node.type === 'button' && text(node).includes('Resend verification code'))[0].props.onClick : null;
    const start = () => kind === 'signup' ? h.submit(signupInput) : kind === 'verify' ? h.submit({ otp: '123456' }) : resend();
    const first = start(); await h.flush(); const second = start(); await h.flush(); assert.equal(h.calls.length, 1);
    finish(kind === 'signup' ? pendingResponse() : { message: 'Confirmed' }); await Promise.all([first, second]);
  }
});
test('late signup/verification responses after leaving do not navigate or mutate pending/auth state', async () => {
  for (const kind of ['signup', 'verify']) {
    const h = kind === 'signup' ? harness(SignUp) : freshVerify(); await h.flush();
    let finish; h.respond(() => new Promise(resolve => { finish = resolve; }));
    const operation = h.submit(kind === 'signup' ? signupInput : { otp: '123456' }); await h.flush(); h.unmount();
    finish(kind === 'signup' ? pendingResponse() : { message: 'Verified' }); await operation;
    assert.equal(h.actions.length, 0); assert.equal(h.navigation.length, 0);
  }
});
test('legacy provider verification still uses registered email and OTP when no pending cookie is valid', async () => {
  const h = harness(Verify, { location: { search: '?role=provider', state: { legacyVerification: true, email: signupInput.email } } });
  await h.submit({ email: signupInput.email, otp: '123456' }); assert.deepEqual(JSON.parse(h.calls[0].data), { email: signupInput.email, otp: '123456' });
  assert.equal(h.navigation[0][0], ROUTES.providerLogin);
});
test('explicit legacy verification omits cookies instead of letting a pending cookie select another account', async () => {
  const h = harness(Verify, { location: { search: '?role=provider', state: { legacyVerification: true, email: 'legacy@example.com' } }, pending: pendingResponse() });
  await h.flush(); assert.equal(h.statusCalls.length, 0);
  await h.submit({ email: 'legacy@example.com', otp: '123456' });
  assert.deepEqual(JSON.parse(h.calls[0].data), { email: 'legacy@example.com', otp: '123456' });
  assert.equal(h.calls[0].withCredentials, false); assert.equal(h.navigation[0][0], ROUTES.providerLogin);
});
test('recovery route is public and uses existing AuthLayout without a provider session', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /path: ROUTES.providerRegistrationRecovery,\s*element: <RecoverProviderRegistrationPage/);
  const h = harness(Recover); assert.equal(h.ui.state.auth.isAuthenticated, false); assert.equal(h.statusCalls.length, 0);
  assert.ok(link(h, ROUTES.providerLogin)); assert.ok(link(h, ROUTES.providerSignup));
});
test('recovery email request preserves generic privacy response and allows immediate secret entry', async () => {
  const h = harness(Recover); h.respond(async () => ({ message: genericRecovery })); await h.submit({ email: ' PROVIDER@example.com ' });
  assert.equal(h.calls[0].url, '/auth/provider/recover-registration'); assert.deepEqual(JSON.parse(h.calls[0].data), { email: 'provider@example.com' });
  assert.match(text(h.tree), /If an eligible pending registration exists/); assert.doesNotMatch(text(h.tree), /We sent|account exists|email has been sent/);
  await h.click('I already have recovery instructions'); assert.match(text(h.tree), /Recovery secret/);
  h.respond(async () => pendingResponse()); await h.submit(recoveryInput); assert.equal(h.calls[1].url, '/auth/provider/recover-registration/confirm');
});
test('cross-device recovery confirmation sends only secret/new password and rotates into OTP without authentication', async () => {
  const h = harness(Recover); await h.click('I already have recovery instructions'); await h.submit(recoveryInput);
  assert.deepEqual(JSON.parse(h.calls[0].data), { recoveryToken: recoveryInput.recoveryToken, newPassword: recoveryInput.newPassword }); assert.equal(h.calls[0].withCredentials, true);
  assert.equal(h.navigation[0][0], '/verify-email?role=provider'); assert.equal(h.navigation[0][1].state.pendingRegistration, true);
  assert.deepEqual(h.actions[0].payload, { email: '', role: 'provider' }); assert.equal(didAuthenticate(h), false);
  assert.doesNotMatch(JSON.stringify([h.navigation, h.actions]), /aaaaaaaa|NewPassword123/);
  const verify = harness(Verify, { location: { search: '?role=provider', ...h.navigation[0][1] }, pending: pendingResponse() }); await verify.submit({ otp: '123456' });
  assert.equal(verify.navigation[0][0], ROUTES.providerLogin); assert.equal(didAuthenticate(verify), false);
});
for (const label of ['Invalid recovery secret', 'Recovery secret expired']) test(`${label} leaves recovery retryable without success`, async () => {
  const h = harness(Recover); await h.click('I already have recovery instructions'); h.respond(async () => reject(400, label)); await h.submit(recoveryInput);
  assert.match(text(h.tree), /Invalid or expired recovery secret\. Check your email or request new instructions\./); assert.equal(h.navigation.length, 0); assert.equal(h.actions.length, 0); assert.ok(all(h.tree, node => node.type === 'input' && node.props.id === 'recoveryToken').length);
});
test('malformed recovery secrets/URLs and invalid new passwords never reach the API', async () => {
  const h = harness(Recover); await h.click('I already have recovery instructions');
  for (const recoveryToken of ['', 'bad', 'https://example.invalid/recover?token=' + 'a'.repeat(64), 'A'.repeat(64)]) await h.submit({ ...recoveryInput, recoveryToken });
  await h.submit({ ...recoveryInput, newPassword: 'é'.repeat(37), confirmPassword: 'é'.repeat(37) });
  await h.submit({ ...recoveryInput, confirmPassword: 'DifferentPassword!' }); assert.equal(h.calls.length, 0);
});
test('recovery uses the exact UTF-8 password policy and preserves entered password bytes', async () => {
  for (const [newPassword, valid] of [['x'.repeat(7), false], ['x'.repeat(72), true], ['é'.repeat(36), true], ['é'.repeat(37), false]]) {
    assert.equal(providerRegistrationRecoverySchema.safeParse({ ...recoveryInput, newPassword, confirmPassword: newPassword }).success, valid);
  }
  const h = harness(Recover); await h.click('I already have recovery instructions'); const newPassword = '  NewPassword123!  ';
  await h.submit({ ...recoveryInput, newPassword, confirmPassword: newPassword }); assert.equal(JSON.parse(h.calls[0].data).newPassword, newPassword);
});
test('recovery network failures, malformed successes and rate limits never establish pending/auth state', async () => {
  const h = harness(Recover); await h.click('I already have recovery instructions'); h.respond(async () => { throw new Error('Network failure'); });
  await h.submit(recoveryInput); assert.equal(h.navigation.length, 0); assert.match(text(h.tree), /check your connection/);
  h.respond(async () => ({})); await h.submit(recoveryInput); assert.equal(h.actions.length, 0);
  h.respond(async () => { throw { response: { status: 429, data: { message: 'Please wait' }, headers: { 'retry-after': '120' } } }; });
  await h.submit(recoveryInput); const count = h.calls.length; await h.submit(recoveryInput); assert.equal(h.calls.length, count);
  h.tick(120); h.respond(async () => pendingResponse()); await h.submit(recoveryInput); assert.equal(h.navigation.length, 1);
});
test('recovery duplicate submissions and stale completion are ignored', async () => {
  const h = harness(Recover); await h.click('I already have recovery instructions'); let finish;
  h.respond(() => new Promise(resolve => { finish = resolve; })); const first = h.submit(recoveryInput); await h.flush(); const second = h.submit(recoveryInput); await h.flush();
  assert.equal(h.calls.length, 1); h.unmount(); finish(pendingResponse()); await Promise.all([first, second]); assert.equal(h.navigation.length, 0); assert.equal(h.actions.length, 0);
});
test('pending metadata never admits a protected provider route, and customer pages do not check pending provider state', async () => {
  const blocked = harness(ProviderRoute, { authState: { pendingRole: 'provider', pendingEmail: signupInput.email } }); assert.equal(blocked.tree.props.to, ROUTES.providerLogin);
  for (const Page of [SignIn, SignUp, Verify]) { const h = harness(Page, { role: 'customer' }); await h.flush(); assert.equal(h.statusCalls.length, 0); }
});
test('pending registration that expires while verification is open is rechecked before any write', async () => {
  const pending = pendingResponse(); const h = harness(Verify, { location: { search: '?role=provider' }, pending }); await h.flush();
  const originalNow = Date.now;
  try {
    Date.now = () => Date.parse(pending.expiresAt) + 1;
    await h.submit({ otp: '123456' }); assert.equal(h.calls.length, 0); assert.equal(h.navigation.length, 0);
    assert.equal(h.statusCalls.length, 2);
  } finally { Date.now = originalNow; h.unmount(); }
});
test('recovery does not consume or echo query-string credentials or claim email delivery on request failure', async () => {
  const h = harness(Recover, { location: { search: '?recoveryToken=' + recoveryInput.recoveryToken } }); await h.flush();
  assert.equal(h.calls.length, 0); assert.doesNotMatch(text(h.tree), /aaaaaaaa/);
  h.respond(async () => reject(503, 'Service unavailable')); await h.submit({ email: 'provider@example.com' });
  assert.match(text(h.tree), /Service unavailable/); assert.doesNotMatch(text(h.tree), /If an eligible pending registration exists/); assert.equal(h.navigation.length, 0);
});
test('switching recovery steps preserves request cooldown but never carries secrets back to the email form', async () => {
  const h = harness(Recover); h.respond(async () => ({ message: genericRecovery })); await h.submit({ email: 'provider@example.com' });
  await h.click('I already have recovery instructions'); await h.click('Request a new recovery email');
  const before = h.calls.length; await h.submit({ email: 'provider@example.com' }); assert.equal(h.calls.length, before);
  assert.equal(all(h.tree, node => node.type === 'input' && node.props.id === 'recoveryToken').length, 0);
  h.tick(60); await h.submit({ email: 'provider@example.com' }); assert.equal(h.calls.length, before + 1);
});

test('installed Axios fetch transport sends legacy verification/resend with credentials omit on both origin layouts', async () => {
  const originalAdapter = api.defaults.adapter, originalEnv = api.defaults.env, originalBase = api.defaults.baseURL;
  const requests = [];
  const source = (await readFile(new URL('../src/api/authApi.js', import.meta.url), 'utf8')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)).replace("'./liveLocationApi.js'", JSON.stringify('data:text/javascript,export function stopLocationSharingOnLogout() {}'));
  const legacyApi = await import(moduleUrl(source));
  api.defaults.env = { ...originalEnv, fetch: async request => {
    requests.push(request);
    return new Response(JSON.stringify({ message: 'Confirmed' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } };
  try {
    for (const base of ['http://localhost:5173/api', 'http://localhost:5000/api']) {
      api.defaults.baseURL = base;
      await legacyApi.verifyLegacyProviderEmail(' LEGACY@example.com ', ' 123456 ');
      await legacyApi.resendLegacyProviderOtp(' LEGACY@example.com ');
    }
    assert.equal(requests.length, 4);
    for (const request of requests) assert.equal(request.credentials, 'omit');
    assert.deepEqual(await requests[0].json(), { email: 'legacy@example.com', otp: '123456' });
    assert.equal(api.defaults.withCredentials, true);
  } finally { api.defaults.adapter = originalAdapter; api.defaults.env = originalEnv; api.defaults.baseURL = originalBase; }
});

test('customer registration requires consent and matching passwords before submission', async () => {
  for (const invalid of [{ agreeToTerms: false }, { confirmPassword: 'different' }, { phone: '123' }, { email: 'invalid' }]) {
    const h = harness(SignUp, { role: 'customer' });
    await h.submit({ ...signupInput, ...invalid });
    assert.equal(h.calls.length, 0);
    assert.equal(h.navigation.length, 0);
  }
});

test('customer signup accepts supported mobile formats and only sends registration fields', async () => {
  for (const phone of ['03001234567', '+923001234567', '00923001234567', '3001234567']) {
    const h = harness(SignUp, { role: 'customer' });
    await h.submit({ ...signupInput, phone, email: ' Customer@example.test ' });
    const data = JSON.parse(h.calls[0].data);
    assert.deepEqual(Object.keys(data).sort(), ['email', 'fullName', 'password', 'phone']);
    assert.equal(data.phone, phone);
    assert.equal(data.email, 'customer@example.test');
    assert.equal(h.navigation[0][0], ROUTES.verifyEmail);
  }
});

test('customer signup failures keep the form open and hide internal messages', async () => {
  for (const status of [400, 409, 429, 500, 503]) {
    const h = harness(SignUp, { role: 'customer' });
    h.respond(async () => reject(status, 'internal detail'));
    await h.submit(signupInput);
    assert.equal(h.navigation.length, 0);
    assert.equal(h.actions.length, 0);
    assert.doesNotMatch(text(h.tree), /internal detail/);
    assert.ok(all(h.tree, node => node.props?.role === 'alert').length);
  }
});
