import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
const url = process.env.FIXLY_DISPUTE_MIGRATION_TEST_DATABASE_URL;
test('warranty dispute migration preserves all historical marketplace and warranty records', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_dispute_migration_test_[a-z0-9]+$/);
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try {
    await db.query('DROP TABLE "WarrantyDispute"; DROP TABLE "WarrantyDisputeEvidence"; DROP FUNCTION fixly_guard_warranty_dispute(); DROP FUNCTION fixly_guard_warranty_dispute_evidence();');
    const tables = ['User', 'ProviderProfile', 'RepairRequest', 'Bid', 'Job', 'Payment', 'CashPaymentAction', 'Rating', 'Dispute', 'Warranty', 'WarrantyClaim', 'WarrantyRevisitProposal', 'WarrantyRevisitAction', 'WarrantyRepairJourney', 'WarrantyRepairEvidence', 'WarrantyRepairAction', 'WarrantyPartsAgreement', 'RepairEvidence', 'BookingLiveLocation', 'WarrantyRepairLocation'];
    async function snapshot() {
      const rows = {};
      for (const table of tables) rows[table] = (await db.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) rows FROM "${table}" t`)).rows[0].rows;
      return rows;
    }
    const before = await snapshot();
    for (const table of ['Dispute', 'WarrantyClaim', 'WarrantyRepairJourney', 'WarrantyPartsAgreement', 'Payment', 'Rating']) assert.ok(before[table]?.length, `${table} must be populated`);
    await db.query(await readFile(new URL('../prisma/migrations/20261210040000_warranty_dispute_escalation/migration.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await snapshot(), before);
    assert.equal((await db.query('SELECT count(*) FROM "WarrantyDispute"')).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM "WarrantyDisputeEvidence"')).rows[0].count, '0');
    const indexes = (await db.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'WarrantyDispute'`)).rows.map(r => r.indexname);
    assert.ok(indexes.includes('WarrantyDispute_one_active'));
  } finally { await db.end(); }
});
