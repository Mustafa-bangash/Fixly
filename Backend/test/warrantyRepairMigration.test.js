import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
const url = process.env.FIXLY_REPAIR_MIGRATION_TEST_DATABASE_URL;
test('repair tracking migration preserves historical marketplace and scheduling records', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_repair_migration_test_[a-z0-9]+$/);
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try {
    await db.query(`DROP TABLE "WarrantyPartsAgreement"; DROP TABLE "WarrantyRepairAction"; DROP TABLE "WarrantyRepairLocation"; DROP TABLE "WarrantyRepairEvidence"; DROP TABLE "WarrantyRepairJourney";
      DROP FUNCTION fixly_guard_warranty_repair(); DROP FUNCTION fixly_guard_warranty_parts(); DROP FUNCTION fixly_guard_warranty_evidence();`);
    const tables = ['User', 'ProviderProfile', 'RepairRequest', 'Bid', 'Job', 'Payment', 'CashPaymentAction', 'Rating', 'RepairEvidence', 'Warranty', 'WarrantyClaim', 'WarrantyRevisitProposal', 'WarrantyRevisitAction', 'BookingLiveLocation'];
    async function snapshot() {
      const result = {};
      for (const table of tables) result[table] = (await db.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) AS rows FROM "${table}" t`)).rows[0].rows;
      return result;
    }
    const before = await snapshot();
    assert.ok(before.WarrantyClaim?.length); assert.ok(before.WarrantyRevisitProposal?.length); assert.ok(before.Payment?.length); assert.ok(before.Rating?.length);
    await db.query(await readFile(new URL('../prisma/migrations/20261210030000_warranty_repair_tracking/migration.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await snapshot(), before);
    for (const table of ['WarrantyRepairJourney', 'WarrantyRepairLocation', 'WarrantyRepairEvidence', 'WarrantyRepairAction', 'WarrantyPartsAgreement']) assert.equal((await db.query(`SELECT count(*) FROM "${table}"`)).rows[0].count, '0');
  } finally { await db.end(); }
});
