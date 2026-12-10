import assert from 'node:assert/strict';
import test from 'node:test';
import { warrantyPresentation } from '../src/utils/warranty.js';

test('warranty states and historical default', () => {
  assert.equal(warrantyPresentation().status, 'Not Offered');
  for (const [status, label] of Object.entries({ AWAITING_COMPLETION: 'Awaiting Completion', AWAITING_PAYMENT: 'Awaiting Payment', NOT_ELIGIBLE: 'Not Eligible' })) {
    assert.equal(warrantyPresentation({ status }).status, label);
  }
});
test('Karachi dates, remaining hours and exact expiry boundary', () => {
  const start = '2026-12-10T22:00:00.000Z', end = '2026-12-17T22:00:00.000Z';
  const warranty = { activatedAt: start, expiresAt: end };
  const active = warrantyPresentation(warranty, Date.parse(start));
  assert.match(active.activation, /11[- ]Dec[- ]2026/);
  assert.match(active.activation, /Asia\/Karachi/);
  assert.equal(active.remaining, '168 hours');
  assert.equal(warrantyPresentation(warranty, Date.parse(end) - 1).status, 'Active');
  assert.equal(warrantyPresentation(warranty, Date.parse(end)).status, 'Expired');
  assert.equal(warrantyPresentation(warranty, Date.parse(end) + 1).remaining, '0 hours');
});
