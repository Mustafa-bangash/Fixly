import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
const url = process.env.FIXLY_REVISIT_MIGRATION_TEST_DATABASE_URL;
test('additive revisit migration preserves populated historical and financial records', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_revisit_migration_test_[a-z0-9]+$/);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    // Reconstruct Increment 2 only on an explicitly disposable database copy.
    await db.query(`DROP TABLE "WarrantyRevisitAction"; DROP TABLE "WarrantyRevisitProposal"; DROP FUNCTION fixly_guard_revisit_history();`);
    await db.query(`INSERT INTO "WarrantyClaim" (id, "warrantyId", "customerId", description, status)
      SELECT $1, w.id, j."customerId", 'Unmapped legacy approved claim', 'APPROVED' FROM "Warranty" w JOIN "Job" j ON j.id = w."jobId" LIMIT 1`, [randomUUID()]);
    const tables = ['User', 'ProviderProfile', 'RepairRequest', 'Bid', 'Job', 'Warranty', 'WarrantyClaim', 'Payment', 'CashPaymentAction', 'Rating', 'RepairEvidence'];
    async function snapshot() {
      const result = {};
      for (const table of tables) result[table] = (await db.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) AS rows FROM "${table}" t`)).rows[0].rows;
      return result;
    }
    const before = await snapshot();
    assert.ok(before.WarrantyClaim.length > 0);
    assert.ok(before.Payment.length > 0);
    const migration = await readFile(new URL('../prisma/migrations/20261210020000_warranty_revisit_scheduling/migration.sql', import.meta.url), 'utf8');
    await db.query(migration);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual((await db.query('SELECT (SELECT count(*) FROM "WarrantyRevisitProposal") AS proposals, (SELECT count(*) FROM "WarrantyRevisitAction") AS actions')).rows[0], { proposals: '0', actions: '0' });
    const indexes = (await db.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'WarrantyRevisitProposal'`)).rows.map(r => r.indexname);
    assert.ok(indexes.includes('WarrantyRevisitProposal_one_pending'));
    assert.ok(indexes.includes('WarrantyRevisitProposal_one_confirmed'));
  } finally { await db.end(); }
});
