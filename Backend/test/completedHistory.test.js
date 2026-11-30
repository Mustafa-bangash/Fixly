import { publishedReviewFilter } from '../src/services/providerRatings.js';
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/repairRequestRoutes.js';

const saved = { user: prisma.user.findUnique, count: prisma.repairRequest.count, many: prisma.repairRequest.findMany,
  one: prisma.repairRequest.findFirst, ratings: prisma.rating.groupBy, tx: prisma.$transaction, secret: process.env.JWT_SECRET };
const first = '00000000-0000-4000-8000-000000000001', second = '00000000-0000-4000-8000-000000000002';
let rows, ratings, aggregateCalls, queries, server, base;
function fixture(id = first, customerId = 'customer', status = 'COMPLETED') {
  return {
    id, customerId, status, categoryId: 'category', description: 'Repair a door', isComplexJob: false, isEmergency: false,
    emergencyType: null, serviceArea: 'Islamabad', detailedAddress: 'Fixture address', latitude: null, longitude: null,
    createdAt: new Date('2026-01-01'), submittedAt: new Date('2026-01-02'), biddingDurationMinutes: 2880, biddingDeadline: new Date('2026-01-04'),
    subcategoryId: null, categoryNameSnapshot: null, subcategoryNameSnapshot: null, subcategory: null,
    category: { id: 'category', name: 'Carpenter', description: null },
    media: [{ id: 'photo', mediaType: 'PHOTO', fileUrl: 'https://example.test/photo.jpg', stage: 'BEFORE', createdAt: new Date('2026-01-02'), cleanupStatus: 'NOT_REQUIRED', cleanupLastError: 'PRIVATE' }],
    bids: [
      { id: 'bid-1', status: 'ACCEPTED', price: '99999999999999.123456789', createdAt: new Date('2026-01-02') },
      { id: 'bid-2', status: 'REJECTED', price: '2600.5', createdAt: new Date('2026-01-02') },
      { id: 'bid-3', status: 'WITHDRAWN', price: '2000', createdAt: new Date('2026-01-02') },
    ],
    job: { id: `job-${id}`, customerId, providerId: 'provider-1', status: 'COMPLETED', completedAt: new Date('2026-02-01'),
      provider: { userId: 'provider-1', isVerified: false, completedJobsCount: 3, baseLatitude: 30, verificationDocUrl: 'PRIVATE',
        user: { fullName: 'Fixture Provider', profilePhotoUrl: null, email: 'PRIVATE', phone: 'PRIVATE', passwordHash: 'PRIVATE', tokenVersion: 9 } },
      acceptedBid: { requestId: id, providerId: 'provider-1', price: '99999999999999.123456789', note: 'PRIVATE' },
      payment: { amount: '2500.25', method: 'WALLET', walletProvider: 'JAZZCASH', status: 'PAID', paidAt: new Date('2026-02-02'), commission: { providerPayoutAmount: 'PRIVATE' } },
      rating: { customerId, providerId: 'provider-1', stars: 4, writtenReview: 'Actual saved review', createdAt: new Date('2026-02-02') },
      warranty: { issuedAt: new Date('2026-02-01'), expiresAt: new Date('2026-03-01'), status: 'EXPIRED', claims: [{ resolvedBy: 'PRIVATE' }] },
    },
  };
}
function matches(row, where) {
  return !!row && Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object') {
      if ('is' in value) return matches(row[key], value.is);
      if ('not' in value) return row[key] !== value.not;
      if ('in' in value) return value.in.includes(row[key]);
    }
    return row[key] === value;
  });
}
function project(row, select) {
  if (row === null) return null;
  return Object.fromEntries(Object.entries(select).map(([key, spec]) => {
    if (spec === true) return [key, row[key]];
    if (key === '_count') return [key, Object.fromEntries(Object.entries(spec.select).map(([relation, filter]) => [relation, row[relation].filter(item => matches(item, filter.where)).length]))];
    if (Array.isArray(row[key])) return [key, row[key].filter(item => !spec.where || matches(item, spec.where)).map(item => project(item, spec.select))];
    return [key, project(row[key], spec.select)];
  }));
}
before(async () => {
  process.env.JWT_SECRET = 'isolated-completed-history-secret';
  prisma.user.findUnique = async ({ where }) => ({ id: where.id, role: where.id === 'provider' ? 'PROVIDER' : 'CUSTOMER', isVerified: true, tokenVersion: 0 });
  prisma.repairRequest.count = async ({ where }) => { queries.push({ kind: 'count', where }); return rows.filter(row => matches(row, where)).length; };
  prisma.repairRequest.findMany = async ({ where, orderBy, skip, take, select }) => {
    queries.push({ kind: 'list', where, orderBy, skip, take, select });
    const history = Boolean(where.job);
    assert.deepEqual(orderBy, history ? [{ job: { completedAt: 'desc' } }, { id: 'desc' }] : [{ createdAt: 'desc' }, { id: 'desc' }]);
    return rows.filter(row => matches(row, where)).sort((a, b) => (history ? b.job.completedAt - a.job.completedAt : b.createdAt - a.createdAt) || b.id.localeCompare(a.id)).slice(skip, skip + take).map(row => project(row, select));
  };
  prisma.repairRequest.findFirst = async ({ where, select }) => { queries.push({ kind: 'detail', where, select }); const row = rows.find(row => matches(row, where)); return row ? project(row, select) : null; };
  prisma.rating.groupBy = async args => {
    aggregateCalls.push(args);
    assert.deepEqual(args.by, ['providerId']); assert.deepEqual(args._avg, { stars: true }); assert.deepEqual(args._count, { _all: true });
    return args.where.providerId.in.flatMap(providerId => { const values = ratings.filter(row => row.providerId === providerId); return values.length ? [{ providerId, _avg: { stars: values.reduce((sum, row) => sum + row.stars, 0) / values.length }, _count: { _all: values.length } }] : []; });
  };
  prisma.$transaction = async (callback, options) => { assert.equal(options.isolationLevel, 'RepeatableRead'); return callback(prisma); };
  const app = express(); app.use('/api/repair-requests', routes); server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}/api/repair-requests`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve)); prisma.user.findUnique = saved.user; prisma.repairRequest.count = saved.count;
  prisma.repairRequest.findMany = saved.many; prisma.repairRequest.findFirst = saved.one; prisma.rating.groupBy = saved.ratings; prisma.$transaction = saved.tx;
  if (saved.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved.secret;
});
beforeEach(() => { rows = [fixture()]; ratings = [{ providerId: 'provider-1', stars: 4 }, { providerId: 'provider-1', stars: 5 }]; aggregateCalls = []; queries = []; });
async function get(path = '?history=completed', user = 'customer') {
  const headers = user ? { Authorization: `Bearer ${jwt.sign({ id: user, role: user === 'provider' ? 'PROVIDER' : 'CUSTOMER', tokenVersion: 0 }, process.env.JWT_SECRET)}` } : {};
  const response = await fetch(base + path, { headers }); return { status: response.status, body: await response.json() };
}
test('eligible completed history returns safe nested data and preserves ordinary request fields', async () => {
  const result = await get(); assert.equal(result.status, 200); const row = result.body.requests[0];
  assert.equal(row.category.name, 'Carpenter'); assert.equal(row.status, 'COMPLETED'); assert.equal(row.bidCount, 2); assert.equal(row.photoCount, 1);
  assert.equal(row.completedJob.completedAt, '2026-02-01T00:00:00.000Z'); assert.equal(row.completedJob.provider.fullName, 'Fixture Provider');
  assert.equal(row.completedJob.provider.isVerified, false); assert.equal(row.completedJob.provider.completedJobsCount, 3);
  assert.equal(row.completedJob.provider.ratingAverage, 4.5); assert.equal(row.completedJob.provider.ratingCount, 2);
  assert.equal(row.completedJob.acceptedBidPrice, '99999999999999.123456789'); assert.deepEqual(row.completedJob.otherBidPrices, ['2600.5']);
  assert.equal(row.job, undefined); assert.equal(row.bids, undefined);
});
for (const [name, modify] of [
  ['no job', row => { row.job = null; }],
  ['incomplete job', row => { row.job.status = 'IN_PROGRESS'; }],
  ['missing completion time', row => { row.job.completedAt = null; }],
  ['disputed job', row => { row.job.status = 'DISPUTED'; }],
  ['foreign job owner', row => { row.job.customerId = 'other-customer'; }],
]) test(`history excludes ${name} before counting and paging`, async () => {
  modify(rows[0]); const list = await get(); assert.deepEqual(list.body, { requests: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
  assert.equal((await get(`/${first}?history=completed`)).status, 404); assert.equal(aggregateCalls.length, 0);
});
test('all non-completed request statuses are excluded even when a completed job exists', async () => {
  for (const status of ['DRAFT', 'OPEN', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS', 'CANCELLED', 'EXPIRED']) {
    rows[0].status = status; const result = await get(); assert.equal(result.body.pagination.total, 0, status); assert.equal((await get(`/${first}?history=completed`)).status, 404, status);
  }
});
test('foreign and missing requests have identical 404 and do not enter history lists', async () => {
  rows = [fixture(first, 'other-customer')]; assert.equal((await get()).body.requests.length, 0);
  assert.deepEqual(await get(`/${first}?history=completed`), await get(`/${second}?history=completed`));
});
test('authentication and CUSTOMER role apply to both history reads', async () => {
  for (const path of ['?history=completed', `/${first}?history=completed`]) { assert.equal((await get(path, null)).status, 401); assert.equal((await get(path, 'provider')).status, 403); }
});
test('missing payment remains null and accepted bid is not substituted as payment', async () => {
  rows[0].job.payment = null; const job = (await get()).body.requests[0].completedJob; assert.equal(job.payment, null); assert.equal(job.acceptedBidPrice, '99999999999999.123456789');
});
test('unpaid and disputed payment data stays unpaid/disputed and does not control eligibility', async () => {
  for (const status of ['PENDING', 'DISPUTED']) { rows[0].job.payment.status = status; rows[0].job.payment.paidAt = null; const job = (await get()).body.requests[0].completedJob; assert.equal(job.payment.status, status); assert.equal(job.payment.paidAt, null); assert.equal(job.payment.amount, '2500.25'); }
});
test('paid payment and wallet method are returned as persisted without losing decimal precision', async () => {
  const job = (await get()).body.requests[0].completedJob; assert.deepEqual(job.payment, { amount: '2500.25', method: 'WALLET', walletProvider: 'JAZZCASH', status: 'PAID', paidAt: '2026-02-02T00:00:00.000Z' });
  rows[0].job.payment.method = 'CASH'; rows[0].job.payment.walletProvider = null; assert.equal((await get()).body.requests[0].completedJob.payment.walletProvider, null);
});
test('missing warranty remains null; expired and active persisted statuses are not inferred from the clock', async () => {
  const expired = (await get()).body.requests[0].completedJob.warranty; assert.equal(expired.status, 'EXPIRED');
  rows[0].job.warranty.status = 'ACTIVE'; assert.equal((await get()).body.requests[0].completedJob.warranty.status, 'ACTIVE');
  rows[0].job.warranty = null; assert.equal((await get()).body.requests[0].completedJob.warranty, null);
});
test('missing customer rating and aggregate ratings are represented truthfully', async () => {
  rows[0].job.rating = null; ratings = []; const job = (await get()).body.requests[0].completedJob;
  assert.equal(job.customerRating, null); assert.equal(job.provider.ratingAverage, null); assert.equal(job.provider.ratingCount, 0);
});
test('only the matching customer review is exposed; inconsistent accepted bid price is omitted', async () => {
  let job = (await get()).body.requests[0].completedJob; assert.deepEqual(job.customerRating, { stars: 4, writtenReview: 'Actual saved review', createdAt: '2026-02-02T00:00:00.000Z' });
  rows[0].job.rating.customerId = 'other'; rows[0].job.acceptedBid.requestId = second;
  job = (await get()).body.requests[0].completedJob; assert.equal(job.customerRating, null); assert.equal(job.acceptedBidPrice, null);
  rows[0].job.rating.customerId = 'customer'; rows[0].job.rating.providerId = 'other-provider'; assert.equal((await get()).body.requests[0].completedJob.customerRating, null);
});
test('eligibility and ownership are applied in PostgreSQL before pagination, with accurate totals', async () => {
  const noJob = fixture('00000000-0000-4000-8000-000000000003'); noJob.job = null;
  rows = [fixture(), noJob, fixture(second), fixture('00000000-0000-4000-8000-000000000004', 'other')];
  const result = await get('?history=completed&page=2&limit=1'); assert.equal(result.body.requests[0].id, first);
  assert.deepEqual(result.body.pagination, { page: 2, limit: 1, total: 2, totalPages: 2 });
  const query = queries.find(query => query.kind === 'list'); assert.deepEqual(query.where.job, { is: { customerId: 'customer', status: 'COMPLETED', completedAt: { not: null } } }); assert.equal(query.take, 1); assert.equal(query.skip, 1);
});
test('history order follows completion time, then descending request ID, not request creation time', async () => {
  rows = [fixture(), fixture(second)]; rows[0].job.completedAt = new Date('2026-03-01'); rows[0].createdAt = new Date('2020-01-01');
  assert.equal((await get()).body.requests[0].id, first); rows[0].job.completedAt = rows[1].job.completedAt; assert.equal((await get()).body.requests[0].id, second);
});
test('rating aggregation is batched once for page providers and skipped for empty pages', async () => {
  rows = [fixture(), fixture(second)]; await get(); assert.equal(aggregateCalls.length, 1); assert.deepEqual(aggregateCalls[0].where, { ...publishedReviewFilter, providerId: { in: ['provider-1'] } });
  aggregateCalls = []; assert.equal((await get('?history=completed&page=2')).body.requests.length, 0); assert.equal(aggregateCalls.length, 0);
});
test('ordinary completed status filtering retains inconsistent records without new fields or rating queries', async () => {
  rows = [fixture(), fixture(second)]; rows[1].job = null;
  const normal = await get('?status=COMPLETED'); assert.equal(normal.body.requests.length, 2); assert.equal(aggregateCalls.length, 0);
  assert.equal(normal.body.requests[0].completedJob, undefined); assert.equal(normal.body.requests[0].job, undefined);
  assert.equal((await get('?status=COMPLETED&history=completed')).body.requests.length, 1);
});
test('ordinary details remain readable without a job; opt-in detail requires eligible work', async () => {
  const ordinary = await get(`/${first}`); const enriched = await get(`/${first}?history=completed`); assert.equal(enriched.status, 200);
  const { completedJob, ...base } = enriched.body.request;
  const { canCancel, ...ordinaryDetails } = ordinary.body.request;
  assert.equal(canCancel, false); assert.deepEqual(base, ordinaryDetails); assert.ok(completedJob);
  rows[0].job = null; assert.equal((await get(`/${first}`)).status, 200); assert.equal((await get(`/${first}?history=completed`)).status, 404);
});
test('history query validation rejects ambiguous selectors, incompatible statuses and client ownership filters', async () => {
  for (const query of ['history=', 'history=true', 'history=COMPLETED', 'history=completed&history=completed', 'history=completed&status=OPEN', 'history=completed&customerId=other', 'history=completed&limit=101']) assert.equal((await get('?' + query)).status, 400, query);
  assert.equal((await get(`/${first}?history=invalid`)).status, 400);
});
test('public completed-job projection never exposes credentials, documents, contacts, payouts or claim internals', async () => {
  const result = await get(`/${first}?history=completed`); assert.equal(result.status, 200); assert.equal(JSON.stringify(result.body).includes('PRIVATE'), false);
  const job = result.body.request.completedJob; assert.deepEqual(Object.keys(job.provider).sort(), ['fullName', 'profilePhotoUrl', 'isVerified', 'completedJobsCount', 'ratingAverage', 'ratingCount'].sort());
  assert.equal(job.customerId, undefined); assert.equal(job.provider.userId, undefined); assert.equal(job.payment.commission, undefined); assert.equal(job.warranty.claims, undefined);
  assert.equal(job.customerRating.customerId, undefined);
});
