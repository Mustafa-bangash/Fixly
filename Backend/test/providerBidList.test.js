import assert from 'node:assert/strict';
import test from 'node:test';
import { prisma } from '../src/config/prisma.js';
import { getProviderBid, listProviderBids } from '../src/services/providerBidReadService.js';

test('provider tabs count owned statuses and filter before pagination without sharing another booking', async t => {
  const original = prisma.$transaction;
  t.after(() => { prisma.$transaction = original; });
  const owner = { providerId: 'provider' };
  const job = {
    id: 'booking', status: 'COMPLETED', customerId: 'private', ...owner,
    acceptedBid: { id: 'winner', requestId: 'request', status: 'ACCEPTED', ...owner },
  };
  const bid = {
    id: 'winner', requestId: 'request', price: 5000, status: 'ACCEPTED',
    request: { status: 'COMPLETED', customerId: 'private', job },
  };
  const queries = [];
  prisma.$transaction = async (run, options) => {
    assert.equal(options.isolationLevel, 'RepeatableRead');
    return run({ bid: {
      groupBy: async args => {
        assert.deepEqual(args, { by: ['status'], where: owner, _count: { _all: true } });
        return ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'].map(status => ({ status, _count: { _all: 1 } }));
      },
      findMany: async args => {
        queries.push(args);
        return args.where.status?.in.includes('WITHDRAWN') ? [{ ...bid, status: 'WITHDRAWN' }] : [bid];
      },
    } });
  };
  const read = query => listProviderBids({ userId: owner.providerId, query });
  const closed = await read({ tab: 'closed', page: '2', limit: '1' });
  assert.deepEqual(closed.counts, { all: 4, pending: 1, accepted: 1, closed: 2 });
  assert.deepEqual(closed.pagination, { total: 2, page: 2, limit: 1, totalPages: 2 });
  assert.deepEqual(queries[0].where, { ...owner, status: { in: ['REJECTED', 'WITHDRAWN'] } });
  assert.equal(queries[0].skip, 1);
  assert.equal(queries[0].take, 1);
  assert.equal(closed.bids[0].booking, undefined);
  const accepted = await read({ tab: 'accepted' });
  assert.deepEqual(accepted.bids[0].booking, { id: 'booking', status: 'COMPLETED' });
  assert.doesNotMatch(JSON.stringify(accepted), /customerId|providerId|private/);
  for (const change of [{ providerId: 'other' }, { customerId: 'other' }, { acceptedBid: { ...job.acceptedBid, id: 'other' } }]) {
    bid.request.job = { ...job, ...change };
    assert.equal((await read({ tab: 'accepted' })).bids[0].booking, undefined);
  }
  for (const tab of ['revised', 'constructor', ['accepted']]) await assert.rejects(read({ tab }), { status: 400 });
});

test('bid details gate revision separately from discovery and expose only an owned booking', async t => {
  const original = prisma.$transaction;
  t.after(() => { prisma.$transaction = original; });
  const userId = 'provider', bidId = '00000000-0000-4000-8000-000000000001';
  const request = { categoryId: 'painting', status: 'OPEN', customerId: 'private', biddingDeadline: new Date('2099-01-01') };
  const bid = { id: bidId, requestId: 'request', price: 5000, status: 'PENDING', request };
  let reason = null;
  let visible = { serviceArea: 'Islamabad', bids: [] };
  prisma.$transaction = async run => run({
    bid: { findFirst: async ({ where }) => {
      assert.deepEqual(where, { id: bidId, providerId: userId });
      return bid;
    } },
    providerSkill: { findMany: async () => [{ categoryId: request.categoryId }] },
    repairRequest: { findFirst: async () => visible },
    $queryRaw: async () => [{ reason }],
  });
  const read = async () => (await getProviderBid({ userId, bidId })).bid;
  assert.equal((await read()).canRevise, true);
  reason = 'PROFILE_VERIFICATION_PENDING';
  assert.equal((await read()).canViewRequest, true);
  assert.equal((await read()).canRevise, false);
  reason = null;
  visible.bids = [{ id: 'another' }];
  assert.equal((await read()).canRevise, false);
  visible.bids = [];
  request.biddingDeadline = null;
  assert.equal((await read()).canRevise, false);
  visible = null;
  bid.status = 'ACCEPTED';
  request.status = 'COMPLETED';
  request.job = { id: 'booking', customerId: 'private', status: 'COMPLETED', providerId: userId,
    acceptedBid: { id: bidId, status: 'ACCEPTED', providerId: userId, requestId: bid.requestId } };
  const completed = await read();
  assert.deepEqual(completed.booking, { id: 'booking', status: 'COMPLETED' });
  assert.equal(completed.canRevise, false);
  assert.doesNotMatch(JSON.stringify(completed), /customerId|providerId|private|serviceArea/);
  request.job.providerId = 'other';
  assert.equal((await read()).booking, undefined);
});
