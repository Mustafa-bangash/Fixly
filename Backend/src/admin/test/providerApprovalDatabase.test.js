import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import pg from "pg";
import { createAuthService } from "../auth/service.js";
import { createAuthCrypto, digest, opaqueToken } from "../auth/crypto.js";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_APPROVAL_TEST_DATABASE_URL;
const origin = "https://admin.example.test";
const permissions = [
  "admin:access", "providers:read", "providers:skills:review", "providers:skills:reopen",
  "providers:approval:read", "providers:approval:approve", "providers:approval:audit:read",
  "providers:skill-assessments:read", "providers:skill-assessments:schedule", "providers:skill-assessments:review",
  "providers:interviews:schedule",
  "providers:interviews:review",
];

test("skill review and final approval on restricted PostgreSQL with concurrent writers", {
  skip: !databaseUrl && "Requires a migrated disposable fixly_approval_test PostgreSQL database",
}, async (t) => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_approval_test(?:_[a-z0-9]+)?$/);
  const profileUrl = new URL(databaseUrl);
  profileUrl.searchParams.set("application_name", "fixly_approval_test_profile");
  process.env.DATABASE_URL = profileUrl.href;
  process.env.JWT_SECRET = "fixture-skill-approval-secret";
  const { createApp } = await import("../../createApp.js");
  const { prisma } = await import("../../config/prisma.js");
  const { eligibleCategoryIds, bidProviderBlockReason } = await import("../../services/providerRequestEligibility.js");
  const owner = new pg.Pool({ connectionString: databaseUrl });
  const runtime = new pg.Pool({
    connectionString: databaseUrl,
    options: "-c role=fixly_admin_auth_runtime",
    application_name: "fixly_approval_test_runtime",
  });
  t.after(async () => { await runtime.end(); await owner.end(); await prisma.$disconnect(); });
  await owner.query(`DO $$ BEGIN
    IF to_regrole('fixly_admin_auth_runtime') IS NULL THEN CREATE ROLE fixly_admin_auth_runtime LOGIN; END IF;
    IF to_regrole('fixly_approval_outsider') IS NULL THEN CREATE ROLE fixly_approval_outsider NOLOGIN; END IF;
  END $$`);
  const load = (file) => readFile(new URL(`../../../prisma/${file}`, import.meta.url), "utf8");
  for (const file of ["admin-auth-grants.sql", "admin-provider-read-grants.sql", "admin-provider-interview-grants.sql"]) {
    await owner.query(await load(file));
  }
  const grants = await load("admin-provider-approval-grants.sql");
  const guard = await owner.connect();
  try {
    await guard.query('GRANT SELECT ("status") ON "ProviderSkillAssessment" TO fixly_admin_auth_runtime');
    await assert.rejects(guard.query(grants), /direct provider approval data access/);
    await guard.query("ROLLBACK");
    await guard.query('REVOKE SELECT ("status") ON "ProviderSkillAssessment" FROM fixly_admin_auth_runtime');
    await t.test("approval deployment rejects effective AdminStaff write privileges", async () => {
      const runtimeRole = "fixly_admin_auth_runtime";
      for (const change of [
        `GRANT UPDATE ON "AdminStaff" TO ${runtimeRole}`,
        `GRANT INSERT ("userId") ON "AdminStaff" TO ${runtimeRole}`,
        `GRANT UPDATE (enabled) ON "AdminStaff" TO ${runtimeRole}`,
        `GRANT UPDATE (email, "passwordHash") ON "AdminStaff" TO ${runtimeRole}`,
        ...["DELETE", "TRUNCATE", "TRIGGER"].map(privilege => `GRANT ${privilege} ON "AdminStaff" TO ${runtimeRole}`),
        'GRANT UPDATE (permissions) ON "AdminStaff" TO PUBLIC',
        `GRANT UPDATE (permissions) ON "AdminStaff" TO fixly_approval_outsider;
         GRANT fixly_approval_outsider TO ${runtimeRole}`,
      ]) {
        await guard.query(`BEGIN; ${change};`);
        try {
          await assert.rejects(guard.query(grants), /no AdminStaff write privileges/);
          assert.equal((await guard.query("COMMIT")).command, "ROLLBACK");
        } finally {
          await guard.query("ROLLBACK");
        }
        const { rows } = await guard.query(`
          SELECT has_function_privilege($1, signature, 'EXECUTE') AS allowed
          FROM unnest(ARRAY[
            'public.fixly_admin_provider_approval(text,text,text,text,jsonb)',
            'public.fixly_admin_provider_skill_assessment(text,text,text,text,jsonb)'
          ]) AS signatures(signature)`, [runtimeRole]);
        assert.deepEqual(rows.map(row => row.allowed), [false, false]);
      }
    });
    for (const name of ["provider_approval", "provider_skill_assessment"]) {
      const signature = `public.fixly_admin_${name}(text,text,text,text,jsonb)`;
      for (const [change, error] of [
        [`GRANT EXECUTE ON FUNCTION ${signature} TO PUBLIC`, /Unexpected approval function grants/],
        [`GRANT EXECUTE ON FUNCTION ${signature} TO fixly_approval_outsider`, /Unexpected approval function grants/],
        [`GRANT EXECUTE ON FUNCTION ${signature} TO fixly_admin_auth_runtime WITH GRANT OPTION`, /Unexpected approval function grants/],
        [`ALTER FUNCTION ${signature} OWNER TO fixly_approval_outsider`, /ownership or security configuration/],
        [`ALTER FUNCTION ${signature} SET search_path = public`, /ownership or security configuration/],
      ]) {
        await guard.query(`BEGIN; ${change};`);
        await assert.rejects(guard.query(grants), error);
        await guard.query("ROLLBACK");
      }
    }
    await guard.query("SET ROLE fixly_approval_outsider");
    for (const name of ["provider_approval", "provider_skill_assessment"]) {
      await assert.rejects(guard.query(`SELECT public.fixly_admin_${name}(NULL,NULL,NULL,NULL,NULL)`), { code: "42501" });
    }
    await guard.query("RESET ROLE");
  } finally {
    guard.release();
  }
  await owner.query(grants);
  await owner.query(grants);
  for (const name of ["provider_approval", "provider_skill_assessment"]) {
    assert.equal((await owner.query("SELECT has_function_privilege('fixly_approval_outsider', $1, 'EXECUTE') AS allowed",
      [`public.fixly_admin_${name}(text,text,text,text,jsonb)`])).rows[0].allowed, false);
  }
  assert.equal((await runtime.query("SELECT current_user")).rows[0].current_user, "fixly_admin_auth_runtime");
  await runtime.query('SELECT "userId", email, enabled, permissions FROM public."AdminStaff"');
  await assert.rejects(runtime.query('UPDATE public."AdminStaff" SET enabled = true'), { code: "42501" });
  for (const table of ["ProviderSkill", "ProviderSkillAssessment", "ProviderApprovalAudit", "ProviderProfile"]) {
    await assert.rejects(runtime.query(`SELECT * FROM public."${table}"`), { code: "42501" });
    await assert.rejects(runtime.query(`DELETE FROM public."${table}"`), { code: "42501" });
    await assert.rejects(runtime.query(`INSERT INTO public."${table}" DEFAULT VALUES`), { code: "42501" });
  }
  await assert.rejects(runtime.query('UPDATE public."ProviderSkillAssessment" SET status = \'PASS\''), { code: "42501" });
  await assert.rejects(runtime.query("SELECT public.fixly_sync_skill_assessment()"), { code: "42501" });
  await assert.rejects(owner.query('TRUNCATE "ProviderApprovalAudit"'), { code: "42501" });

  async function user(role, verified = true) {
    const id = randomUUID();
    await owner.query(`INSERT INTO "User" (id, role, "fullName", email, phone, "passwordHash", "isVerified", "updatedAt")
      VALUES ($1, $2::"Role", $2::"Role"::text, $1 || '@example.test', $1, 'fixture', $3, now())`, [id, role, verified]);
    return id;
  }
  async function provider(professionallyVerified, emailVerified) {
    const id = await user("PROVIDER", emailVerified);
    await owner.query('INSERT INTO "ProviderProfile" ("userId", "isVerified") VALUES ($1,$2)', [id, professionallyVerified]);
    return id;
  }
  const sessions = new Map();
  const key = Buffer.alloc(32, 4);
  const { csrf: createCsrf } = createAuthCrypto(key);
  const auth = await createAuthService({ db: runtime, key });
  async function staff(granted, enabled = true) {
    const id = await user("ADMIN");
    await owner.query(`INSERT INTO "AdminStaff" ("userId", email, "passwordHash", enabled, permissions)
      VALUES ($1, $1 || '@example.test', 'fixture', $2, $3)`, [id, enabled, granted]);
    const token = opaqueToken();
    sessions.set(id, token);
    await owner.query(`INSERT INTO "AdminSession" ("digest", "staffId", "createdAt", "idleExpiresAt", "expiresAt")
      VALUES ($1, $2, now(), now() + interval '1 hour', now() + interval '2 hours')`, [digest(token), id]);
    return id;
  }
  const candidate = await provider(false, false);
  const peer = await provider(true);
  const other = await provider(false);
  const reviewer = await staff(permissions);
  const secondReviewer = await staff(permissions);
  const limited = await staff(["admin:access", "providers:skills:review"]);
  const disabled = await staff(permissions, false);
  const [original, rejected, additional, raceCategory] = ["Original", "Rejected", "Additional", "Race"].map(label => ({
    id: randomUUID(), name: `${label}-${randomUUID()}`,
  }));
  for (const { id, name } of [original, rejected, additional, raceCategory]) {
    await owner.query('INSERT INTO "ServiceCategory" (id,name) VALUES ($1,$2)', [id, name]);
  }
  async function addSkill(providerId, categoryId, status = "PENDING") {
    const id = randomUUID();
    await owner.query(`INSERT INTO "ProviderSkill" (id,"providerId","categoryId","verificationStatus")
      VALUES ($1,$2,$3,$4)`, [id, providerId, categoryId, status]);
    return id;
  }
  const originalId = await addSkill(candidate, original.id);
  const rejectedId = await addSkill(candidate, rejected.id);
  const peerSkill = await addSkill(peer, additional.id, "APPROVED");
  const pendingBeforeApproval = await addSkill(candidate, raceCategory.id);
  const foreignSkill = await addSkill(other, original.id);

  const server = createApp({ admin: { origin, db: runtime, auth } })
    .listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function admin(path, method = "GET", body, options = {}) {
    const { actor = reviewer, providerId = candidate, site = origin, contentType = "application/json" } = options;
    const token = sessions.get(actor) ?? "unknown";
    const { csrf = createCsrf(token) } = options;
    const response = await fetch(`${base}/admin/providers/${providerId}${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Origin: site, Cookie: `__Host-fixly_admin_session=${token}`,
        "X-CSRF-Token": csrf, "Content-Type": contentType },
    });
    return { status: response.status, body: await response.json() };
  }
  const skill = id => `/skills/${id}`;
  const review = (id, action, revision, reason, options) => admin(`${skill(id)}/${action}`, "PATCH",
    reason === undefined ? { revision } : { revision, reason }, options);
  const getEligibility = async () => (await admin("/approval/eligibility")).body;
  const writeFinal = () => admin("/approval", "POST");
  function expectError(response, status, code) {
    assert.equal(response.status, status, JSON.stringify(response.body));
    if (code) assert.equal(response.body.error.code, code);
  }
  async function marketplace(path, method = "GET", body, id = candidate, role = "PROVIDER") {
    const token = jwt.sign({ id, role, tokenVersion: 0 }, process.env.JWT_SECRET);
    const response = await fetch(base + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    });
    return { status: response.status, body: await response.json() };
  }
  async function asProvider(...args) {
    const response = await marketplace(...args);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  }
  const select = (...categories) => asProvider("/profile/me", "PATCH", { skills: categories.map(c => c.name) });
  const snapshot = async () => (await asProvider("/technician/me/verification-status")).verification;

  assert.deepEqual(await getEligibility(), {
    eligible: false, isVerified: false, emailVerified: false, documentsApproved: false, uploadsUnblocked: true,
    interviewPassed: false, allSelectedSkillsReviewed: false, hasApprovedSelectedSkill: false,
  });
  expectError(await writeFinal(), 409, "PROVIDER_APPROVAL_INELIGIBLE");
  expectError(await admin("/approval", "POST", { isVerified: true }), 400, "INVALID_INPUT");
  expectError(await admin("/approval", "POST", "extra data", { contentType: "text/plain" }), 400, "INVALID_INPUT");
  expectError(await review(originalId, "approve", 1), 409, "SKILL_APPROVAL_INELIGIBLE");
  expectError(await review(foreignSkill, "approve", 1), 404, "SKILL_NOT_FOUND");
  expectError(await review(originalId, "approve", 1, undefined, { actor: "missing" }), 401);
  expectError(await review(originalId, "approve", 1, undefined, { actor: disabled }), 401, "SESSION_REQUIRED");
  expectError(await review(originalId, "approve", 1, undefined, { site: "https://wrong.example" }), 403);
  expectError(await review(originalId, "approve", 1, undefined, { csrf: "wrong" }), 403);
  expectError(await review(originalId, "reopen", 1, "reason", { actor: limited }), 403);
  expectError(await review(rejectedId, "reject", 1, " "), 400);
  assert.equal((await review(rejectedId, "reject", 1, "Needs skill evidence")).body.skill.verificationStatus, "REJECTED");
  expectError(await review(rejectedId, "reject", 2, "Again"), 409, "SKILL_NOT_PENDING");
  expectError(await review(originalId, "reopen", 1, "Reason"), 409, "SKILL_NOT_REJECTED");

  await owner.query('UPDATE "User" SET "isVerified" = true WHERE id = $1', [candidate]);
  await select(original);
  assert.deepEqual((await snapshot()).skills.map(entry => entry.id), [originalId]);
  assert.deepEqual((await admin("")).body.provider.skills.map(entry => entry.id), [originalId]);
  expectError(await review(rejectedId, "reopen", 3, "Reason"), 404, "SKILL_NOT_FOUND");
  await select(original, rejected);
  const restored = (await snapshot()).skills.find(entry => entry.id === rejectedId);
  assert.equal(restored.verificationStatus, "REJECTED");
  assert.equal(restored.rejectionReason, "Needs skill evidence");
  assert.ok(restored.reviewedAt);
  assert.equal((await owner.query('SELECT "reviewedBy" FROM "ProviderSkill" WHERE id = $1', [rejectedId])).rows[0].reviewedBy, reviewer);
  expectError(await review(rejectedId, "approve", 4), 409, "SKILL_NOT_PENDING");

  for (const type of ["CNIC_FRONT", "CNIC_BACK", "POLICE_VERIFICATION_CERTIFICATE"]) {
    await owner.query(`INSERT INTO "ProviderDocument" (id,"providerId","documentType","publicId","resourceType",status,"updatedAt")
      VALUES ($1,$2,$3,'fixture','image','APPROVED',now())`, [randomUUID(), candidate, type]);
  }
  await owner.query(`INSERT INTO "ProviderInterview" (id,"providerId",status,"updatedAt")
      VALUES ($1,$1,'PASS',now())`, [candidate]);
  await owner.query(`INSERT INTO "ProviderVerificationState" ("providerId","documentUploadsBlocked","activeCorrectionCount","blockedAt","updatedAt")
      VALUES ($1,true,3,now(),now())`, [candidate]);
  assert.equal((await getEligibility()).uploadsUnblocked, false);
  expectError(await review(originalId, "approve", 1), 409, "SKILL_APPROVAL_INELIGIBLE");
  await owner.query('UPDATE "ProviderVerificationState" SET "documentUploadsBlocked" = false, "activeCorrectionCount" = 0, "blockedAt" = NULL WHERE "providerId" = $1', [candidate]);
  assert.equal((await review(originalId, "approve", 1)).body.skill.verificationStatus, "APPROVED");
  assert.equal((await getEligibility()).eligible, true);
  async function onlyMissing(key, change, restore) {
    await owner.query(change, [candidate]);
    assert.deepEqual(await getEligibility(), {
      eligible: false, isVerified: false, emailVerified: true, documentsApproved: true, uploadsUnblocked: true,
      interviewPassed: true, allSelectedSkillsReviewed: true, hasApprovedSelectedSkill: true, [key]: false,
    });
    expectError(await writeFinal(), 409, "PROVIDER_APPROVAL_INELIGIBLE");
    await owner.query(restore, [candidate]);
  }
  await onlyMissing("emailVerified", 'UPDATE "User" SET "isVerified" = false WHERE id = $1',
    'UPDATE "User" SET "isVerified" = true WHERE id = $1');
  await onlyMissing("documentsApproved",
    `UPDATE "ProviderDocument" SET status = 'PENDING' WHERE "providerId" = $1 AND "documentType" = 'CNIC_FRONT'`,
    `UPDATE "ProviderDocument" SET status = 'APPROVED' WHERE "providerId" = $1 AND "documentType" = 'CNIC_FRONT'`);
  await onlyMissing("uploadsUnblocked",
    'UPDATE "ProviderVerificationState" SET "documentUploadsBlocked" = true, "activeCorrectionCount" = 3, "blockedAt" = now() WHERE "providerId" = $1',
    'UPDATE "ProviderVerificationState" SET "documentUploadsBlocked" = false, "activeCorrectionCount" = 0, "blockedAt" = NULL WHERE "providerId" = $1');
  await onlyMissing("interviewPassed", `UPDATE "ProviderInterview" SET status = 'FAIL' WHERE "providerId" = $1`,
    `UPDATE "ProviderInterview" SET status = 'PASS' WHERE "providerId" = $1`);
  await select(rejected);
  assert.equal((await getEligibility()).hasApprovedSelectedSkill, false);
  assert.equal((await getEligibility()).allSelectedSkillsReviewed, true);
  expectError(await writeFinal(), 409, "PROVIDER_APPROVAL_INELIGIBLE");
  await select(original, rejected);

  async function waitForLocks(application, count = 1) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const { rows: [{ waiting }] } = await owner.query(`SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND application_name = $1 AND wait_event_type = 'Lock'`, [application]);
      if (waiting >= count) return;
      await delay(20);
    }
    assert.fail(`Expected ${count} blocked ${application} connection(s)`);
  }
  const adminApp = "fixly_approval_test_runtime";
  const profileApp = "fixly_approval_test_profile";
  async function withProfileGate(providerId, callback) {
    const writer = await owner.connect();
    const pending = [];
    try {
      await writer.query("BEGIN");
      await writer.query('SELECT 1 FROM "ProviderProfile" WHERE "userId" = $1 FOR NO KEY UPDATE', [providerId]);
      await callback(pending);
      await writer.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      await Promise.allSettled(pending);
    }
    return Promise.all(pending);
  }

  // The production profile PATCH obtains the lock ahead of final approval.
  const [, queued] = await withProfileGate(candidate, async pending => {
    pending.push(select(original, rejected, raceCategory));
    await waitForLocks(profileApp);
    pending.push(writeFinal());
    await waitForLocks(adminApp);
  });
  assert.equal((await getEligibility()).allSelectedSkillsReviewed, false);
  assert.equal((await getEligibility()).hasApprovedSelectedSkill, true);
  expectError(queued, 409, "PROVIDER_APPROVAL_INELIGIBLE");
  await select(original, rejected);
  await t.test("audit insertion failure rolls back final approval", async () => {
    const count = await prisma.providerApprovalAudit.count({ where: { providerId: candidate } });
    await owner.query(`ALTER TABLE "ProviderApprovalAudit" ADD CONSTRAINT test_fail_final
      CHECK (action <> 'PROVIDER_APPROVED') NOT VALID`);
    try {
      expectError(await writeFinal(), 500);
      const persisted = await prisma.providerProfile.findUniqueOrThrow({ where: { userId: candidate } });
      assert.equal(persisted.isVerified, false);
      assert.equal(persisted.professionallyApprovedBy, null);
      assert.equal(persisted.professionallyApprovedAt, null);
      assert.equal(await prisma.providerApprovalAudit.count({ where: { providerId: candidate } }), count);
    } finally {
      await owner.query('ALTER TABLE "ProviderApprovalAudit" DROP CONSTRAINT test_fail_final');
    }
  });
  const originalInterview = await prisma.providerInterview.findUniqueOrThrow({ where: { providerId: candidate } });
  const [finalFirst, finalSecond] = await withProfileGate(candidate, async pending => {
    pending.push(writeFinal());
    await waitForLocks(adminApp);
    pending.push(writeFinal());
    await waitForLocks(adminApp, 2);
    pending.push(select(original, rejected, raceCategory));
    await waitForLocks(profileApp);
  });
  const finals = [finalFirst, finalSecond];
  assert.deepEqual(finals.map(response => response.status).sort(), [200, 409]);
  expectError(finals.find(response => response.status === 409), 409, "PROVIDER_ALREADY_APPROVED");
  const approved = finals.find(response => response.status === 200).body;
  assert.equal(approved.approvedBy, reviewer);
  assert.equal((await snapshot()).professionalVerification.approvedAt, new Date(approved.approvedAt).toISOString());
  assert.equal((await owner.query('SELECT "isVerified" FROM "User" WHERE id = $1', [candidate])).rows[0].isVerified, true);

  const reactivated = (await snapshot()).skills.find(entry => entry.id === pendingBeforeApproval);
  assert.equal(reactivated.assessmentRequired, true);
  expectError(await review(reactivated.id, "approve", 5), 409, "SKILL_ASSESSMENT_REQUIRED");

  await select(rejected, additional);
  let verification = await snapshot();
  assert.equal(verification.professionalVerification.isVerified, true);
  assert.ok(!verification.skills.some(entry => entry.id === originalId));
  assert.ok(!(await eligibleCategoryIds(prisma, candidate)).includes(original.id));
  assert.equal(await bidProviderBlockReason(prisma, { providerId: candidate, categoryId: original.id }), "UNAVAILABLE");
  const extra = verification.skills.find(entry => entry.categoryId === additional.id);
  assert.equal(extra.verificationStatus, "PENDING");
  assert.equal(extra.assessmentRequired, true);
  await select(original, rejected, additional);
  assert.equal((await snapshot()).skills.find(entry => entry.id === originalId).verificationStatus, "APPROVED");
  expectError(await review(extra.id, "approve", 1), 409, "SKILL_ASSESSMENT_REQUIRED");

  const assessment = skill(extra.id) + "/assessment";
  const appointment = {
    scheduledAt: new Date(Date.now() + 3600000).toISOString(), meetingUrl: "https://meet.google.com/abc-defg-hij",
    adminInterviewerId: reviewer, providerInterviewerId: peer,
  };
  const schedule = (overrides = {}) => admin(assessment + "/schedule", "POST", { ...appointment, skillRevision: 1, ...overrides });
  const result = (status, revision, actor) => admin(assessment + "/result", "PATCH",
    { status, revision, notes: "Private interviewer notes" }, { actor });
  const startAssessment = () => owner.query(`UPDATE "ProviderSkillAssessment" SET "scheduledAt" = (now() AT TIME ZONE 'UTC') - interval '5 minutes'
    WHERE "skillId" = $1`, [extra.id]);
  expectError(await admin(skill(foreignSkill) + "/assessment"), 404, "SKILL_NOT_FOUND");
  expectError(await admin(assessment, "GET", undefined, { actor: limited }), 403);
  for (const [name, target, operation] of [
    ["provider_approval", null, "final"], ["provider_skill_assessment", extra.id, "details"],
  ]) {
    const { rows } = await runtime.query(`SELECT public.fixly_admin_${name}($1, $2, $3, $4, '{}'::jsonb) AS result`,
      [candidate, target, limited, operation]);
    assert.equal(rows[0].result.error, "FORBIDDEN");
  }
  assert.deepEqual((await admin(assessment)).body, { eligible: true, skillRevision: 1, assessment: null });
  await t.test("original and additional interviews share appointment validation", async () => {
    for (const invalid of [
      { meetingUrl: "https://other.example/meeting" },
      { scheduledAt: "2099-02-30T12:00:00Z" },
      { adminInterviewerId: "bad" },
      { providerInterviewerId: "bad" },
    ]) {
      expectError(await schedule(invalid), 400, "INVALID_INPUT");
      expectError(await admin("/interview/schedule", "POST", { ...appointment, ...invalid }), 400, "INVALID_INPUT");
    }
    expectError(await schedule({ scheduledAt: "2020-01-01T00:00:00Z" }), 400, "INTERVIEW_DATE_NOT_FUTURE");
  });
  await t.test("direct PostgreSQL scheduling matches HTTP UTC timestamp validation", async () => {
    const originalCandidate = await provider(false, true);
    await addSkill(originalCandidate, additional.id);
    for (const type of ["CNIC_FRONT", "CNIC_BACK", "POLICE_VERIFICATION_CERTIFICATE"]) {
      await owner.query(`INSERT INTO "ProviderDocument" (id,"providerId","documentType","publicId","resourceType",status,"updatedAt")
        VALUES ($1,$2,$3,'fixture','image','APPROVED',now())`, [randomUUID(), originalCandidate, type]);
    }
    const sql = await runtime.connect();
    try {
      for (const [scheduledAt, expected] of [
        ["2096-02-29T23:59:59Z", null],
        ["2096-02-29T00:00:00.123Z", null],
        ["0000-02-29T00:00:00Z", "INTERVIEW_DATE_NOT_FUTURE"],
        ["2099-01-01T24:00:00Z", "INVALID_INPUT"],
        ["2099-01-01T23:59:60Z", "INVALID_INPUT"],
        ["2099-02-29T12:00:00Z", "INVALID_INPUT"],
        ["2099-02-30T12:00:00Z", "INVALID_INPUT"],
        ["2099-13-01T00:00:00Z", "INVALID_INPUT"],
        ["2099-01-01T12:60:00Z", "INVALID_INPUT"],
        ["2099-01-01T12:00:00+00:00", "INVALID_INPUT"],
        ["2099-01-01T12:00:00.1Z", "INVALID_INPUT"],
        ["2099-01-01T12:00:00z", "INVALID_INPUT"],
        ["2099-01-01T12:00:00Z\n", "INVALID_INPUT"],
      ]) {
        const body = { ...appointment, scheduledAt };
        if (expected === "INVALID_INPUT") {
          expectError(await schedule({ scheduledAt }), 400, expected);
          expectError(await admin("/interview/schedule", "POST", body), 400, expected);
        }
        await sql.query("BEGIN");
        try {
          const originalCall = await sql.query(
            "SELECT public.fixly_admin_provider_interview($1,$2,'schedule',$3) AS result",
            [originalCandidate, reviewer, body]);
          const skillCall = await sql.query(
            "SELECT public.fixly_admin_provider_skill_assessment($1,$2,$3,'schedule',$4) AS result",
            [candidate, extra.id, reviewer, { ...body, skillRevision: 1 }]);
          for (const [call, key] of [[originalCall, "interview"], [skillCall, "assessment"]]) {
            const { result } = call.rows[0];
            assert.equal(result.error ?? null, expected, `${key}: ${JSON.stringify(scheduledAt)} ${JSON.stringify(result)}`);
            if (!expected) assert.equal(new Date(result[key].scheduledAt).toISOString(), new Date(scheduledAt).toISOString());
          }
        } finally {
          await sql.query("ROLLBACK");
        }
      }
    } finally {
      sql.release();
    }
  });
  await asProvider("/profile/me", "PATCH", { skills: [] }, peer);
  assert.deepEqual((await admin(assessment + "/eligible-interviewers")).body.providers, []);
  assert.deepEqual((await admin("/interview/eligible-interviewers")).body.providers, []);
  expectError(await schedule(), 409, "INTERVIEWER_INELIGIBLE");
  await asProvider("/profile/me", "PATCH", { skills: [additional.name] }, peer);
  assert.equal((await admin(assessment + "/eligible-interviewers")).body.providers[0].id, peer);
  assert.equal((await admin("/interview/eligible-interviewers")).body.providers[0].id, peer);
  assert.equal((await schedule()).body.assessment.revision, 1);
  expectError(await result("PASS", 1), 409, "INTERVIEW_NOT_STARTED");
  const rescheduled = await admin(assessment + "/reschedule", "PATCH", { ...appointment, revision: 1, reason: "Time conflict" });
  assert.equal(rescheduled.body.assessment.revision, 2);
  await startAssessment();
  expectError(await result("FAIL", 1), 409, "INTERVIEW_STALE_REVISION");
  expectError(await result("FAIL", 2, secondReviewer), 403, "FORBIDDEN");
  assert.equal((await result("FAIL", 2)).body.assessment.status, "FAIL");
  expectError(await schedule(), 400, "INVALID_INPUT");
  expectError(await schedule({ revision: 2 }), 409, "INTERVIEW_STALE_REVISION");
  assert.equal((await schedule({ revision: 3 })).body.assessment.attempt, 2);
  await startAssessment();
  assert.equal((await result("PASS", 4)).body.assessment.status, "PASS");
  verification = await snapshot();
  const passed = verification.skills.find(entry => entry.id === extra.id);
  assert.equal(passed.verificationStatus, "PENDING");
  assert.equal(passed.assessment.status, "PASS");
  assert.equal(Object.hasOwn(passed.assessment, "notes"), false);
  assert.equal(verification.interview.status, "PASS");

  assert.equal((await review(extra.id, "reject", 1, "Needs reassessment")).status, 200);
  expectError(await review(extra.id, "reopen", 2), 400);
  assert.equal((await review(extra.id, "reopen", 2, "New evidence")).body.skill.verificationStatus, "PENDING");
  expectError(await review(extra.id, "approve", 1), 409, "SKILL_STALE_REVISION");
  expectError(await review(extra.id, "approve", 3), 409, "SKILL_ASSESSMENT_REQUIRED");
  expectError(await schedule(), 409, "SKILL_STALE_REVISION");
  assert.equal((await schedule({ skillRevision: 3, revision: 6 })).body.assessment.attempt, 3);
  await startAssessment();
  expectError(await result("PASS", 5), 409, "INTERVIEW_STALE_REVISION");
  const [pass, racingApproval] = await Promise.all([result("PASS", 7), review(extra.id, "approve", 3)]);
  assert.equal(pass.body.assessment.status, "PASS");
  const skillApproval = racingApproval.status === 200 ? racingApproval : await review(extra.id, "approve", 3);
  if (racingApproval.status !== 200) expectError(racingApproval, 409, "SKILL_ASSESSMENT_REQUIRED");
  assert.equal(skillApproval.body.skill.verificationStatus, "APPROVED");
  assert.equal((await review(rejectedId, "reopen", 4, "Review original skill again")).body.skill.assessmentRequired, true);
  expectError(await review(rejectedId, "approve", 5), 409, "SKILL_ASSESSMENT_REQUIRED");

  assert.deepEqual(await prisma.providerInterview.findUniqueOrThrow({ where: { providerId: candidate } }), originalInterview);
  const { history, pagination } = (await admin("/approval/history?page=1")).body;
  assert.deepEqual(pagination, { page: 1, pageSize: 20, hasNext: false });
  assert.equal(history.filter(event => event.action === "PROVIDER_APPROVED").length, 1);
  assert.equal(history.filter(event => event.action === "ASSESSMENT_RESULT_RECORDED").length, 3);
  assert.ok(history.every(event => event.adminStaffId === reviewer && event.adminEmail && event.createdAt));
  assert.equal(history.find(event => event.action === "SKILL_REOPENED" && event.skillId === extra.id).previous.rejectionReason,
    "Needs reassessment");
  assert.ok(history.some(event => event.action === "ASSESSMENT_RESULT_RECORDED" && event.current.status === "PASS"));
  assert.ok(history.some(event => event.action === "ASSESSMENT_RESULT_RECORDED" &&
    event.previous.meetingUrl === appointment.meetingUrl && event.previous.status === "SCHEDULED" &&
    event.current.meetingUrl === appointment.meetingUrl && event.current.status === "PASS"));
  assert.deepEqual((await admin("/approval/history?page=2")).body.history, []);
  for (let revision = 5; revision < 15; revision += 2) {
    assert.equal((await review(rejectedId, "reject", revision, "Evidence incomplete")).status, 200);
    assert.equal((await review(rejectedId, "reopen", revision + 1, "More evidence supplied")).status, 200);
  }
  const firstPage = (await admin("/approval/history?page=1")).body;
  const secondPage = (await admin("/approval/history?page=2")).body;
  assert.equal(firstPage.pagination.hasNext, true);
  assert.equal(firstPage.history.length, 20);
  assert.equal(secondPage.pagination.hasNext, false);
  assert.equal(firstPage.history.length + secondPage.history.length, history.length + 10);
  assert.ok(secondPage.history.every(event => !firstPage.history.some(first => first.id === event.id)));
  expectError(await admin("/approval/history?page=1001"), 400);
  expectError(await admin("/approval/history", "GET", undefined, { actor: limited }), 403);
  await assert.rejects(owner.query('UPDATE "ProviderApprovalAudit" SET reason = NULL WHERE "providerId" = $1', [candidate]),
    { code: "42501" });
  assert.equal((await owner.query('SELECT "removedAt" FROM "ProviderSkill" WHERE id = $1', [peerSkill])).rows[0].removedAt, null);
  await t.test("result rechecks assignment eligibility after concurrent peer removal", async () => {
    await addSkill(peer, raceCategory.id, "APPROVED");
    await select(original, rejected, additional, raceCategory);
    const path = skill(reactivated.id) + "/assessment";
    const scheduleReactivated = (skillRevision, revision) => admin(path + "/schedule", "POST",
      { ...appointment, skillRevision, ...(revision !== undefined && { revision }) });
    const finish = revision => admin(path + "/result", "PATCH", { revision, status: "PASS", notes: "Evidence reviewed" });
    const detail = async () => (await admin(path)).body;
    const first = await scheduleReactivated(7);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    await owner.query(`UPDATE "ProviderSkillAssessment" SET "scheduledAt" = now() - interval '5 minutes' WHERE "skillId" = $1`,
      [reactivated.id]);
    const [, blocked] = await withProfileGate(peer, async pending => {
      pending.push(asProvider("/profile/me", "PATCH", { skills: [additional.name] }, peer));
      await waitForLocks(profileApp);
      pending.push(finish(1));
      await waitForLocks(adminApp);
    });
    expectError(blocked, 409, "INTERVIEWER_INELIGIBLE");
    assert.equal((await detail()).assessment.revision, 1);
    await asProvider("/profile/me", "PATCH", { skills: [additional.name, raceCategory.name] }, peer);
    const staffWriter = await owner.connect();
    let revoked;
    try {
      await staffWriter.query("BEGIN");
      await staffWriter.query('UPDATE "AdminStaff" SET permissions = array_remove(permissions, $2) WHERE "userId" = $1',
        [reviewer, "providers:skill-assessments:review"]);
      revoked = finish(1);
      await waitForLocks(adminApp);
      await staffWriter.query("COMMIT");
    } finally {
      await staffWriter.query("ROLLBACK");
      staffWriter.release();
      if (revoked) await revoked;
    }
    expectError(await revoked, 403, "FORBIDDEN");
    expectError(await finish(1), 403, "FORBIDDEN");
    const reschedule = (actor, revision) => admin(path + "/reschedule", "PATCH",
      { ...appointment, adminInterviewerId: actor, revision, reason: "Replace ineligible interviewer" });
    expectError(await reschedule(reviewer, 1), 409, "INTERVIEWER_INELIGIBLE");
    const replacement = await reschedule(secondReviewer, 1);
    assert.equal(replacement.body.assessment.revision, 2);
    await owner.query('UPDATE "AdminStaff" SET permissions = $2 WHERE "userId" = $1', [reviewer, permissions]);

    const persisted = () => prisma.providerSkillAssessment.findUniqueOrThrow({ where: { skillId: reactivated.id } });
    const beforeReject = await persisted();
    const beforeSkill = await prisma.providerSkill.findUniqueOrThrow({ where: { id: reactivated.id } });
    const auditCount = await prisma.providerApprovalAudit.count({ where: { skillId: reactivated.id } });
    await owner.query(`ALTER TABLE "ProviderApprovalAudit" ADD CONSTRAINT test_fail_reject
      CHECK (action <> 'SKILL_REJECTED') NOT VALID`);
    try {
      expectError(await review(reactivated.id, "reject", 7, "Evidence incomplete"), 500);
      assert.deepEqual(await persisted(), beforeReject);
      assert.deepEqual(await prisma.providerSkill.findUniqueOrThrow({ where: { id: reactivated.id } }), beforeSkill);
      assert.equal(await prisma.providerApprovalAudit.count({ where: { skillId: reactivated.id } }), auditCount);
    } finally {
      await owner.query('ALTER TABLE "ProviderApprovalAudit" DROP CONSTRAINT test_fail_reject');
    }
    assert.equal((await review(reactivated.id, "reject", 7, "Evidence incomplete")).status, 200);
    assert.equal((await persisted()).meetingUrl, beforeReject.meetingUrl);
    assert.equal((await detail()).assessment.status, "CANCELLED");
    assert.equal((await detail()).assessment.meetingUrl, null);
    const providerView = (await snapshot()).skills.find(entry => entry.id === reactivated.id).assessment;
    assert.equal(providerView.status, "CANCELLED");
    assert.equal(providerView.meetingUrl, null);

    const [reopen, stale] = await withProfileGate(candidate, async pending => {
      pending.push(review(reactivated.id, "reopen", 8, "New evidence"));
      await waitForLocks(adminApp);
      pending.push(finish(2));
      await waitForLocks(adminApp, 2);
    });
    assert.equal(reopen.status, 200);
    expectError(stale, 409, "INTERVIEW_STALE_REVISION");
    expectError(await scheduleReactivated(9, 2), 409, "INTERVIEW_STALE_REVISION");
    assert.equal((await scheduleReactivated(9, 3)).body.assessment.status, "SCHEDULED");
    const [, removed] = await withProfileGate(candidate, async pending => {
      pending.push(select(original, rejected, additional));
      await waitForLocks(profileApp);
      pending.push(finish(4));
      await waitForLocks(adminApp);
    });
    expectError(removed, 404, "SKILL_NOT_FOUND");
    assert.equal((await detail()).eligible, false);
    assert.equal((await detail()).assessment.status, "CANCELLED");
    assert.equal((await detail()).assessment.meetingUrl, null);
    assert.ok(!(await snapshot()).skills.some(entry => entry.id === reactivated.id));
    assert.equal((await persisted()).revision, 5);
    assert.equal((await persisted()).meetingUrl, appointment.meetingUrl);
    await select(original, rejected, additional, raceCategory);
    assert.equal((await snapshot()).skills.find(entry => entry.id === reactivated.id).assessment.status, "CANCELLED");
    const scheduled = await scheduleReactivated(11, 5);
    assert.equal(scheduled.body.assessment.revision, 6);
    await owner.query(`UPDATE "ProviderSkillAssessment" SET "scheduledAt" = now() - interval '5 minutes' WHERE "skillId" = $1`,
      [reactivated.id]);
    assert.equal((await finish(6)).body.assessment.status, "PASS");
    await select(original, rejected, additional);
    await select(original, rejected, additional, raceCategory);
    assert.equal((await detail()).assessment.status, "PENDING");
    expectError(await review(reactivated.id, "approve", 13), 409, "SKILL_ASSESSMENT_REQUIRED");
  });

  for (const mode of ["true", "false"]) {
    await t.test(`removed skill blocks discovery and bids while existing bookings work (verification=${mode})`, async () => {
      process.env.PROVIDER_BID_VERIFICATION_REQUIRED = mode;
      const customer = await user("CUSTOMER");
      const request = () => prisma.repairRequest.create({ data: {
        customerId: customer, categoryId: original.id, description: "Fixture repair", status: "OPEN",
        biddingDeadline: new Date(Date.now() + 600_000), detailedAddress: "Fixture address",
      } });
      const [open, confirmed] = await Promise.all([request(), request()]);
      const submit = row => marketplace(`/provider/requests/${row.id}/bids`, "POST", { price: "100.00", note: "Fixture bid" });
      const accept = (row, bidId) => marketplace(`/repair-requests/${row.id}/offers/${bidId}/accept`,
        "POST", undefined, customer, "CUSTOMER");
      await select(original, rejected, additional, raceCategory);
      assert.equal((await marketplace(`/provider/requests/${open.id}`)).status, 200);
      const offered = await submit(open);
      assert.equal(offered.status, 201, JSON.stringify(offered.body));
      const confirmable = await submit(confirmed);
      assert.equal(confirmable.status, 201, JSON.stringify(confirmable.body));
      const booking = await accept(confirmed, confirmable.body.bid.id);
      assert.equal(booking.status, 201, JSON.stringify(booking.body));
      const job = await prisma.job.findUniqueOrThrow({ where: { requestId: confirmed.id } });

      await select(rejected, additional, raceCategory);
      const feed = await asProvider("/provider/requests");
      assert.ok(!feed.requests.some(entry => entry.id === open.id));
      assert.equal((await marketplace(`/provider/requests/${open.id}`)).status, 404);
      assert.equal((await submit(await request())).status, 403);
      assert.equal((await accept(open, offered.body.bid.id)).status, 409);
      assert.equal((await prisma.bid.findUniqueOrThrow({ where: { id: offered.body.bid.id } })).status, "PENDING");
      assert.equal((await asProvider("/provider/bookings")).bookings[0].id, job.id);
      assert.equal((await marketplace(`/provider/bookings/${job.id}`)).status, 200);
      assert.equal((await marketplace(`/customer/bookings/${job.id}`, "GET", undefined, customer, "CUSTOMER")).status, 200);
      assert.equal((await marketplace(`/provider/bookings/${job.id}/start`, "POST")).status, 200);
      assert.equal((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).status, "IN_PROGRESS");
    });

    for (const operation of ["submission", "acceptance"]) {
      for (const bidFirst of [false, true]) {
        await t.test(`${operation} versus deselection (verification=${mode}, first=${bidFirst ? operation : "deselection"})`, async () => {
          process.env.PROVIDER_BID_VERIFICATION_REQUIRED = mode;
          const customer = await user("CUSTOMER");
          const bidder = await provider(mode === "true");
          const skillId = await addSkill(bidder, original.id, mode === "true" ? "APPROVED" : "PENDING");
          const request = await prisma.repairRequest.create({ data: {
            customerId: customer, categoryId: original.id, description: "Concurrent repair", status: "OPEN",
            biddingDeadline: new Date(Date.now() + 600_000), detailedAddress: "Fixture address",
          } });
          const submit = () => marketplace(`/provider/requests/${request.id}/bids`, "POST",
            { price: "100.00", note: "Fixture bid" }, bidder);
          const deselect = () => marketplace("/profile/me", "PATCH", { skills: [] }, bidder);
          let bidId;
          if (operation === "acceptance") {
            const submitted = await submit();
            expectError(submitted, 201);
            bidId = submitted.body.bid.id;
          }
          const accept = () => marketplace(`/repair-requests/${request.id}/offers/${bidId}/accept`,
            "POST", undefined, customer, "CUSTOMER");
          const bidAction = operation === "submission" ? submit : accept;

          // Enqueue both real transactions on the same profile row in the specified order.
          const responses = await withProfileGate(bidder, async pending => {
            pending.push(bidFirst ? bidAction() : deselect());
            await waitForLocks(profileApp);
            pending.push(bidFirst ? deselect() : bidAction());
            await waitForLocks(profileApp, 2);
          });
          const [bidResponse, deselection] = bidFirst ? responses : responses.toReversed();
          expectError(deselection, 200);
          expectError(bidResponse, bidFirst ? 201 : operation === "submission" ? 403 : 409);
          assert.ok((await prisma.providerSkill.findUniqueOrThrow({ where: { id: skillId } })).removedAt);
          const bids = await prisma.bid.findMany({ where: { requestId: request.id }, select: { id: true, status: true } });
          const job = await prisma.job.findUnique({ where: { requestId: request.id } });
          const accepted = bidFirst && operation === "acceptance";
          assert.equal((await prisma.repairRequest.findUniqueOrThrow({ where: { id: request.id } })).status,
            accepted ? "CONFIRMED" : "OPEN");
          if (operation === "submission") {
            assert.deepEqual(bids, bidFirst ? [{ id: bidResponse.body.bid.id, status: "PENDING" }] : []);
          } else {
            assert.deepEqual(bids, [{ id: bidId, status: accepted ? "ACCEPTED" : "PENDING" }]);
          }
          if (accepted) {
            assert.equal(job.status, "CONFIRMED");
            assert.equal(job.acceptedBidId, bidId);
            assert.equal(job.providerId, bidder);
            const replay = await accept();
            expectError(replay, 200);
            assert.equal(replay.body.job.id, job.id);
            expectError(await marketplace(`/provider/bookings/${job.id}`, "GET", undefined, bidder), 200);
          } else {
            assert.equal(job, null);
          }
        });
      }
    }
  }
  assert.deepEqual(await prisma.providerInterview.findUniqueOrThrow({ where: { providerId: candidate } }), originalInterview);

});
