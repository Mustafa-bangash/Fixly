import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
const url = process.env.FIXLY_NOTIFICATION_MIGRATION_TEST_DATABASE_URL;
test('case notification migration preserves populated legacy records and does not backfill alerts', { skip: !url }, async () => {
  assert.match(new URL(url).pathname, /^\/fixly_notification_migration_test_[a-z0-9]+$/);
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try {
    await db.query('DROP TRIGGER "ComplaintEvent_case_notice" ON "ComplaintEvent"; DROP TRIGGER "Dispute_case_notice" ON "Dispute"; DROP TRIGGER "WarrantyDispute_case_notice" ON "WarrantyDispute"; DROP TRIGGER "Notification_case_guard" ON "Notification"; DROP TABLE "CaseNotificationDelivery"; DROP FUNCTION fixly_case_notice_event(); DROP FUNCTION fixly_case_notice(text,text,text,text,text); DROP FUNCTION fixly_guard_case_notice(); DROP FUNCTION fixly_guard_case_notification_record();');
    const tables = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations' ORDER BY tablename`)).rows.map(r=>r.tablename);
    const snapshot = async () => {const data={};for(const table of tables)data[table]=(await db.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) rows FROM "${table}" t`)).rows[0].rows;return data;};
    const before = await snapshot();
    for(const table of ['User','Notification','Complaint','ComplaintEvent','Dispute','WarrantyDispute','Job','Payment','Rating'])assert.ok(before[table]?.length,`${table} fixture required`);
    await db.query(await readFile(new URL('../prisma/migrations/20261211020000_case_notifications/migration.sql',import.meta.url),'utf8'));
    assert.deepEqual(await snapshot(),before);
    assert.equal((await db.query('SELECT count(*) FROM "CaseNotificationDelivery"')).rows[0].count,'0');
  } finally {await db.end();}
});
