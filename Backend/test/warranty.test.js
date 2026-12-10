import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBid } from '../src/services/providerBidService.js';
import { warrantySnapshot } from '../src/services/warrantyService.js';

test('warranty durations are exact integers and historical offers default to zero', () => {
  const bid = { price: '100', note: 'Repair proposal' };
  assert.equal(validateBid(bid).warrantyDays, 0);
  for (const warrantyDays of [0, 7, 15, 30, 60, 90]) assert.equal(validateBid({ ...bid, warrantyDays }).warrantyDays, warrantyDays);
  for (const warrantyDays of [null, '7', -1, 1, 7.5, 365, true]) assert.throws(() => validateBid({ ...bid, warrantyDays }), { status: 400 });
});

test('warranty states and exact expiry boundary', () => {
  const now = new Date('2026-12-10T00:00:00Z');
  const job = { warrantyDays: 7, status: 'IN_PROGRESS' };
  assert.equal(warrantySnapshot({}, now).status, 'NOT_OFFERED');
  assert.equal(warrantySnapshot(job, now).status, 'AWAITING_COMPLETION');
  assert.equal(warrantySnapshot({ ...job, serviceOutcome: 'UNRESOLVED' }, now).status, 'NOT_ELIGIBLE');
  assert.equal(warrantySnapshot({ ...job, status: 'COMPLETED', completedAt: now }, now).status, 'AWAITING_PAYMENT');
  const active = { ...job, warrantyActivatedAt: now, warrantyExpiresAt: new Date(+now + 1) };
  assert.equal(warrantySnapshot(active, now).status, 'ACTIVE');
  assert.equal(warrantySnapshot(active, new Date(+now + 1)).status, 'EXPIRED');
  assert.equal(warrantySnapshot(active, new Date(+now + 2)).remainingMilliseconds, 0);
});
