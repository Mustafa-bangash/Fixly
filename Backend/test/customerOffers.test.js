import { publishedReviewFilter } from '../src/services/providerRatings.js';
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { Prisma } from '../src/generated/prisma/client.ts';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/repairRequestRoutes.js';
import { AUTH_COOKIE_NAME } from '../src/utils/cookieOptions.js';

const ownerId = 'customer', requestId = '11111111-1111-4111-8111-111111111111';
const missingId = '22222222-2222-4222-8222-222222222222';
const saved = { user: prisma.user.findUnique, transaction: prisma.$transaction, secret: process.env.JWT_SECRET };
let requests, bids, ratings, outcomes, queries, server, base;
function provider(id = 'provider-1') {
  return { userId: id, isVerified: false, completedJobsCount: 7, baseLatitude: 33, baseLongitude: 73, reliabilityScore: 8,
    user: { fullName: 'Fixture Provider', profilePhotoUrl: null, email: 'PRIVATE', phone: 'PRIVATE', passwordHash: 'PRIVATE', tokenVersion: 9 },
    skills: [
      { id: 'skill-3', removedAt: null, verificationStatus: 'REJECTED', verificationDocUrl: 'PRIVATE', category: { name: 'Painting' } },
      { id: 'skill-2', removedAt: null, verificationStatus: 'APPROVED', verificationDocUrl: 'PRIVATE', reviewedBy: 'PRIVATE', category: { name: 'Plumbing' } },
      { id: 'skill-1', removedAt: null, verificationStatus: 'APPROVED', verificationDocUrl: 'PRIVATE', category: { name: 'Carpenter' } },
      { id: 'removed', removedAt: new Date(), verificationStatus: 'APPROVED', category: { name: 'Removed' } },
      { id: 'skill-4', removedAt: null, verificationStatus: 'PENDING', verificationDocUrl: 'PRIVATE', category: { name: 'Electrician' } },
    ],
  };
}
function bid(id = 'bid-1', status = 'PENDING', amount = '2500.5', providerId = 'provider-1') {
  return { id, requestId, providerId, status, price: new Prisma.Decimal(amount), etaMinutes: 60, note: null, createdAt: new Date('2026-01-01T00:00:00Z'),
    provider: provider(providerId), commission: 'PRIVATE', payout: 'PRIVATE' };
}
function matches(row, where) {
  return !!row && Object.entries(where).every(([key, value]) => value && typeof value === 'object' && 'in' in value ? value.in.includes(row[key]) : row[key] === value);
}
function field(row, order) {
  const [key, direction] = Object.entries(order)[0];
  return typeof direction === 'object' ? [row[key]?.[Object.keys(direction)[0]], Object.values(direction)[0]] : [row[key], direction];
}
function sortRows(rows, orderBy) {
  return [...rows].sort((left, right) => {
    for (const order of orderBy) {
      const [a, direction] = field(left, order), [b] = field(right, order);
      const comparison = a instanceof Prisma.Decimal ? a.comparedTo(b) : a instanceof Date ? a - b : typeof a === 'number' ? a - b : String(a).localeCompare(String(b));
      if (comparison) return direction === 'desc' ? -comparison : comparison;
    }
    return 0;
  });
}
function project(row, select) {
  if (row === null) return null;
  return Object.fromEntries(Object.entries(select).map(([key, spec]) => {
    if (spec === true) return [key, row[key]];
    if (Array.isArray(row[key])) {
      const filtered = row[key].filter(item => !spec.where || matches(item, spec.where));
      return [key, (spec.orderBy ? sortRows(filtered, spec.orderBy) : filtered).map(item => project(item, spec.select))];
    }
    return [key, project(row[key], spec.select)];
  }));
}
const tx = {
  serviceCategory: { findMany: async ({ where, select }) => {
    assert.deepEqual(where, { status: 'ACTIVE' });
    assert.deepEqual(select.subcategories.where, { status: 'ACTIVE' });
    return [{ id: 'category', name: 'Carpenter', description: null, subcategories: [] }];
  } },
  repairRequest: { findFirst: async args => { queries.push({ kind: 'request', ...args }); const request = requests.find(row => matches(row, args.where)); return request ? project(request, args.select) : null; } },
  bid: {
    count: async args => { queries.push({ kind: 'count', ...args }); return bids.filter(row => matches(row, args.where)).length; },
    findMany: async args => { queries.push({ kind: 'list', ...args }); return sortRows(bids.filter(row => matches(row, args.where)), args.orderBy).slice(args.skip, args.skip + args.take).map(row => project(row, args.select)); },
  },
  rating: { groupBy: async args => {
    queries.push({ kind: 'ratings', ...args }); assert.deepEqual(args.by, ['providerId']); assert.deepEqual(args._avg, { stars: true }); assert.deepEqual(args._count, { _all: true });
    return args.where.providerId.in.flatMap(providerId => { const rows = ratings.filter(row => row.providerId === providerId); return rows.length ? [{ providerId, _avg: { stars: rows.reduce((sum, row) => sum + row.stars, 0) / rows.length }, _count: { _all: rows.length } }] : []; });
  } },
  job: { groupBy: async args => {
    queries.push({ kind: 'jobs', ...args });
    return args.by.length === 1 ? args.where.providerId.in.map(providerId => ({ providerId, _count: { _all: 7 } }))
      : outcomes.filter(row => args.where.providerId.in.includes(row.providerId));
  } },
};
before(async () => {
  process.env.JWT_SECRET = 'isolated-customer-offers-secret';
  prisma.user.findUnique = async ({ where }) => ({ id: where.id, role: where.id === 'provider' ? 'PROVIDER' : where.id === 'admin' ? 'ADMIN' : 'CUSTOMER', isVerified: true, tokenVersion: 0 });
  prisma.$transaction = async (callback, options) => { assert.deepEqual(options, { isolationLevel: 'RepeatableRead' }); return callback(tx); };
  const app = express(); app.use(cookieParser()); app.use('/api/repair-requests', routes);
  server = app.listen(0, '127.0.0.1'); await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}/api/repair-requests`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve)); prisma.user.findUnique = saved.user; prisma.$transaction = saved.transaction;
  if (saved.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved.secret;
});
beforeEach(() => {
  requests = [{ id: requestId, customerId: ownerId, status: 'OPEN', biddingDeadline: new Date(Date.now() + 86400000), job: null }];
  bids = [bid()]; ratings = []; outcomes = []; queries = [];
});
async function get({ id = requestId, query = '', user = ownerId, cookie = false } = {}) {
  const token = user ? jwt.sign({ id: user, role: user === 'provider' ? 'PROVIDER' : user === 'admin' ? 'ADMIN' : 'CUSTOMER', tokenVersion: 0 }, process.env.JWT_SECRET) : null;
  const headers = token ? cookie ? { Cookie: `${AUTH_COOKIE_NAME}=${token}` } : { Authorization: `Bearer ${token}` } : {};
  const response = await fetch(`${base}/${id}/offers${query}`, { headers }); return { status: response.status, body: await response.json() };
}

test('owned offers return the exact public envelope, distinct bid/provider IDs and null note/photo', async () => {
  const result = await get(); assert.equal(result.status, 200); assert.deepEqual(Object.keys(result.body).sort(), ['request', 'offers', 'pagination', 'asOf'].sort());
  assert.deepEqual(result.body.pagination, { page: 1, limit: 20, total: 1, totalPages: 1 });
  const offer = result.body.offers[0]; assert.equal(offer.id, 'bid-1'); assert.equal(offer.provider.id, 'provider-1'); assert.equal(offer.note, null); assert.equal(offer.provider.profilePhotoUrl, null);
  assert.equal(offer.provider.fullName, 'Fixture Provider'); assert.equal(offer.provider.completedJobsCount, 7); assert.equal(result.body.request.hasJob, false);
});
test('owned request without offers returns accurate zero totals', async () => { bids = []; const result = await get(); assert.equal(result.status, 200); assert.deepEqual(result.body.offers, []); assert.deepEqual(result.body.pagination, { page: 1, limit: 20, total: 0, totalPages: 0 }); });
test('foreign and missing requests share the same 404 and never query bids or ratings', async () => {
  requests[0].customerId = 'other'; const foreign = await get(); const missing = await get({ id: missingId }); assert.deepEqual(foreign, missing); assert.equal(foreign.status, 404); assert.ok(queries.every(query => query.kind === 'request'));
});
test('missing authentication is rejected', async () => { assert.equal((await get({ user: null })).status, 401); assert.equal(queries.length, 0); });
test('provider and administrator roles are forbidden', async () => { for (const user of ['provider', 'admin']) assert.equal((await get({ user })).status, 403); assert.equal(queries.length, 0); });
test('existing HTTP-only cookie authentication works without a Bearer header', async () => { assert.equal((await get({ cookie: true })).status, 200); });
for (const status of ['PENDING', 'ACCEPTED', 'REJECTED']) test(`${status} bids are visible with exact persisted status and filtering`, async () => {
  bids = [bid('selected', status), bid('other', status === 'PENDING' ? 'REJECTED' : 'PENDING')]; const result = await get({ query: `?status=${status}` });
  assert.equal(result.body.offers.length, 1); assert.equal(result.body.offers[0].status, status); assert.equal(result.body.pagination.total, 1);
});
test('default visibility includes pending, accepted and rejected and excludes withdrawn from rows/totals', async () => {
  bids = ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'].map((status, index) => bid(`bid-${index}`, status)); const result = await get(); assert.equal(result.body.pagination.total, 3); assert.equal(result.body.offers.length, 3); assert.ok(result.body.offers.every(offer => offer.status !== 'WITHDRAWN'));
});
test('DRAFT requests return zero totals without bid reads even when inconsistent bids exist', async () => {
  requests[0].status = 'DRAFT'; const result = await get({ query: '?page=3&limit=1' }); assert.equal(result.status, 200); assert.deepEqual(result.body.offers, []); assert.deepEqual(result.body.pagination, { page: 3, limit: 1, total: 0, totalPages: 0 }); assert.ok(queries.every(query => query.kind === 'request'));
});
test('passed deadline is computed from asOf without modifying persisted OPEN status', async () => {
  requests[0].biddingDeadline = new Date('2000-01-01T00:00:00Z'); const result = await get(); assert.equal(result.body.request.biddingDeadlinePassed, true); assert.equal(result.body.request.status, 'OPEN'); assert.equal(requests[0].status, 'OPEN'); assert.ok(Date.parse(result.body.asOf) >= Date.parse(result.body.request.biddingDeadline)); assert.equal(result.body.offers.length, 1);
});
test('future and missing deadlines retain correct boolean/null semantics', async () => {
  assert.equal((await get()).body.request.biddingDeadlinePassed, false); requests[0].biddingDeadline = null;
  const result = await get(); assert.equal(result.body.request.biddingDeadline, null); assert.equal(result.body.request.biddingDeadlinePassed, null);
});
test('every historical request status remains readable', async () => {
  for (const status of ['OPEN', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED']) { requests[0].status = status; const result = await get(); assert.equal(result.status, 200); assert.equal(result.body.offers.length, 1); assert.equal(result.body.request.status, status); }
});
test('hasJob derives from a real related job, not ACCEPTED status', async () => {
  bids[0].status = 'ACCEPTED';
  const unbooked = (await get()).body.request;
  assert.equal(unbooked.hasJob, false);
  assert.equal(unbooked.selectedBidId, null);
  requests[0].job = { id: 'real-related-job', acceptedBid: null };
  assert.equal((await get()).body.request.hasJob, true);
  assert.equal((await get()).body.request.selectedBidId, null);
});
test('only an aligned Job identifies the owner-selected offer', async () => {
  const request = requests[0];
  request.status = 'CONFIRMED';
  const accepted = bids[0];
  accepted.status = 'ACCEPTED';
  request.job = { id: 'PRIVATE job ID', providerId: accepted.providerId, customerId: request.customerId, acceptedBid: { ...accepted } };
  const selected = await get();
  assert.equal(selected.body.request.selectedBidId, accepted.id);
  assert.doesNotMatch(JSON.stringify(selected.body), /PRIVATE job ID|customerId|acceptedBid/);
  for (const change of [{ requestId: 'other' }, { providerId: 'other' }, { status: 'PENDING' }]) {
    request.job.acceptedBid = { ...accepted, ...change };
    assert.equal((await get()).body.request.selectedBidId, null);
  }
  request.job.acceptedBid = { ...accepted };
  request.job.customerId = 'foreign';
  assert.equal((await get()).body.request.selectedBidId, null);
});
test('multiple bids from one provider remain distinct and receive one batched rating lookup', async () => {
  bids = [bid('one'), bid('two')]; const result = await get(); assert.deepEqual(new Set(result.body.offers.map(offer => offer.id)), new Set(['one', 'two'])); assert.equal(result.body.offers.length, 2);
  assert.deepEqual(queries.filter(query => query.kind === 'ratings')[0].where, { ...publishedReviewFilter, providerId: { in: ['provider-1'] } }); assert.equal(queries.filter(query => query.kind === 'ratings').length, 1);
  assert.equal(queries.filter(query => query.kind === 'jobs').length, 2);
  for (const query of queries.filter(query => query.kind === 'jobs')) assert.deepEqual(query.where.providerId.in, ['provider-1']);
});
test('offer performance reuses lifetime score DTO and computed count without leaking provider breakdown', async () => {
  bids = [bid('a'), bid('b', 'PENDING', '1000', 'new-provider')];
  bids[0].provider.completedJobsCount = 999; // The legacy stored counter is not authoritative.
  ratings = Array.from({ length: 3 }, () => ({ providerId: 'provider-1', stars: 4 }));
  outcomes = [{ providerId: 'provider-1', serviceOutcome: 'RESOLVED', _count: { _all: 5 } }];
  const result = await get();
  assert.equal(result.status, 200);
  const scored = result.body.offers.find(row => row.id === 'a').provider;
  assert.equal(scored.performance.score, 87.5);
  assert.equal(scored.completedJobsCount, 7);
  assert.equal(scored.performance.completedJobCount, 7);
  const fresh = result.body.offers.find(row => row.id === 'b').provider.performance;
  assert.equal(fresh.status, 'NEW_PROVIDER'); assert.equal(fresh.score, null);
  for (const field of ['metrics', 'weights', 'eligibility']) assert.equal(Object.hasOwn(scored.performance, field), false);
  assert.equal(queries.filter(query => query.kind === 'ratings' || query.kind === 'jobs').length, 3);
});
test('missing provider relation returns safe integrity failure without fabricated provider or partial page', async () => {
  bids[0].provider = null; const result = await get(); assert.equal(result.status, 500); assert.equal(result.body.offers, undefined); assert.equal(JSON.stringify(result.body).includes('PRIVATE'), false); assert.equal(queries.filter(query => query.kind === 'ratings').length, 0);
});
test('missing provider user relation is also a safe integrity failure', async () => { bids[0].provider.user = null; assert.equal((await get()).status, 500); });
for (const verified of [true, false]) test(`provider verification ${verified} is returned without assuming email verification`, async () => {
  bids[0].provider.isVerified = verified; assert.equal((await get()).body.offers[0].provider.isVerified, verified);
});
test('unrated provider has null average and zero count', async () => { assert.deepEqual((await get()).body.offers[0].provider.rating, { average: null, count: 0 }); });
test('rating means/counts are calculated for unique page providers in one query', async () => {
  bids = [bid('one'), bid('two', 'PENDING', '3000', 'provider-2')]; ratings = [{ providerId: 'provider-1', stars: 5 }, { providerId: 'provider-1', stars: 4 }, { providerId: 'provider-2', stars: 3 }, { providerId: 'outside-page', stars: 1 }];
  const result = await get(); assert.deepEqual(result.body.offers.find(offer => offer.provider.id === 'provider-1').provider.rating, { average: 4.5, count: 2 }); assert.equal(queries.filter(query => query.kind === 'ratings').length, 1);
  assert.deepEqual(new Set(queries.find(query => query.kind === 'ratings').where.providerId.in), new Set(['provider-1', 'provider-2']));
});
test('only APPROVED skill category names are returned with no documents or moderation fields', async () => { const result = await get(); assert.deepEqual(result.body.offers[0].provider.verifiedSkills, ['Carpenter', 'Plumbing']); const selected = queries.find(query => query.kind === 'list').select.provider.select.skills; assert.deepEqual(selected.where, { verificationStatus: 'APPROVED', removedAt: null }); });
test('Decimal serialization preserves precision and priceAsc sorts exact database decimal values', async () => {
  bids = [bid('bigger', 'PENDING', '99999999999999.1234567892'), bid('smaller', 'PENDING', '99999999999999.1234567891')];
  const result = await get({ query: '?sort=priceAsc' }); assert.deepEqual(result.body.offers.map(offer => offer.id), ['smaller', 'bigger']); assert.equal(result.body.offers[0].price, '99999999999999.1234567891');
  assert.deepEqual(queries.find(query => query.kind === 'list').orderBy, [{ price: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
});
test('ETA sorting occurs before pagination with deterministic tie-breakers', async () => {
  bids = [bid('slow'), bid('fast')]; bids[0].etaMinutes = 120; bids[1].etaMinutes = 15;
  const result = await get({ query: '?sort=etaAsc&limit=1' }); assert.equal(result.body.offers[0].id, 'fast'); assert.deepEqual(queries.find(query => query.kind === 'list').orderBy, [{ etaMinutes: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }]);
});
test('pagination uses identical count/page visibility filters and database skip/take', async () => {
  bids = [bid('one'), bid('two'), bid('hidden', 'WITHDRAWN')]; const result = await get({ query: '?page=2&limit=1' }); assert.deepEqual(result.body.pagination, { page: 2, limit: 1, total: 2, totalPages: 2 }); assert.equal(result.body.offers[0].id, 'one');
  assert.deepEqual(queries.find(query => query.kind === 'count').where, queries.find(query => query.kind === 'list').where); assert.equal(queries.find(query => query.kind === 'list').take, 1); assert.equal(queries.find(query => query.kind === 'list').skip, 1);
});
test('out-of-range page keeps real totals and skips rating aggregation', async () => { const result = await get({ query: '?page=2&limit=1' }); assert.deepEqual(result.body.offers, []); assert.deepEqual(result.body.pagination, { page: 2, limit: 1, total: 1, totalPages: 1 }); assert.equal(queries.filter(query => query.kind === 'ratings').length, 0); });
test('newest ordering uses creation date then descending ID for equal timestamps', async () => {
  bids = [bid('a'), bid('z')]; assert.deepEqual((await get()).body.offers.map(offer => offer.id), ['z', 'a']); bids[0].createdAt = new Date('2026-02-01'); assert.deepEqual((await get()).body.offers.map(offer => offer.id), ['a', 'z']);
});
test('price and ETA ties use newest date then descending ID', async () => {
  bids = [bid('a'), bid('z')]; for (const sort of ['priceAsc', 'etaAsc']) assert.deepEqual((await get({ query: `?sort=${sort}` })).body.offers.map(offer => offer.id), ['z', 'a']);
  bids[0].createdAt = new Date('2026-02-01'); for (const sort of ['priceAsc', 'etaAsc']) assert.deepEqual((await get({ query: `?sort=${sort}` })).body.offers.map(offer => offer.id), ['a', 'z']);
});
test('malformed request IDs are rejected with 400 before any offer queries', async () => { for (const id of ['invalid', '123', 'undefined']) assert.equal((await get({ id })).status, 400); assert.equal(queries.length, 0); });
test('unknown, repeated, array and unsupported query values are rejected', async () => {
  for (const query of ['customerId=other', 'unknown=yes', 'status=WITHDRAWN', 'status=all', 'status=', 'status=PENDING&status=ACCEPTED', 'status[]=PENDING', 'sort=price', 'sort=', 'sort=newest&sort=etaAsc', 'sort[]=newest', 'page=0', 'page=-1', 'page=1.5', 'page=1000001', 'page=01', 'page=1&page=2', 'page[]=1', 'limit=0', 'limit=101', 'limit=foo', 'limit=1&limit=2', 'limit[]=1', 'sort=constructor', 'sort=__proto__']) assert.equal((await get({ query: '?' + query })).status, 400, query);
});
test('pagination maximum boundaries are accepted without loading all rows', async () => { const result = await get({ query: '?page=1000000&limit=100' }); assert.equal(result.status, 200); assert.equal(queries.find(query => query.kind === 'list').take, 100); assert.equal(queries.find(query => query.kind === 'list').skip, 99999900); });
test('sensitive provider and financial fields never enter the public DTO', async () => {
  ratings = [{ providerId: 'provider-1', stars: 5, customerId: 'PRIVATE', writtenReview: 'PRIVATE' }]; const result = await get(); assert.equal(JSON.stringify(result.body).includes('PRIVATE'), false);
  assert.deepEqual(Object.keys(result.body.offers[0].provider).sort(), ['id', 'fullName', 'profilePhotoUrl', 'isVerified', 'completedJobsCount', 'rating', 'performance', 'verifiedSkills'].sort());
  assert.deepEqual(Object.keys(result.body.offers[0].provider.performance).sort(), ['status', 'label', 'score', 'rating', 'completedJobCount'].sort());
  const selection = queries.find(query => query.kind === 'list').select.provider.select;
  assert.deepEqual(selection.user.select, { fullName: true, profilePhotoUrl: true, providerModerationState: true });
  assert.equal(JSON.stringify(result.body).includes('providerModerationState'), false);
});
test('GETs cannot write or create jobs: transaction exposes read operations only and fixtures remain unchanged', async () => {
  const before = JSON.stringify({ requests, bids, ratings }); await get(); assert.equal(JSON.stringify({ requests, bids, ratings }), before);
  assert.deepEqual(Object.keys(tx), ['serviceCategory', 'repairRequest', 'bid', 'rating', 'job']);
  assert.deepEqual(Object.keys(tx.serviceCategory), ['findMany']); assert.ok(queries.every(query => ['request', 'count', 'list', 'ratings', 'jobs'].includes(query.kind)));
});
test('existing public categories route stays mounted and accessible', async () => { const response = await fetch(base + '/categories'); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { categories: [{ id: 'category', name: 'Carpenter', description: null, subcategories: [] }] }); });
