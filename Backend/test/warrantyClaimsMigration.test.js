import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
const url = process.env.FIXLY_CLAIMS_MIGRATION_TEST_DATABASE_URL;
test('claims migration preserves populated legacy warranties, claims and booking financial records', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_claims_migration_test_[a-z0-9]+$/);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(`SET TIME ZONE 'UTC';
      ALTER TABLE "WarrantyClaim" DROP COLUMN "workflowStatus" CASCADE, DROP COLUMN "submissionKey" CASCADE,
      DROP COLUMN "payloadHash", DROP COLUMN "responseDueAt", DROP COLUMN "respondedAt", DROP COLUMN "rejectionReason",
      DROP COLUMN "closedAt", DROP COLUMN "withdrawnAt", DROP COLUMN "evidenceId" CASCADE;
      DROP INDEX "WarrantyClaim_warrantyId_createdAt_idx";
      ALTER TABLE "Warranty" ALTER COLUMN "issuedAt" TYPE TIMESTAMP(3) USING "issuedAt" AT TIME ZONE 'UTC', ALTER COLUMN "expiresAt" TYPE TIMESTAMP(3) USING "expiresAt" AT TIME ZONE 'UTC';
      ALTER TABLE "WarrantyClaim" ALTER COLUMN "createdAt" TYPE TIMESTAMP(3) USING "createdAt" AT TIME ZONE 'UTC', ALTER COLUMN "resolvedAt" TYPE TIMESTAMP(3) USING "resolvedAt" AT TIME ZONE 'UTC';`);
    await db.query(`INSERT INTO "WarrantyClaim" (id, "warrantyId", "customerId", description, status, "createdAt")
      SELECT $1, w.id, j."customerId", 'Historical rejected claim preserved', 'REJECTED', '2025-01-01 00:00:00' FROM "Warranty" w JOIN "Job" j ON j.id = w."jobId" LIMIT 1`, [randomUUID()]);
    const snapshot = async () => (await db.query(`SELECT
      (SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM "Job" j) jobs,
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM "Payment" p) payments,
      (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM "Bid" b) bids,
      (SELECT jsonb_agg((to_jsonb(w) - 'issuedAt' - 'expiresAt') || jsonb_build_object('issuedEpoch', extract(epoch FROM "issuedAt"), 'expiryEpoch', extract(epoch FROM "expiresAt")) ORDER BY id) FROM "Warranty" w) warranties,
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'warrantyId', "warrantyId", 'customerId', "customerId", 'description', description, 'status', status, 'resolvedBy', "resolvedBy", 'createdEpoch', extract(epoch FROM "createdAt"), 'resolvedEpoch', extract(epoch FROM "resolvedAt")) ORDER BY id) FROM "WarrantyClaim") claims`)).rows;
    const before = await snapshot();
    assert.ok(before[0].claims.length);
    await db.query(await readFile(new URL('../prisma/migrations/20261210010000_warranty_claims/migration.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await snapshot(), before);
    assert.equal((await db.query(`SELECT count(*) FROM "WarrantyClaim" WHERE "workflowStatus" IS NOT NULL`)).rows[0].count, '0');
  } finally { await db.end(); }
});
