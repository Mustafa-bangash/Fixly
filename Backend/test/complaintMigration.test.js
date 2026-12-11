import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
const url = process.env.FIXLY_COMPLAINT_MIGRATION_TEST_DATABASE_URL;
test('additive complaint migration preserves every populated legacy table', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_complaint_migration_test_[a-z0-9]+$/);
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try {
    // Only the disposable clone is reset to the predecessor schema.
    await db.query('DROP TABLE "ComplaintEvent"; DROP TABLE "Complaint"; DROP TABLE "ComplaintEvidence"; DROP TYPE "ComplaintStatus"; DROP FUNCTION fixly_guard_complaint(); DROP FUNCTION fixly_guard_complaint_event(); DROP FUNCTION fixly_guard_complaint_evidence(); DROP FUNCTION fixly_validate_complaint_insert();');
    const tables = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`)).rows.map(r => r.tablename);
    async function snapshot() { const result = {}; for (const table of tables) result[table] = (await db.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) rows FROM "${table}" t`)).rows[0].rows; return result; }
    const before = await snapshot();
    for (const name of ['User', 'Job', 'Bid', 'Payment', 'Commission', 'Rating', 'Dispute', 'Warranty', 'WarrantyClaim', 'WarrantyDispute']) assert.ok(before[name]?.length, `${name} fixture must be populated`);
    await db.query(await readFile(new URL('../prisma/migrations/20261211010000_complaint_management_backend/migration.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await snapshot(), before);
    for (const table of ['Complaint', 'ComplaintEvidence', 'ComplaintEvent']) assert.equal((await db.query(`SELECT count(*) FROM "${table}"`)).rows[0].count, '0');
    const index = (await db.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'Complaint_one_active_interaction'`)).rows[0].indexdef;
    for (const state of ['SUBMITTED', 'UNDER_REVIEW', 'ESCALATED']) assert.ok(index.includes(state));
  } finally { await db.end(); }
});
