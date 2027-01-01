import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { PGlite } from '@electric-sql/pglite';
import { prisma } from '../src/config/prisma.js';
import { Prisma } from '../src/generated/prisma/client.ts';
import routes from '../src/routes/providerRequestRoutes.js';
import { lockEligibleBidProvider } from '../src/services/providerRequestEligibility.js';
import { listProviderRepairRequests, getProviderRepairRequest } from '../src/services/providerRequestService.js';
import { AUTH_COOKIE_NAME } from '../src/utils/cookieOptions.js';

const saved = { user: prisma.user.findUnique, skills: prisma.providerSkill.findMany,
  count: prisma.repairRequest.count, many: prisma.repairRequest.findMany, one: prisma.repairRequest.findFirst,
  tx: prisma.$transaction, raw: prisma.$queryRaw, secret: process.env.JWT_SECRET };
let server, base, rows, skills, calls, verificationDb, profileVerified, accountVerified;
const skill = (categoryId, verificationStatus = 'PENDING', providerId = 'provider') => ({ categoryId, verificationStatus, providerId });
const fixture = (id, categoryId = 'plumbing', extra = {}) => ({
  id, categoryId, description: 'Repair request', status: 'OPEN', job: null,
  subcategoryId: null, categoryNameSnapshot: null, subcategoryNameSnapshot: null, subcategory: null,
  category: { id: categoryId, name: categoryId, description: null },
  serviceArea: 'Karachi', detailedAddress: 'PRIVATE', latitude: 24, longitude: 67,
  customerId: 'PRIVATE', customer: { email: 'PRIVATE', phone: 'PRIVATE' },
  isComplexJob: false, isEmergency: false, emergencyType: null,
  createdAt: new Date('2026-01-01'), submittedAt: null,
  biddingDurationMinutes: null, biddingDeadline: null, ...extra,
});
function project(row, select) {
  if (row === null) return null;
  return Object.fromEntries(Object.entries(select).map(([key, spec]) => {
    if (key === 'bids') {
      assert.deepEqual(spec, { where: { providerId: 'provider', status: 'PENDING' }, take: 1, select: { id: true, status: true } });
      return [key, (row.bids ?? []).filter(bid => bid.providerId === spec.where.providerId && bid.status === spec.where.status)
        .slice(0, spec.take).map(bid => project(bid, spec.select))];
    }
    if (key === '_count') {
      assert.deepEqual(spec, { select: { bids: { where: { status: 'ACCEPTED' } } } });
      return [key, { bids: (row.bids ?? []).filter(bid => bid.status === 'ACCEPTED').length }];
    }
    if (key === 'media') {
      assert.deepEqual(spec.where, { cleanupStatus: 'NOT_REQUIRED' });
      if (spec.select.fileUrl) assert.deepEqual(spec.orderBy, [{ createdAt: 'asc' }, { id: 'asc' }]);
      return [key, (row.media ?? []).filter(item => item.cleanupStatus === spec.where.cleanupStatus)
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map(item => project(item, spec.select))];
    }
    return [key, spec === true ? row[key] : project(row[key], spec.select)];
  }));
}
function matches(row, where) {
  assert.deepEqual(Object.keys(where).sort(), ['AND', 'OR', 'categoryId', ...(where.id ? ['id'] : []), 'job', 'status']);
  assert.equal(where.status, 'OPEN'); assert.deepEqual(where.job, { is: null });
  assert.deepEqual(where.OR[0], { biddingDeadline: null });
  assert.ok(where.OR[1].biddingDeadline.gt instanceof Date);
  return (!where.id || row.id === where.id) && where.categoryId.in.includes(row.categoryId) && row.status === 'OPEN' &&
    row.job === null && (row.biddingDeadline === null || row.biddingDeadline > where.OR[1].biddingDeadline.gt);
}
before(async () => {
  process.env.JWT_SECRET = 'isolated-provider-feed-secret';
  verificationDb = new PGlite();
  await verificationDb.exec(`
    CREATE TABLE "User" (id text PRIMARY KEY, role text, "isVerified" boolean,
      "providerModerationState" text DEFAULT 'ACTIVE', "tokenVersion" integer DEFAULT 0);
    CREATE TABLE "ProviderProfile" ("userId" text PRIMARY KEY, "isVerified" boolean, "emergencyAvailable" boolean DEFAULT false, "serviceCity" text);
    CREATE TABLE "ProviderSkill" ("providerId" text, "categoryId" text, "verificationStatus" text, "removedAt" timestamp, id text);
  `);
  prisma.$queryRaw = async (strings, ...values) => {
    const sql = Prisma.sql(strings, ...values);
    return verificationDb.transaction(async tx => {
      await tx.query('INSERT INTO "User" (id, role, "isVerified") VALUES ($1, $2, $3)', ['provider', 'PROVIDER', accountVerified]);
      await tx.query('INSERT INTO "ProviderProfile" VALUES ($1, $2)', ['provider', profileVerified]);
      for (const { providerId, categoryId, verificationStatus } of skills) {
        await tx.query('INSERT INTO "ProviderSkill" VALUES ($1, $2, $3)', [providerId, categoryId, verificationStatus]);
      }
      const result = await tx.query(sql.text, sql.values);
      await tx.rollback();
      return result.rows;
    });
  };
  prisma.user.findUnique = async ({ where }) => where.id === 'deleted' ? null : ({
    id: where.id, role: ['customer', 'admin'].includes(where.id) ? where.id.toUpperCase() : 'PROVIDER',
    isVerified: where.id !== 'unverified', tokenVersion: 0, providerModerationState: 'ACTIVE',
  });
  prisma.providerSkill.findMany = async ({ where, select }) => {
    calls.skills++;
    assert.deepEqual(where, { providerId: 'provider', removedAt: null, verificationStatus: { in: ['PENDING', 'APPROVED'] },
      provider: { user: { providerModerationState: 'ACTIVE' } } });
    assert.deepEqual(select, { categoryId: true });
    return skills.filter(s => s.providerId === where.providerId && where.verificationStatus.in.includes(s.verificationStatus))
      .map(s => ({ categoryId: s.categoryId }));
  };
  prisma.repairRequest.count = async ({ where }) => {
    calls.count++; calls.where = where; return rows.filter(row => matches(row, where)).length;
  };
  prisma.repairRequest.findMany = async ({ where, orderBy, skip, take, select }) => {
    calls.many++; assert.strictEqual(where, calls.where);
    assert.deepEqual(orderBy, [{ isEmergency: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]);
    return rows.filter(row => matches(row, where)).sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      .slice(skip, skip + take).map(row => project(row, select));
  };
  prisma.repairRequest.findFirst = async ({ where, select }) => {
    calls.one++; calls.detailWhere = where;
    const row = rows.find(row => matches(row, where));
    return row ? project(row, select) : null;
  };
  prisma.$transaction = async (callback, options) => {
    assert.deepEqual(options, { isolationLevel: 'RepeatableRead' }); return callback(prisma);
  };
  const app = express(); app.use(cookieParser()); app.use('/api/provider', routes);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  base = `http://127.0.0.1:${server.address().port}/api/provider/requests`;
});
after(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  prisma.user.findUnique = saved.user; prisma.providerSkill.findMany = saved.skills;
  prisma.repairRequest.count = saved.count; prisma.repairRequest.findMany = saved.many;
  prisma.repairRequest.findFirst = saved.one;
  prisma.$transaction = saved.tx;
  prisma.$queryRaw = saved.raw;
  await verificationDb?.close();
  if (saved.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved.secret;
});
beforeEach(() => {
  rows = [];
  skills = [];
  profileVerified = true;
  accountVerified = true;
  calls = { skills: 0, count: 0, many: 0, one: 0 };
});
async function get(query = '', user = 'provider', options = {}) {
  const token = jwt.sign({ id: user, role: ['customer', 'admin'].includes(user) ? user.toUpperCase() : 'PROVIDER',
    tokenVersion: options.stale ? 1 : 0 }, process.env.JWT_SECRET, options.expired ? { expiresIn: -1 } : {});
  const headers = !user ? {} : options.cookie ? { Cookie: `${AUTH_COOKIE_NAME}=${token}` } : { Authorization: `Bearer ${token}` };
  const response = await fetch(base + query, { headers });
  return { status: response.status, body: await response.json() };
}
test('pending/approved categories match IDs; unrelated and other providers skills cannot broaden feed', async () => {
  rows = [fixture('p'), fixture('e', 'electrical'), fixture('x', 'painting')];
  for (const [registered, expected] of [
    [[skill('plumbing')], ['p']], [[skill('electrical', 'APPROVED')], ['e']],
    [[skill('plumbing'), skill('electrical', 'APPROVED'), skill('painting', 'APPROVED', 'other')], ['p', 'e']],
  ]) {
    skills = registered; const result = await get(); assert.equal(result.status, 200);
    assert.deepEqual(result.body.requests.map(row => row.id), expected);
  }
});
test('rejected skills excluded alongside pending skills', async () => {
  skills = [skill('plumbing'), skill('electrical', 'REJECTED')]; rows = [fixture('p'), fixture('e', 'electrical')];
  assert.deepEqual((await get()).body.requests.map(row => row.id), ['p']);
});
test('no eligible skills returns empty without request queries', async () => {
  rows = [fixture('p')];
  for (const registered of [[], [skill('plumbing', 'REJECTED')]]) {
    skills = registered;
    assert.deepEqual((await get('?page=2&limit=1')).body,
      { requests: [], pagination: { page: 2, limit: 1, total: 0, totalPages: 0 } });
  }
  assert.equal(calls.count, 0); assert.equal(calls.many, 0);
});
test('cross-city, outside-area and missing locations remain visible without professional approval', async () => {
  skills = [skill('plumbing')];
  rows = ['Karachi', 'Lahore', 'Rawalpindi', null].map((serviceArea, i) => fixture(String(i), 'plumbing', { serviceArea }));
  assert.deepEqual((await get()).body.requests.map(row => row.serviceArea), [null, 'Rawalpindi', 'Lahore', 'Karachi']);
});
test('only OPEN, unassigned, future/null-deadline requests returned without mutation', async () => {
  skills = [skill('plumbing')];
  rows = ['DRAFT', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED']
    .map(status => fixture(status, 'plumbing', { status }));
  rows.push(fixture('assigned', 'plumbing', { job: { id: 'job' } }),
    fixture('expired', 'plumbing', { biddingDeadline: new Date(0) }),
    fixture('future', 'plumbing', { biddingDeadline: new Date('2099-01-01') }), fixture('legacy'));
  const original = structuredClone(rows);
  assert.deepEqual((await get()).body.requests.map(row => row.id), ['legacy', 'future']); assert.deepEqual(rows, original);
});
test('deadline equal to captured cutoff is excluded', async () => {
  skills = [skill('plumbing')]; rows = [fixture('equal')]; const count = prisma.repairRequest.count;
  prisma.repairRequest.count = async args => { rows[0].biddingDeadline = new Date(args.where.OR[1].biddingDeadline.gt); return count(args); };
  try { assert.equal((await get()).body.pagination.total, 0); } finally { prisma.repairRequest.count = count; }
});
test('projection excludes exact location, identity and private relations', async () => {
  skills = [skill('plumbing')]; rows = [fixture('p')]; const row = (await get()).body.requests[0];
  assert.deepEqual(Object.keys(row).sort(), ['id', 'categoryId', 'subcategoryId', 'categoryNameSnapshot', 'subcategoryNameSnapshot', 'subcategory', 'description', 'isComplexJob', 'isEmergency',
    'emergencyType', 'status', 'serviceArea', 'createdAt', 'submittedAt', 'biddingDurationMinutes', 'biddingDeadline', 'category'].sort());
  assert.deepEqual(Object.keys(row.category).sort(), ['description', 'id', 'name']);
  assert.equal(JSON.stringify(row).includes('PRIVATE'), false);
});
test('pagination counts eligibility, sorts newest/ID, supports empty and out-of-range pages', async () => {
  skills = [skill('plumbing')];
  assert.deepEqual((await get()).body, { requests: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
  rows = [fixture('a'), fixture('b'), fixture('c', 'plumbing', { createdAt: new Date('2026-02-01') }), fixture('x', 'other')];
  for (const [page, ids] of [[1, ['c', 'b']], [2, ['a']], [3, []]]) {
    const result = await get(`?page=${page}&limit=2`);
    assert.deepEqual(result.body.requests.map(row => row.id), ids);
    assert.deepEqual(result.body.pagination, { page, limit: 2, total: 3, totalPages: 2 });
  }
  assert.equal((await get('?page=1000000&limit=100')).status, 200);
});
test('invalid pagination, repeats and client eligibility overrides rejected before DB access', async () => {
  for (const query of ['page=0', 'page=-1', 'page=01', 'page=1.5', 'page=1e2', 'page=%201', 'page=',
    'page=1000001', 'page=9007199254740993', 'page=1&page=2', 'limit=0', 'limit=101', 'limit=foo',
    'limit=1&limit=2', 'page[]=1', 'providerId=other', 'categoryId=electrical', 'status=COMPLETED',
    'city=Karachi', 'serviceArea=Lahore', 'radius=10', 'sort=oldest']) assert.equal((await get(`?${query}`)).status, 400, query);
  assert.equal(calls.skills, 0);
});
test('auth/role/session boundaries enforced before category lookup', async () => {
  for (const [user, options, status] of [[null, {}, 401], ['customer', {}, 403], ['admin', {}, 403],
    ['provider', { expired: true }, 401], ['provider', { stale: true }, 401], ['unverified', {}, 401], ['deleted', {}, 404]]) {
    assert.equal((await get('', user, options)).status, status);
  }
  assert.equal((await fetch(base, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  assert.equal(calls.skills, 0);
});
test('cookie sessions supported', async () => {
  skills = [skill('plumbing')]; rows = [fixture('p')]; const result = await get('', 'provider', { cookie: true });
  assert.equal(result.status, 200); assert.equal(result.body.requests[0].id, 'p');
});
test('missing service identity rejected', async () => {
  await assert.rejects(listProviderRepairRequests({}), error => error.status === 401); assert.equal(calls.skills, 0);
});
test('skill/count/page failures return safe 500 and sanitized logs', async () => {
  skills = [skill('plumbing')];
  for (const [model, key] of [[prisma.providerSkill, 'findMany'], [prisma.repairRequest, 'count'], [prisma.repairRequest, 'findMany']]) {
    const original = model[key], log = console.error, logs = [];
    model[key] = async () => { throw new Error('PRIVATE database credentials'); }; console.error = (...args) => logs.push(args);
    try {
      const result = await get(); assert.equal(result.status, 500);
      assert.deepEqual(result.body, { message: 'Something went wrong. Please try again.' });
      assert.equal(JSON.stringify(logs).includes('PRIVATE'), false);
    } finally { model[key] = original; console.error = log; }
  }
});

const requestId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';
const notFound = { status: 404, body: { message: 'Repair request not found' } };

test('details accept pending and approved categories, multiple skills and cookie sessions', async () => {
  rows = [fixture(requestId)];
  for (const verification of ['PENDING', 'APPROVED']) {
    skills = [skill('electrical'), skill('plumbing', verification)];
    const result = await get(`/${requestId}`, 'provider', { cookie: true });
    assert.equal(result.status, 200); assert.equal(result.body.request.id, requestId);
    assert.equal(result.body.request.status, 'OPEN'); assert.deepEqual(result.body.request.media, []);
    const { media, myBid, hasAcceptedBid, bidEligibility, ...detail } = result.body.request;
    assert.deepEqual(detail, (await get()).body.requests[0]);
    assert.deepEqual(media, []);
    assert.equal(myBid, null);
    assert.equal(hasAcceptedBid, false);
    assert.deepEqual(bidEligibility, { canSubmit: false, reason: 'BIDDING_CLOSED' });
  }
});
test('visible details and the locking submission check share the strict and relaxed policy', async t => {
  const original = process.env.PROVIDER_BID_VERIFICATION_REQUIRED;
  t.after(() => {
    if (original === undefined) delete process.env.PROVIDER_BID_VERIFICATION_REQUIRED;
    else process.env.PROVIDER_BID_VERIFICATION_REQUIRED = original;
  });
  rows = [fixture(requestId, 'plumbing', { biddingDeadline: new Date(Date.now() + 60000) })];
  const provider = { providerId: 'provider', categoryId: 'plumbing' };
  for (const [mode, verified, status, reason] of [
    ['true', true, 'APPROVED', null],
    ['true', false, 'APPROVED', 'PROFILE_VERIFICATION_PENDING'],
    ['true', true, 'PENDING', 'SKILL_APPROVAL_PENDING'],
    ['false', false, 'PENDING', null],
  ]) {
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED = mode;
    profileVerified = verified;
    skills = [skill('plumbing', status)];
    const detail = await get(`/${requestId}`);
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.body.request.bidEligibility, { canSubmit: reason === null, reason });
    assert.equal(await lockEligibleBidProvider(prisma, provider), reason === null);
  }
  for (const registered of [[], [skill('plumbing', 'REJECTED')], [skill('plumbing', 'APPROVED', 'other')]]) {
    skills = registered;
    assert.deepEqual(await get(`/${requestId}`), notFound);
    assert.equal(await lockEligibleBidProvider(prisma, provider), false);
  }
  skills = [skill('plumbing', 'APPROVED')];
  accountVerified = false;
  assert.equal(await lockEligibleBidProvider(prisma, provider), false);
  assert.equal((await get(`/${requestId}`, 'unverified')).status, 401);
});
test('manual IDs cannot access unregistered, rejected or another providers categories', async () => {
  rows = [fixture(requestId)];
  for (const registered of [[skill('electrical')], [skill('plumbing', 'REJECTED')],
    [skill('plumbing', 'APPROVED', 'other')], []]) {
    skills = registered;
    assert.deepEqual(await get(`/${requestId}`), notFound);
  }
  assert.equal(calls.one, 1); // Only the unrelated-but-eligible skill set issues a scoped query.
});
test('all unavailable statuses, assigned jobs and elapsed deadlines have the same 404 as missing IDs', async () => {
  skills = [skill('plumbing')];
  assert.deepEqual(await get(`/${requestId}`), notFound);
  for (const extra of [
    ...['DRAFT', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED'].map(status => ({ status })),
    { job: { id: 'assigned' } }, { biddingDeadline: new Date(0) },
  ]) {
    rows = [fixture(requestId, 'plumbing', extra)];
    const original = structuredClone(rows);
    assert.deepEqual(await get(`/${requestId}`), notFound);
    assert.deepEqual((await get()).body.requests, []);
    assert.deepEqual(rows, original);
  }
  rows = [fixture(otherId)]; assert.deepEqual(await get(`/${requestId}`), notFound);
});
test('future and legacy null deadlines, different cities and null general location allow details', async () => {
  skills = [skill('plumbing')];
  for (const biddingDeadline of [null, new Date('2099-01-01')]) {
    for (const serviceArea of ['Karachi', 'Lahore', null]) {
      rows = [fixture(requestId, 'plumbing', { serviceArea, biddingDeadline })];
      const result = await get(`/${requestId}`);
      assert.equal(result.status, 200); assert.equal(result.body.request.serviceArea, serviceArea);
      assert.equal(result.body.request.biddingDeadline, biddingDeadline?.toISOString() ?? null);
    }
  }
});
test('details exclude a deadline exactly equal to their server cutoff', async () => {
  skills = [skill('plumbing')]; rows = [fixture(requestId)];
  const one = prisma.repairRequest.findFirst;
  prisma.repairRequest.findFirst = args => {
    rows[0].biddingDeadline = new Date(args.where.OR[1].biddingDeadline.gt); return one(args);
  };
  try { assert.deepEqual(await get(`/${requestId}`), notFound); }
  finally { prisma.repairRequest.findFirst = one; }
});
test('details reject malformed UUIDs and all query overrides before category/database reads', async () => {
  for (const id of ['invalid', '123', 'undefined', requestId + 'x']) {
    assert.deepEqual(await get(`/${id}`), { status: 400, body: { message: 'Invalid repair request ID' } });
  }
  for (const query of ['providerId=other', 'categoryId=electrical', 'status=COMPLETED', 'city=Karachi',
    'page=1', 'history=completed', 'categoryId=x&categoryId=y']) {
    assert.deepEqual(await get(`/${requestId}?${query}`),
      { status: 400, body: { message: 'Unsupported request query parameter' } });
  }
  assert.equal(calls.skills, 0); assert.equal(calls.one, 0);
});
test('details enforce missing/invalid/expired/stale/unverified/deleted sessions and role boundaries', async () => {
  for (const [user, options, status] of [[null, {}, 401], ['customer', {}, 403], ['admin', {}, 403],
    ['provider', { expired: true }, 401], ['provider', { stale: true }, 401], ['unverified', {}, 401], ['deleted', {}, 404]]) {
    assert.equal((await get(`/${requestId}`, user, options)).status, status);
  }
  assert.equal((await fetch(`${base}/${requestId}`, { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  assert.equal(calls.skills, 0); assert.equal(calls.one, 0);
});
test('details select only safe fields and only available associated photos/videos in deterministic order', async () => {
  skills = [skill('plumbing')];
  const media = (id, mediaType = 'PHOTO', stage = 'BEFORE', cleanupStatus = 'NOT_REQUIRED', createdAt = new Date('2026-01-01')) =>
    ({ id, mediaType, stage, cleanupStatus, createdAt, fileUrl: `https://res.cloudinary.com/test/${id}`,
      publicId: 'PRIVATE', cleanupLastError: 'PRIVATE', requestId });
  rows = [fixture(requestId, 'plumbing', { media: [media('b', 'VIDEO'), media('a'),
    media('after', 'PHOTO', 'AFTER'), media('pending', 'PHOTO', 'BEFORE', 'PENDING'),
    media('failed', 'PHOTO', 'BEFORE', 'FAILED'), media('old', 'PHOTO', 'BEFORE', 'NOT_REQUIRED', new Date('2025-01-01'))] }),
    fixture(otherId, 'plumbing', { media: [media('foreign')] })];
  const original = structuredClone(rows);
  const result = await get(`/${requestId}`); assert.equal(result.status, 200);
  const row = result.body.request;
  assert.deepEqual(Object.keys(result.body), ['request']);
  assert.deepEqual(Object.keys(row).sort(), ['id', 'categoryId', 'subcategoryId', 'categoryNameSnapshot', 'subcategoryNameSnapshot', 'subcategory', 'description', 'isComplexJob', 'isEmergency',
    'emergencyType', 'status', 'serviceArea', 'createdAt', 'submittedAt', 'biddingDurationMinutes', 'biddingDeadline', 'category', 'media', 'myBid', 'hasAcceptedBid', 'bidEligibility'].sort());
  assert.equal(row.myBid, null);
  assert.equal(row.hasAcceptedBid, false);
  assert.deepEqual(row.media.map(item => item.id), ['old', 'a', 'after', 'b']);
  for (const item of row.media) assert.deepEqual(Object.keys(item).sort(), ['id', 'mediaType', 'fileUrl', 'stage', 'createdAt'].sort());
  assert.equal(row.media.at(-1).mediaType, 'VIDEO');
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false);
  assert.deepEqual(rows, original);
});

test('details disclose only the session provider pending bid and an acceptance flag', async () => {
  skills = [skill('plumbing')];
  rows = [fixture(requestId, 'plumbing', { biddingDeadline: new Date(Date.now() + 60000), bids: [
    { id: 'foreign-pending', providerId: 'other', status: 'PENDING', note: 'PRIVATE' },
    { id: 'own-historical', providerId: 'provider', status: 'REJECTED' },
    { id: 'foreign-accepted', providerId: 'other', status: 'ACCEPTED' },
  ] })];
  const first = await get(`/${requestId}`);
  assert.equal(first.status, 200);
  assert.equal(first.body.request.myBid, null);
  assert.equal(first.body.request.hasAcceptedBid, true);
  assert.deepEqual(first.body.request.bidEligibility, { canSubmit: false, reason: 'JOB_ALREADY_ASSIGNED' });
  assert.doesNotMatch(JSON.stringify(first.body), /foreign-|own-historical|PRIVATE/);
  rows[0].bids.push({ id: 'own-pending', providerId: 'provider', status: 'PENDING', price: '2500' });
  const second = await get(`/${requestId}`);
  assert.deepEqual(second.body.request.myBid, { id: 'own-pending', status: 'PENDING' });
  rows[0].bids = rows[0].bids.filter(bid => bid.status !== 'ACCEPTED');
  assert.deepEqual((await get(`/${requestId}`)).body.request.bidEligibility, { canSubmit: false, reason: 'BID_SUBMITTED' });
  assert.equal((await get(`/${requestId}?providerId=other`)).status, 400);
});
test('details handle missing service identity and database failures safely', async () => {
  await assert.rejects(getProviderRepairRequest({ requestId }), error => error.status === 401);
  skills = [skill('plumbing')];
  for (const [model, key] of [[prisma.providerSkill, 'findMany'], [prisma.repairRequest, 'findFirst']]) {
    const original = model[key], log = console.error, logs = [];
    model[key] = async () => { throw Object.assign(new Error('PRIVATE credentials'), { code: 'P1001' }); };
    console.error = (...args) => logs.push(args);
    try {
      assert.deepEqual(await get(`/${requestId}`), { status: 500, body: { message: 'Something went wrong. Please try again.' } });
      assert.equal(JSON.stringify(logs).includes('PRIVATE'), false);
      assert.equal(logs[0][1].code, 'P1001');
    } finally { model[key] = original; console.error = log; }
  }
});

test('feed filters within eligible categories, sorts before pagination and returns private-safe summaries', async t => {
  skills = [skill('plumbing'), skill('painting')];
  rows = [fixture('p', 'plumbing', {
    description: 'Call me at 03001234567',
    media: ['PHOTO', 'VIDEO'].map(mediaType => ({ id: mediaType, createdAt: new Date(), mediaType, fileUrl: 'PRIVATE', cleanupStatus: 'NOT_REQUIRED' })),
    bids: [{ id: 'PRIVATE', providerId: 'another', status: 'PENDING' }, { id: 'mine', providerId: 'provider', status: 'PENDING' }],
  }), fixture('a', 'painting'), fixture('b', 'other')];
  const categories = prisma.serviceCategory.findMany, requests = prisma.repairRequest.findMany;
  t.after(() => { prisma.serviceCategory.findMany = categories; prisma.repairRequest.findMany = requests; });
  prisma.serviceCategory.findMany = async ({ where, select }) => {
    assert.deepEqual(select, { id: true, name: true });
    return rows.filter(row => matches(row, where.repairRequests.some)).map(row => project(row.category, select));
  };
  prisma.repairRequest.findMany = async ({ where, orderBy, select, skip, take }) => {
    assert.strictEqual(where, calls.where);
    assert.deepEqual(orderBy, [{ isEmergency: 'desc' }, { biddingDeadline: { sort: 'asc', nulls: 'last' } },
      { createdAt: 'desc' }, { id: 'desc' }]);
    return rows.filter(row => matches(row, where)).slice(skip, skip + take).map(row => project(row, select));
  };
  const feed = '?view=feed&sort=deadline&service=';
  const result = await get(feed + 'plumbing');
  assert.equal(result.status, 200);
  assert.equal(result.body.pagination.total, 1);
  assert.deepEqual(result.body.categories.map(c => c.id), ['plumbing', 'painting']);
  const [card] = result.body.requests;
  assert.equal(card.description, null);
  assert.equal(card.photoCount, 1);
  assert.equal(card.videoCount, 1);
  assert.deepEqual(card.myBid, { id: 'mine', status: 'PENDING' });
  assert.doesNotMatch(JSON.stringify(result.body), /PRIVATE|fileUrl|latitude|customer|03001234567/);
  assert.equal((await get(feed + 'other')).body.pagination.total, 0);
  assert.equal((await get('?view=feed&sort=oldest')).status, 400);
  assert.equal((await get('?view=feed&service=a&service=b')).status, 400);
});
