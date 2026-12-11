import assert from 'node:assert/strict';
import test from 'node:test';
import { addDays, addMonths, businessDay, businessStart, campaignOccurrence, defaultMaintenancePreferences } from '../src/services/maintenancePolicy.js';

test('Karachi dates, month boundaries, leap years and maintenance calendar arithmetic', () => {
  assert.equal(businessDay(new Date('2027-01-31T18:59:59Z')), '2027-01-31');
  assert.equal(businessDay(new Date('2027-01-31T19:00:00Z')), '2027-02-01');
  assert.equal(businessStart('2027-02-01').toISOString(), '2027-01-31T19:00:00.000Z');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addDays('2027-12-15', 30), '2028-01-14');
});
test('seasonal occurrences wrap years and reject nonexistent leap-day occurrences', () => {
  const winter = { seasonStartMonth: 12, seasonStartDay: 1, seasonEndMonth: 2, seasonEndDay: 28 };
  assert.equal(campaignOccurrence(winter, '2027-12-01').key, '2027');
  assert.equal(campaignOccurrence(winter, '2028-01-31').key, '2027');
  assert.equal(campaignOccurrence(winter, '2028-03-01'), null);
  const leap = { seasonStartMonth: 2, seasonStartDay: 29, seasonEndMonth: 3, seasonEndDay: 1 };
  assert.equal(campaignOccurrence(leap, '2027-03-01'), null);
  assert.equal(campaignOccurrence(leap, '2028-02-29').key, '2028');
});
test('default preferences independently enable only direct in-app reminders', () => {
  const preferences = defaultMaintenancePreferences();
  assert.deepEqual(preferences, { DIRECT: { inApp: true, email: false, emailConsentAt: null },
    RELATED: { inApp: false, email: false, emailConsentAt: null }, SEASONAL: { inApp: false, email: false, emailConsentAt: null } });
  preferences.DIRECT.inApp = false;
  assert.equal(defaultMaintenancePreferences().DIRECT.inApp, true);
});
