import test from 'node:test';
import assert from 'node:assert/strict';
import { claimActions, claimDate } from '../src/utils/warrantyClaims.js';
test('claim dates use Karachi across UTC day boundaries', () => {
  assert.match(claimDate('2026-12-10T22:00:00Z'), /11[- ]Dec[- ]2026/);
  assert.match(claimDate('2026-12-10T22:00:00Z'), /Asia\/Karachi/);
  assert.equal(claimDate(null), '—');
});
test('late submitted claims retain provider response actions', () => {
  assert.deepEqual(claimActions('provider', { status: 'SUBMITTED', overdue: true }), ['accept', 'reject']);
  assert.deepEqual(claimActions('customer', { status: 'SUBMITTED' }), ['withdraw']);
});
test('rejection remains actionable until customer acknowledgement or withdrawal', () => {
  assert.deepEqual(claimActions('customer', { status: 'REJECTED' }), ['withdraw', 'acknowledge']);
  assert.deepEqual(claimActions('provider', { status: 'REJECTED' }), []);
  assert.deepEqual(claimActions('customer', { status: 'ACCEPTED' }), ['withdraw']);
});
test('terminal, repair-started, escalated and historical claims hide unsupported mutations', () => {
  for (const role of ['customer', 'provider']) {
    for (const status of ['CLOSED', 'WITHDRAWN', 'REPAIR_STARTED', 'ESCALATED']) assert.deepEqual(claimActions(role, { status }), []);
    assert.deepEqual(claimActions(role, { status: 'SUBMITTED', historical: true }), []);
  }
});
