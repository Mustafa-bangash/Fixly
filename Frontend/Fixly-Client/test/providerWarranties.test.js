import test from 'node:test';
import assert from 'node:assert/strict';
import { attention, claimLabel, orderWarranties, warrantyFilters, warrantyStatus } from '../src/utils/providerWarranties.js';

const row = (status, claim) => ({ warranty: { status }, claims: claim ? [claim] : [] });

test('warranty filters only offer populated subsets, including records without claims', () => {
  const rows = ['AWAITING_COMPLETION', 'AWAITING_PAYMENT', 'NOT_ELIGIBLE', 'ACTIVE', 'EXPIRED'].map(status => row(status));
  assert.equal(warrantyFilters([]).size, 0);
  assert.equal(warrantyFilters([rows[0]]).size, 0);
  const filters = warrantyFilters(rows);
  assert.equal(filters.size, rows.length);
  for (const item of rows) assert.deepEqual(filters.get(warrantyStatus(item)).items, [item]);
  assert.equal(warrantyStatus({ legacy: true, legacyWarranty: { status: 'CLAIMED' } }), 'CLAIMED');
});

test('late responses on expired warranties stay first across the full provider list', () => {
  const submitted = row('ACTIVE', { status: 'SUBMITTED', responseDueAt: '2027-01-03T12:00:00Z' });
  const earlier = row('ACTIVE', { status: 'SUBMITTED', responseDueAt: '2027-01-02T12:00:00Z' });
  const late = row('EXPIRED', { status: 'SUBMITTED', overdue: true });
  const rows = orderWarranties([...Array.from({ length: 100 }, () => row('ACTIVE')), submitted, earlier, late]);
  assert.deepEqual(rows.slice(0, 3), [late, earlier, submitted]);
  assert.equal(warrantyFilters(rows).get('attention').items.length, 3);
  assert.equal(warrantyFilters(rows).get('unclaimed').items.length, 100);
});

test('claim summaries reflect recorded actions, including revisits and repair evidence', () => {
  for (const [claim, expected] of [
    [{ status: 'SUBMITTED' }, 'Response required'],
    [{ status: 'SUBMITTED', overdue: true }, 'Response overdue'],
    [{ status: 'ACCEPTED', revisitResponseDue: true }, 'Review revisit proposal'],
    [{ status: 'ACCEPTED', needsAppointment: true }, 'Propose a revisit'],
    [{ status: 'ACCEPTED', journeyStage: 'ON_THE_WAY' }, 'Report arrival'],
    [{ status: 'ACCEPTED', journeyStage: 'IDENTITY_CONFIRMED' }, 'Record repair evidence'],
    [{ status: 'REPAIR_STARTED', journeyStage: 'REPAIR_STARTED' }, 'Record repair outcome'],
  ]) assert.equal(attention(claim), expected);
  for (const status of ['REJECTED', 'CLOSED', 'WITHDRAWN', 'ESCALATED', 'ACCEPTED', 'REPAIR_STARTED']) {
    assert.equal(attention({ status }), '');
  }
  for (const status of ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED']) {
    assert.equal(attention({ status, historical: true }), '');
  }
  assert.equal(claimLabel({ status: 'ESCALATED', statusLabel: 'Under Dispute' }), 'Under Dispute');
  assert.equal(claimLabel({ status: 'REPAIR_STARTED' }), 'Repair started');
});
