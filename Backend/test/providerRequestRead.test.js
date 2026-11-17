import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/providerRequestRoutes.js';
import { listProviderRepairRequests } from '../src/services/providerRequestService.js';
import { AUTH_COOKIE_NAME } from '../src/utils/cookieOptions.js';

const saved = { user: prisma.user.findUnique, skills: prisma.providerSkill.findMany,
  count: prisma.repairRequest.count, many: prisma.repairRequest.findMany,
  tx: prisma.$transaction, secret: process.env.JWT_SECRET };
let server, base, rows, skills, calls;
const skill = (categoryId, verificationStatus = 'PENDING', providerId = 'provider') => ({ categoryId, verificationStatus, providerId });
const fixture = (id, categoryId = 'plumbing', extra = {}) => ({
  id, categoryId, description: 'Repair request', status: 'OPEN', job: null,
  category: { id: categoryId, name: categoryId, description: null },
  serviceArea: 'Karachi', detailedAddress: 'PRIVATE', latitude: 24, longitude: 67,
  customerId: 'PRIVATE', customer: { email: 'PRIVATE', phone: 'PRIVATE' },
  isComplexJob: false, isEmergency: false, emergencyType: null,
  createdAt: new Date('2026-01-01'), submittedAt: null,
  biddingDurationMinutes: null, biddingDeadline: null, ...extra,
});
function project(row, select) {
  return Object.fromEntries(Object.entries(select).map(([key, spec]) =>
    [key, spec === true ? row[key] : project(row[key], spec.select)]));
}
function matches(row, where) {
  assert.deepEqual(Object.keys(where).sort(), ['OR', 'categoryId', 'job', 'status']);
  assert.equal(where.status, 'OPEN'); assert.deepEqual(where.job, { is: null });
  assert.deepEqual(where.OR[0], { biddingDeadline: null });
  assert.ok(where.OR[1].biddingDeadline.gt instanceof Date);
  return where.categoryId.in.includes(row.categoryId) && row.status === 'OPEN' &&
    row.job === null && (row.biddingDeadline === null || row.biddingDeadline > where.OR[1].biddingDeadline.gt);
}
before(async () => {
  process.env.JWT_SECRET = 'isolated-provider-feed-secret';
  prisma.user.findUnique = async ({ where }) => where.id === 'deleted' ? null : ({
    id: where.id, role: ['customer', 'admin'].includes(where.id) ? where.id.toUpperCase() : 'PROVIDER',
    isVerified: where.id !== 'unverified', tokenVersion: 0,
  });
  prisma.providerSkill.findMany = async ({ where, select }) => {
    calls.skills++;
    assert.deepEqual(where, { providerId: 'provider', verificationStatus: { in: ['PENDING', 'APPROVED'] } });
    assert.deepEqual(select, { categoryId: true });
    return skills.filter(s => s.providerId === where.providerId && where.verificationStatus.in.includes(s.verificationStatus))
      .map(s => ({ categoryId: s.categoryId }));
  };
  prisma.repairRequest.count = async ({ where }) => {
    calls.count++; calls.where = where; return rows.filter(row => matches(row, where)).length;
  };
  prisma.repairRequest.findMany = async ({ where, orderBy, skip, take, select }) => {
    calls.many++; assert.strictEqual(where, calls.where);
    assert.deepEqual(orderBy, [{ createdAt: 'desc' }, { id: 'desc' }]);
    return rows.filter(row => matches(row, where)).sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      .slice(skip, skip + take).map(row => project(row, select));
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
  prisma.$transaction = saved.tx;
  if (saved.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved.secret;
});
beforeEach(() => { rows = []; skills = []; calls = { skills: 0, count: 0, many: 0 }; });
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
  assert.deepEqual(Object.keys(row).sort(), ['id', 'categoryId', 'description', 'isComplexJob', 'isEmergency',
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
