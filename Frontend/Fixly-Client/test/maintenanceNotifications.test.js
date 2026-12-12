import test from 'node:test';
import assert from 'node:assert/strict';
import { maintenanceLabels, maintenancePreferencePatch, maintenanceRequestPath } from '../src/utils/maintenanceNotifications.js';
import { categoryFromContext } from '../src/utils/repairRequest.js';
test('maintenance types distinguish optional promotions from direct reminders', () => {
  assert.equal(Object.keys(maintenanceLabels).length, 3);
  assert.doesNotMatch(maintenanceLabels.DIRECT, /promotion/i);
  assert.match(maintenanceLabels.RELATED, /Optional promotion/);
  assert.match(maintenanceLabels.SEASONAL, /Optional promotion/);
});
test('request navigation carries category and service safely without submission parameters', () => {
  const path = maintenanceRequestPath({ category: { id: 'cat&test' }, service: { id: 'service?test' } });
  const params = new URLSearchParams(path.split('?')[1]);
  assert.deepEqual([...params], [['categoryId', 'cat&test'], ['subcategoryId', 'service?test']]);
  assert.equal(new URLSearchParams(maintenanceRequestPath({ category: { id: 'cat' } }).split('?')[1]).has('subcategoryId'), false);
  assert.equal(categoryFromContext([{ id: 'cat', name: 'Plumbing' }], '?categoryId=unavailable'), '');
});
test('preferences are independent and email enabling always requires explicit consent', () => {
  for (const kind of Object.keys(maintenanceLabels)) {
    assert.deepEqual(maintenancePreferencePatch(kind, 'inApp', false), { [kind]: { inApp: false } });
    assert.throws(() => maintenancePreferencePatch(kind, 'email', true), /consent/);
    assert.deepEqual(maintenancePreferencePatch(kind, 'email', true, true), { [kind]: { email: true, emailConsent: true } });
    assert.deepEqual(maintenancePreferencePatch(kind, 'email', false), { [kind]: { email: false } });
  }
});
