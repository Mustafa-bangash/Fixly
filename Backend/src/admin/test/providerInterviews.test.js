import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import cookieParser from "cookie-parser";
import express from "express";
import pg from "pg";
import { MAX_PAGE, PAGE_SIZE } from "../customers/pagination.js";
import { createAdminApp } from "../app.js";

const prismaDir = new URL("../../../prisma/", import.meta.url);
const load = (file) => readFile(new URL(file, prismaDir), "utf8");
const origin = "https://admin.example.test";
const permissions = ["read", "schedule", "review", "audit:read"].map(name => "providers:interviews:" + name);
const migrations = [
  "20261007100831_init_users", "20261007111527_add_profiles", "20261007111917_add_profiles",
  "20261007113141_add_provider_skills", "20261110184636_add_provider_service_areas",
  "20261111092846_add_provider_verification", "20261114191802_add_provider_document_format",
  "20261120000200_admin_authentication", "20261121000000_remove_admin_mfa",
  "20261123000000_provider_document_review", "20261125000000_provider_interview_management",
  "20261126000000_harden_provider_interviews",
];

test("interview workflow, permissions, history, and restricted access", async (t) => {
  const databaseUrl = process.env.FIXLY_INTERVIEW_TEST_DATABASE_URL;
  const url = databaseUrl && new URL(databaseUrl);
  if (url) assert.match(url.pathname, /^\/fixly_interview_test(?:_[a-z0-9]+)?$/);
  const owner = url ? new pg.Pool({ connectionString: url.href }) : new PGlite();
  t.after(() => url ? owner.end() : owner.close());
  const exec = (sql) => url ? owner.query(sql) : owner.exec(sql);
  const embeddedLegacyId = randomUUID();
  if (!url) {
    for (const name of migrations.slice(0, -1)) await exec(await load(`migrations/${name}/migration.sql`));
    await owner.query(`INSERT INTO "User" (id, role, "fullName", email, phone, "passwordHash", "updatedAt")
      VALUES ($1, 'PROVIDER', 'Legacy candidate', $1 || '@example.test', $1, 'fixture', now())`, [embeddedLegacyId]);
    await owner.query('INSERT INTO "ProviderProfile" ("userId") VALUES ($1)', [embeddedLegacyId]);
    await owner.query(`INSERT INTO "ProviderInterview" (id,"providerId",status,"scheduledAt","updatedAt")
      VALUES ($1,$1,'SCHEDULED','2026-11-01 09:00:00',now())`, [embeddedLegacyId]);
    await owner.query(`INSERT INTO "ProviderInterviewAudit"
      (id,"providerId",action,"adminStaffId","adminEmail",current,"createdAt")
      SELECT 'legacy-audit', $1, 'SCHEDULED', 'former-staff', 'former@example.test', to_jsonb(i), '2026-11-01 08:00:00'
      FROM "ProviderInterview" i WHERE i.id = $1`, [embeddedLegacyId]);
    await exec(await load(`migrations/${migrations.at(-1)}/migration.sql`));
  }
  await exec(`DO $$ BEGIN
    IF to_regrole('fixly_admin_auth_runtime') IS NULL THEN CREATE ROLE fixly_admin_auth_runtime LOGIN; END IF;
    IF to_regrole('interview_outsider') IS NULL THEN CREATE ROLE interview_outsider NOLOGIN; END IF;
  END $$`);
  const grants = await load("admin-provider-interview-grants.sql");
  await exec('GRANT SELECT ("status") ON "ProviderInterview" TO fixly_admin_auth_runtime');
  const grantClient = url ? await owner.connect() : owner;
  try {
    await assert.rejects(url ? grantClient.query(grants) : grantClient.exec(grants), /direct interview data access/);
    await grantClient.query("ROLLBACK");
  } finally {
    if (url) grantClient.release();
  }
  await exec('REVOKE SELECT ("status") ON "ProviderInterview" FROM fixly_admin_auth_runtime');
  await exec(grants);
  await exec(grants);

  const user = async (role, verified = true) => {
    const id = randomUUID();
    await owner.query(`INSERT INTO "User" (id, role, "fullName", email, phone, "passwordHash", "isVerified", "updatedAt")
      VALUES ($1, $2, $3, $4, $1, 'fixture', $5, now())`, [id, role, role, id + "@example.test", verified]);
    return id;
  };
  const provider = async (verified) => {
    const id = await user("PROVIDER");
    await owner.query('INSERT INTO "ProviderProfile" ("userId", "isVerified") VALUES ($1,$2)', [id, verified]);
    return id;
  };
  const sessions = new Map();
  const admin = async (grants, enabled = true, verified = true) => {
    const id = await user("ADMIN", verified);
    await owner.query(`INSERT INTO "AdminStaff" ("userId", email, "passwordHash", enabled, permissions)
      VALUES ($1,$2,'fixture',$3,$4)`, [id, id + "@example.test", enabled, grants]);
    sessions.set(id, { role: "ADMIN", staffId: id, permissions: grants, csrfToken: "fixture-token" });
    return id;
  };
  const candidate = await provider(false);
  const peer = await provider(true);
  const unverified = await provider(false);
  const irrelevant = await provider(true);
  const pendingSkill = await provider(true);
  const full = ["admin:access", ...permissions];
  const reviewer = await admin(full);
  const other = await admin(full);
  const disabled = await admin(full, false);
  await admin(full, true, false);
  const audit = await admin(["admin:access", permissions[3]]);
  const noPanel = await admin(permissions);
  await exec(`INSERT INTO "ServiceCategory" (id, name) VALUES ('shared','Shared'), ('different','Different')`);
  for (const [id, category, status] of [
    [candidate, "shared", "PENDING"], [peer, "shared", "APPROVED"], [unverified, "shared", "APPROVED"],
    [irrelevant, "different", "APPROVED"], [pendingSkill, "shared", "PENDING"],
  ]) {
    await owner.query(`INSERT INTO "ProviderSkill" (id, "providerId", "categoryId", "verificationStatus")
      VALUES ($1,$1,$2,$3)`, [id, category, status]);
  }

  let runtime = owner;
  if (url) {
    const runtimeUrl = new URL(url);
    runtimeUrl.username = "fixly_admin_auth_runtime";
    runtimeUrl.password = "";
    runtime = new pg.Pool({ connectionString: runtimeUrl.href });
    t.after(() => runtime.end());
  }
  const outsider = url ? await owner.connect() : owner;
  try {
    await outsider.query("SET ROLE interview_outsider");
    await assert.rejects(outsider.query("SELECT public.fixly_admin_provider_interview(NULL,NULL,NULL,NULL)"), { code: "42501" });
    await assert.rejects(outsider.query("SELECT * FROM public.fixly_admin_interview_history"), { code: "42501" });
  } finally {
    await outsider.query("RESET ROLE");
    if (url) outsider.release();
  }
  if (!url) await exec("SET ROLE fixly_admin_auth_runtime");
  for (const table of ['"ProviderInterview"', '"ProviderInterviewAudit"', '"ProviderSkill"', 'fixly_admin_interview_history']) {
    await assert.rejects(runtime.query(`SELECT * FROM public.${table}`), { code: "42501" });
    await assert.rejects(runtime.query(`DELETE FROM public.${table}`), { code: "42501" });
  }

  const adminOptions = { origin, db: runtime, auth: { session: (token) => sessions.get(token) } };
  let app;
  let candidateAuth;
  if (url) {
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET = "fixture-interview-signing-secret";
    const { prisma } = await import("../../config/prisma.js");
    const { createApp } = await import("../../createApp.js");
    const { default: jwt } = await import("jsonwebtoken");
    t.after(() => prisma.$disconnect());
    app = createApp({ admin: adminOptions });
    candidateAuth = "Bearer " + jwt.sign({ id: candidate, role: "PROVIDER", tokenVersion: 0 }, process.env.JWT_SECRET);
  } else {
    app = express();
    app.use(cookieParser());
    app.use("/api/admin", createAdminApp(adminOptions));
  }
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  async function candidateSnapshot() {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/technician/me/verification-status`, {
      headers: { Authorization: candidateAuth },
    });
    assert.equal(response.status, 200);
    return (await response.json()).verification;
  }
  const base = `http://127.0.0.1:${server.address().port}/api/admin/providers`;
  async function request(path = "", { method = "GET", body, actor = reviewer, csrf = "fixture-token", site = origin,
    id = candidate } = {}) {
    const response = await fetch(`${base}/${id}/interview${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Origin: site, Cookie: `__Host-fixly_admin_session=${actor}`,
        "X-CSRF-Token": csrf, "Content-Type": "application/json" },
    });
    return { status: response.status, body: await response.json() };
  }
  const appointment = {
    scheduledAt: new Date(Date.now() + 3600_000).toISOString(), meetingUrl: "https://meet.google.com/abc-defg-hij",
    adminInterviewerId: reviewer, providerInterviewerId: peer,
  };
  const schedule = (body = appointment, options) => request("/schedule", { method: "POST", body, ...options });
  const result = (status, actor = other, revision = 2) => request("/result", {
    method: "PATCH", body: { status, notes: "Interview reviewed.", revision }, actor,
  });
  const reschedule = (body, options) => request("/reschedule", { method: "PATCH", body, ...options });
  async function asOwner(sql, values) {
    if (!url) await exec("RESET ROLE");
    try { return await owner.query(sql, values); }
    finally { if (!url) await exec("SET ROLE fixly_admin_auth_runtime"); }
  }

  assert.deepEqual((await request()).body, { eligible: false, interview: null });
  if (url) assert.equal((await candidateSnapshot()).interview, null);
  assert.equal((await request("", { id: randomUUID() })).status, 404);
  assert.equal((await request("", { actor: "unknown" })).status, 401);
  assert.equal((await request("", { actor: noPanel })).status, 403);
  assert.equal((await request("", { actor: audit })).status, 403);
  assert.equal((await request("", { actor: disabled })).status, 403); // DB recheck even with a stale session
  assert.equal((await request("/eligible-interviewers", { actor: audit })).status, 403);
  const lookup = (await request("/eligible-interviewers")).body;
  assert.deepEqual(lookup.admins.map(item => item.id).sort(), [reviewer, other].sort());
  assert.deepEqual(lookup.providers, [{ id: peer, fullName: "PROVIDER" }]);
  assert.equal((await schedule()).body.error.code, "INTERVIEW_INELIGIBLE");
  assert.equal((await schedule(appointment, { csrf: "bad" })).body.error.code, "CSRF_DENIED");
  assert.equal((await schedule(appointment, { site: "https://wrong.example.test" })).body.error.code, "ORIGIN_DENIED");
  for (const [index, type] of ["CNIC_FRONT", "CNIC_BACK", "POLICE_VERIFICATION_CERTIFICATE"].entries()) {
    await asOwner(`INSERT INTO "ProviderDocument" (id,"providerId","documentType","publicId","status","resourceType","updatedAt")
      VALUES ($1,$2,$3,$1,$4,'image',now())`, [randomUUID(), candidate, type, index === 2 ? "PENDING" : "APPROVED"]);
  }
  assert.equal((await schedule()).body.error.code, "INTERVIEW_INELIGIBLE");
  await asOwner('UPDATE "ProviderDocument" SET status = \'APPROVED\' WHERE "providerId" = $1', [candidate]);
  await asOwner(`INSERT INTO "ProviderVerificationState" ("providerId","activeCorrectionCount","documentUploadsBlocked","blockedAt","updatedAt")
    VALUES ($1,3,true,now(),now())`, [candidate]);
  assert.equal((await schedule()).body.error.code, "INTERVIEW_INELIGIBLE");
  await asOwner('DELETE FROM "ProviderVerificationState" WHERE "providerId" = $1', [candidate]);
  assert.equal((await request()).body.eligible, true);
  for (const body of [
    { ...appointment, meetingUrl: "https://meet.google.com.evil.test/abc-defg-hij" },
    { ...appointment, meetingUrl: "https://zoom.us@evil.test/j/123456789" },
    { ...appointment, scheduledAt: "2099-02-30T12:00:00Z" },
    { ...appointment, status: "PASS" },
    { ...appointment, adminInterviewerId: 123 },
  ]) assert.equal((await schedule(body)).status, 400);
  for (const id of [candidate, unverified, irrelevant, pendingSkill]) {
    assert.equal((await schedule({ ...appointment, providerInterviewerId: id })).body.error.code, "INTERVIEWER_INELIGIBLE");
  }
  assert.equal((await schedule({ ...appointment, adminInterviewerId: disabled })).body.error.code, "INTERVIEWER_INELIGIBLE");
  assert.equal((await schedule({ ...appointment, scheduledAt: "2020-01-01T00:00:00Z" })).body.error.code, "INTERVIEW_DATE_NOT_FUTURE");

  if (url) {
    await t.test("concurrent eligibility updates and reciprocal schedules", async () => {
      async function whileBlocked(blocker, waiter, blockingQuery, waitingQuery, check) {
        await blocker.query("BEGIN");
        await waiter.query("SET statement_timeout = '8s'");
        try {
          await blockingQuery();
          const pending = waitingQuery().then(value => ({ value }), error => ({ error }));
          try {
            let blocked = false;
            for (let i = 0; i < 100 && !blocked; i++) {
              const { rows: [row] } = await owner.query(
                "SELECT $1::integer = ANY(pg_blocking_pids($2)) AS blocked",
                [blocker.processID, waiter.processID],
              );
              blocked = row.blocked;
              if (!blocked) await delay(20);
            }
            assert.ok(blocked, "expected the competing transaction to wait on the eligibility row");
            await blocker.query("COMMIT");
            const { value, error } = await pending;
            if (error) throw error;
            check(value);
          } finally {
            await blocker.query("ROLLBACK");
            await pending;
          }
        } finally {
          await waiter.query("RESET statement_timeout");
        }
      }

      const callSchedule = (client, id, body) => client.query(
        "SELECT public.fixly_admin_provider_interview($1,$2,'schedule',$3) AS result",
        [id, reviewer, body],
      );
      const writer = await owner.connect();
      const scheduler = await runtime.connect();
      try {
        for (const [change, restore] of [
          ['UPDATE "ProviderProfile" SET "isVerified" = false WHERE "userId" = $1',
            'UPDATE "ProviderProfile" SET "isVerified" = true WHERE "userId" = $1'],
          [`UPDATE "ProviderSkill" SET "verificationStatus" = 'REJECTED' WHERE id = $1`,
            `UPDATE "ProviderSkill" SET "verificationStatus" = 'APPROVED' WHERE id = $1`],
        ]) {
          await whileBlocked(writer, scheduler, () => writer.query(change, [peer]),
            () => callSchedule(scheduler, candidate, appointment),
            ({ rows: [{ result }] }) => assert.equal(result.error, "INTERVIEWER_INELIGIBLE"));
          await writer.query(restore, [peer]);
        }

        const reciprocal = await Promise.all([provider(true), provider(true)]);
        for (const id of reciprocal) {
          await owner.query(`INSERT INTO "ProviderSkill" (id,"providerId","categoryId","verificationStatus")
            VALUES ($1,$1,'shared','APPROVED')`, [id]);
          await owner.query(`INSERT INTO "ProviderDocument" (id,"providerId","documentType","publicId","status","resourceType","updatedAt")
            SELECT gen_random_uuid()::text, $1, "documentType", "publicId" || $1, 'APPROVED', 'image', now()
            FROM "ProviderDocument" WHERE "providerId" = $2`, [id, candidate]);
        }

        const [forward, reverse] = await Promise.all([
          callSchedule(scheduler, reciprocal[0], { ...appointment, providerInterviewerId: reciprocal[1] }),
          callSchedule(writer, reciprocal[1], { ...appointment, providerInterviewerId: reciprocal[0] }),
        ]);
        assert.equal(forward.rows[0].result.interview.revision, 1);
        assert.equal(reverse.rows[0].result.interview.revision, 1);

        // An already successful schedule holds the peer skill and profile through commit.
        let revision = 1;
        for (const change of [
          'UPDATE "ProviderProfile" SET "isVerified" = false WHERE "userId" = $1',
          `UPDATE "ProviderSkill" SET "verificationStatus" = 'REJECTED' WHERE id = $1`,
        ]) {
          await whileBlocked(scheduler, writer, () => scheduler.query(
            "SELECT public.fixly_admin_provider_interview($1,$2,'reschedule',$3) AS result",
            [reciprocal[0], reviewer, { ...appointment, reason: "Test lock lifetime", revision }],
          ).then(({ rows: [{ result }] }) => {
            assert.equal(result.interview.revision, revision + 1);
          }), () => writer.query(change, [peer]), ({ rowCount }) => assert.equal(rowCount, 1));
          await writer.query('UPDATE "ProviderProfile" SET "isVerified" = true WHERE "userId" = $1', [peer]);
          await writer.query(`UPDATE "ProviderSkill" SET "verificationStatus" = 'APPROVED' WHERE id = $1`, [peer]);
          revision++;
        }
      } finally {
        await scheduler.query("ROLLBACK");
        scheduler.release();
        writer.release();
      }
    });
  }

  const scheduled = await Promise.all([schedule(), schedule()]);
  assert.deepEqual(scheduled.map(response => response.status).sort(), [200, 409]);
  if (url) {
    const snapshot = await candidateSnapshot();
    assert.deepEqual(snapshot.interview, {
      status: "SCHEDULED", scheduledAt: appointment.scheduledAt, meetingUrl: appointment.meetingUrl,
    });
    assert.equal(snapshot.documents.length, 3);
    assert.deepEqual(snapshot.verificationState, {
      activeCorrectionCount: 0, documentUploadsBlocked: false, correctionLimit: 3,
    });
  }
  assert.equal((await result("PASS", reviewer, 1)).body.error.code, "INTERVIEW_NOT_STARTED");
  assert.equal((await result("PASS", other, 1)).status, 403);
  assert.equal((await reschedule({ ...appointment, reason: "  " })).status, 400);
  const moved = { ...appointment, adminInterviewerId: other, meetingUrl: "https://zoom.us/j/123456789?pwd=abc",
    scheduledAt: new Date(Date.now() + 7200_000).toISOString(), reason: "Change of interviewer", revision: 1 };
  const movedInterview = (await reschedule(moved)).body.interview;
  assert.equal(movedInterview.adminInterviewerId, other);
  assert.equal(movedInterview.revision, 2);
  assert.equal((await reschedule(moved)).body.error.code, "INTERVIEW_STALE_REVISION");
  assert.equal((await result("PASS", other, 1)).body.error.code, "INTERVIEW_STALE_REVISION");
  for (const revision of [undefined, "2", 0, 2.5, 2147483648]) {
    assert.equal((await request("/result", { method: "PATCH", actor: other,
      body: { status: "PASS", notes: "Interview reviewed.", revision } })).status, 400);
  }
  await asOwner(`UPDATE "ProviderInterview" SET "scheduledAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE "providerId" = $1`, [candidate]);
  assert.equal((await result("PASS", reviewer)).status, 403);
  assert.equal((await result("PASS", audit)).status, 403);
  assert.equal((await result("INCONCLUSIVE")).status, 400);
  await asOwner('UPDATE "AdminStaff" SET permissions = array_remove(permissions, $2) WHERE "userId" = $1', [other, permissions[2]]);
  assert.equal((await result("FAIL")).status, 403);
  await asOwner('UPDATE "AdminStaff" SET permissions = $2 WHERE "userId" = $1', [other, full]);
  const finalized = await Promise.all([result("FAIL"), result("FAIL")]);
  assert.deepEqual(finalized.map(response => response.status).sort(), [200, 409]);
  assert.equal((await reschedule(moved)).status, 409);

  const retry = await schedule();
  assert.equal(retry.body.interview.attempt, 2);
  assert.equal(retry.body.interview.revision, 4);
  assert.equal((await reschedule({ ...moved, revision: 2 })).body.error.code, "INTERVIEW_STALE_REVISION");
  assert.equal(retry.body.interview.notes, null);
  assert.equal(retry.body.interview.reviewedAt, null);
  await asOwner(`UPDATE "ProviderInterview" SET "scheduledAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE "providerId" = $1`, [candidate]);
  assert.equal((await result("PASS", reviewer, 1)).body.error.code, "INTERVIEW_STALE_REVISION");
  assert.equal((await result("PASS", reviewer, 4)).body.interview.status, "PASS");
  if (url) assert.equal((await candidateSnapshot()).interview.status, "PASS");
  assert.equal((await schedule()).status, 409);
  const { history, pagination } = (await request("/history", { actor: audit })).body;
  assert.deepEqual(pagination, { page: 1, pageSize: 20, hasNext: false });
  assert.deepEqual(history.map(entry => entry.action), ["RESULT_RECORDED", "RETRIED", "RESULT_RECORDED", "RESCHEDULED", "SCHEDULED"]);
  assert.equal(history[1].previous.status, "FAIL");
  assert.equal(history[1].previous.notes, "Interview reviewed.");
  assert.equal(history[2].current.reviewedBy, other);
  assert.ok(history[2].current.reviewedAt);
  assert.equal(history[3].reason, moved.reason);
  assert.equal(history[3].previous.meetingUrl, appointment.meetingUrl);
  assert.equal(history[3].previous.adminInterviewerId, reviewer);
  assert.deepEqual((await request("/history?page=2")).body.history, []);
  assert.equal((await request("/history?page=0")).status, 400);
  await assert.rejects(asOwner('DELETE FROM "ProviderInterviewAudit"'), /append-only/);
  await assert.rejects(asOwner('TRUNCATE "ProviderInterviewAudit"'), /append-only/);
  await assert.rejects(asOwner('DELETE FROM "AdminStaff" WHERE "userId" = $1', [reviewer]),
    { constraint: "ProviderInterview_adminInterviewerId_fkey" });
  // Reassigning removed the live reference to the previous interviewer.
  await asOwner('DELETE FROM "AdminStaff" WHERE "userId" = $1', [other]);
  assert.equal((await request("/history", { actor: audit })).body.history[2].adminStaffId, other);
  const legacy = url ? await provider(false) : embeddedLegacyId;
  await asOwner(`INSERT INTO "ProviderSkill" (id,"providerId","categoryId") VALUES ($1,$1,'shared')`, [legacy]);
  await asOwner(`INSERT INTO "ProviderDocument" (id,"providerId","documentType","publicId","status","resourceType","updatedAt")
    SELECT gen_random_uuid()::text, $1, "documentType", "publicId" || $1, 'APPROVED', 'image', now()
    FROM "ProviderDocument" WHERE "providerId" = $2`, [legacy, candidate]);
  if (url) {
    await asOwner(`INSERT INTO "ProviderInterview" (id,"providerId",status,"scheduledAt","updatedAt")
      VALUES ($1,$1,'SCHEDULED','2026-11-01 09:00:00',now())`, [legacy]);
  } else {
    const oldHistory = (await request("/history", { id: legacy })).body.history[0];
    assert.equal(oldHistory.adminStaffId, "former-staff");
    assert.equal(Object.hasOwn(oldHistory.current, "revision"), false);
  }
  const legacyInterview = (await request("", { id: legacy })).body.interview;
  assert.equal(legacyInterview.scheduledAt, "2026-11-01T09:00:00+00:00");
  assert.equal(legacyInterview.revision, 1);
  assert.equal(legacyInterview.adminInterviewerId, null);
  assert.equal(legacyInterview.providerInterviewerId, null);
  const legacyMoved = await reschedule({ ...appointment, revision: legacyInterview.revision, reason: "Assign interviewers" }, { id: legacy });
  assert.equal(legacyMoved.status, 200);
  assert.equal(legacyMoved.body.interview.revision, 2);
  assert.equal((await request("/history", { id: legacy })).body.history[0].previous.adminInterviewerId, null);

  for (const column of ["providerInterviewerId", "adminInterviewerId"]) {
    await assert.rejects(asOwner(`UPDATE "ProviderInterview" SET "${column}" = $2 WHERE "providerId" = $1`,
      [candidate, randomUUID()]), { code: "23503", constraint: `ProviderInterview_${column}_fkey` });
  }
  await asOwner('DELETE FROM "ProviderSkill" WHERE "providerId" = $1', [peer]);
  await assert.rejects(asOwner('DELETE FROM "ProviderProfile" WHERE "userId" = $1', [peer]),
    { constraint: "ProviderInterview_providerInterviewerId_fkey" });
  await asOwner(`INSERT INTO "ProviderInterviewAudit"
    (id,"providerId",action,"adminStaffId","adminEmail",current,"createdAt")
    SELECT 'page-fixture-' || seq, $1, 'SCHEDULED', $2, 'fixture@example.test', '{}', now()
    FROM generate_series(1, $3::integer) seq`, [candidate, reviewer, MAX_PAGE * PAGE_SIZE + 1]);
  assert.equal((await request(`/history?page=${MAX_PAGE - 1}`)).body.pagination.hasNext, true);
  const lastPage = (await request(`/history?page=${MAX_PAGE}`)).body;
  assert.equal(lastPage.history.length, PAGE_SIZE);
  assert.equal(lastPage.pagination.hasNext, false);
  assert.equal((await request(`/history?page=${MAX_PAGE + 1}`)).status, 400);

  await assert.rejects(asOwner('UPDATE "ProviderInterviewAudit" SET reason = NULL'), /append-only/);
  assert.deepEqual((await asOwner(`SELECT p."isVerified", s."verificationStatus" FROM "ProviderProfile" p
      JOIN "ProviderSkill" s ON s."providerId" = p."userId" WHERE p."userId" = $1`, [candidate])).rows,
    [{ isVerified: false, verificationStatus: "PENDING" }]);
});
