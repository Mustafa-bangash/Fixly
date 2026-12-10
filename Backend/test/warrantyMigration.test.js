import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const url = process.env.FIXLY_WARRANTY_MIGRATION_TEST_DATABASE_URL;
test('warranty migration preserves populated historical rows and defaults to No Warranty', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_warranty_migration_test(?:_[a-z0-9]+)?$/);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    // Reconstruct the previous schema on a disposable copy without deleting data.
    await db.query(`DROP TRIGGER "Bid_guard_warranty" ON "Bid";
      DROP TRIGGER "Job_guard_warranty" ON "Job";
      DROP FUNCTION fixly_guard_warranty_terms();
      ALTER TABLE "Bid" DROP COLUMN "warrantyDays";
      ALTER TABLE "Job" DROP COLUMN "warrantyDays", DROP COLUMN "warrantyActivatedAt", DROP COLUMN "warrantyExpiresAt";`);
    // Confirm the unrelated evidence/review fixture failure also exists before
    // this migration: an accepted bid cannot commit without its booking.
    await db.query('BEGIN');
    const requestId = randomUUID();
    await db.query(`INSERT INTO "RepairRequest" (id, "customerId", "categoryId", description, status)
      SELECT $1, "customerId", "categoryId", 'Prior-schema fixture', 'COMPLETED' FROM "RepairRequest" LIMIT 1`, [requestId]);
    await assert.rejects(async () => {
      await db.query(`INSERT INTO "Bid" (id, "requestId", "providerId", price, status)
        SELECT $1, $2, "userId", 1000, 'ACCEPTED' FROM "ProviderProfile" LIMIT 1`, [randomUUID(), requestId]);
      await db.query('COMMIT');
    }, { code: '23514', message: 'Inconsistent booking commitment' });
    await db.query('ROLLBACK');
    const before = await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM "Bid" b) AS bids,
      (SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM "Job" j) AS jobs,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM "Payment" p) AS payments`);
    assert.ok(before.rows[0].bids.length > 0);
    assert.ok(before.rows[0].jobs.length > 0);
    await db.query(await readFile(new URL('../prisma/migrations/20261210000000_warranty_offering_activation/migration.sql', import.meta.url), 'utf8'));
    const after = await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(b) - 'warrantyDays' ORDER BY id) FROM "Bid" b) AS bids,
      (SELECT jsonb_agg(to_jsonb(j) - 'warrantyDays' - 'warrantyActivatedAt' - 'warrantyExpiresAt' ORDER BY id) FROM "Job" j) AS jobs,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM "Payment" p) AS payments`);
    assert.deepEqual(after.rows, before.rows);
    const { rows } = await db.query(`SELECT (SELECT count(*) FROM "Bid" WHERE "warrantyDays" <> 0) +
      (SELECT count(*) FROM "Job" WHERE "warrantyDays" <> 0 OR "warrantyActivatedAt" IS NOT NULL OR "warrantyExpiresAt" IS NOT NULL) AS unexpected`);
    assert.equal(rows[0].unexpected, '0');
    await assert.rejects(db.query('UPDATE "Bid" SET "warrantyDays" = 1 WHERE id = (SELECT id FROM "Bid" LIMIT 1)'));
  } finally { await db.end(); }
});
