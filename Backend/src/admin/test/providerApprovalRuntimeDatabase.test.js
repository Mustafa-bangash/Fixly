import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import pg from "pg";

const databaseUrl = process.env.FIXLY_APPROVAL_TEST_DATABASE_URL;
const providerRole = "fixly_provider_approval_test_runtime";

test("restricted provider runtime can select skills and synchronize assessments", {
  skip: !databaseUrl && "Requires a migrated disposable fixly_approval_test PostgreSQL database",
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_approval_test(?:_[a-z0-9]+)?$/);
  const owner = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => owner.end());
  // The provider and customer API share DATABASE_URL. Model only the existing
  // access needed by the profile and verification endpoints in this fixture.
  await owner.query(`
    DO $$ BEGIN
      IF to_regrole('${providerRole}') IS NULL THEN CREATE ROLE ${providerRole} NOLOGIN; END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO ${providerRole};
    GRANT SELECT (id, role, "fullName", email, phone, "isVerified", "profilePhotoUrl",
      "createdAt", "updatedAt", "tokenVersion", "customerRestricted", "customerSuspended", "providerModerationState")
      ON public."User" TO ${providerRole};
    GRANT EXECUTE ON FUNCTION public.fixly_lock_provider_marketplace(text,integer,boolean) TO ${providerRole};
    GRANT SELECT ON public."CustomerProfile", public."ServiceCategory",
      public."ProviderVerificationState", public."ProviderDocument", public."ProviderInterview" TO ${providerRole};
    GRANT SELECT ("userId", bio, "workingRadiusKm", "isVerified", "reliabilityScore",
      "completedJobsCount", "cancelledJobsCount", "baseLatitude", "baseLongitude",
      "serviceCity", "serviceAreas", "professionallyApprovedAt"),
      UPDATE (bio) ON public."ProviderProfile" TO ${providerRole};
    GRANT SELECT ON public."ProviderSkill" TO ${providerRole};
    GRANT INSERT (id, "providerId", "categoryId", "assessmentRequired"),
      UPDATE ("removedAt", "reviewRevision", "assessmentRequired") ON public."ProviderSkill" TO ${providerRole};
    GRANT SELECT (id, "skillId", status, "scheduledAt", "meetingUrl", attempt, "reviewedAt")
      ON public."ProviderSkillAssessment" TO ${providerRole};
  `);
  const url = new URL(databaseUrl);
  url.searchParams.set("options", `-c role=${providerRole}`);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = "fixture-skill-approval-runtime-secret";
  const { createApp } = await import("../../createApp.js");
  const { prisma } = await import("../../config/prisma.js");
  t.after(() => prisma.$disconnect());
  assert.equal((await prisma.$queryRaw`SELECT current_user::text AS role`)[0].role, providerRole);

  const providerId = randomUUID();
  const categoryId = randomUUID();
  const categoryName = `Restricted category ${categoryId}`;
  const appointment = "https://meet.google.com/abc-defg-hij";
  await owner.query(`INSERT INTO "User" (id, role, "fullName", email, phone, "passwordHash", "isVerified", "updatedAt")
    VALUES ($1, 'PROVIDER', 'Restricted provider', $1 || '@example.test', $1, 'fixture', true, now())`, [providerId]);
  await owner.query('INSERT INTO "ProviderProfile" ("userId", "isVerified") VALUES ($1, true)', [providerId]);
  await owner.query('INSERT INTO "ServiceCategory" (id, name) VALUES ($1, $2)', [categoryId, categoryName]);

  const server = createApp().listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const token = jwt.sign({ id: providerId, role: "PROVIDER", tokenVersion: 0 }, process.env.JWT_SECRET);
  async function call(path, body) {
    const response = await fetch(base + path, {
      method: body ? "PATCH" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  const select = skills => call("/profile/me", { skills });
  const snapshot = async () => (await call("/technician/me/verification-status")).verification;
  await select([categoryName]);
  const { skills: [initial] } = await snapshot();
  assert.equal(initial.verificationStatus, "PENDING");
  assert.equal(initial.assessmentRequired, true);
  await owner.query(`INSERT INTO "ProviderSkillAssessment"
    (id, "skillId", status, "scheduledAt", "meetingUrl", "updatedAt")
    VALUES ($1, $2, 'SCHEDULED', now(), $3, now())`, [randomUUID(), initial.id, appointment]);
  assert.equal((await snapshot()).skills[0].assessment.meetingUrl, appointment);
  await select([]);
  assert.deepEqual((await snapshot()).skills, []);
  const readAssessment = async () => (await owner.query(`SELECT status, revision, "meetingUrl"
    FROM "ProviderSkillAssessment" WHERE "skillId" = $1`, [initial.id])).rows[0];
  assert.deepEqual(await readAssessment(), { status: "CANCELLED", revision: 2, meetingUrl: appointment });
  await select([categoryName]);
  const { skills: [restored] } = await snapshot();
  assert.equal(restored.id, initial.id);
  assert.equal(restored.assessment.status, "CANCELLED");
  assert.equal(restored.assessment.meetingUrl, null);

  await owner.query(`UPDATE "ProviderSkillAssessment" SET status = 'PASS' WHERE "skillId" = $1`, [initial.id]);
  await select([]);
  await select([categoryName]);
  assert.deepEqual(await readAssessment(), { status: "PENDING", revision: 3, meetingUrl: appointment });
  assert.equal((await snapshot()).professionalVerification.isVerified, true);

  const runtime = new pg.Pool({ connectionString: url.href });
  t.after(() => runtime.end());
  for (const sql of [
    'SELECT * FROM public."ProviderApprovalAudit"',
    'INSERT INTO public."ProviderApprovalAudit" DEFAULT VALUES',
    'DELETE FROM public."ProviderSkill"',
    'UPDATE public."ProviderSkill" SET "verificationStatus" = \'APPROVED\'',
    'INSERT INTO public."ProviderSkill" ("verificationStatus") VALUES (\'APPROVED\')',
    'UPDATE public."ProviderProfile" SET "isVerified" = true',
    'UPDATE public."ProviderSkillAssessment" SET status = \'PASS\'',
    'UPDATE public."ProviderSkillAssessment" SET "meetingUrl" = NULL',
    'INSERT INTO public."ProviderSkillAssessment" DEFAULT VALUES',
    'SELECT notes FROM public."ProviderSkillAssessment"',
    'SELECT public.fixly_sync_skill_assessment()',
    'SELECT public.fixly_admin_provider_approval(NULL,NULL,NULL,NULL,NULL)',
    'SELECT public.fixly_admin_provider_skill_assessment(NULL,NULL,NULL,NULL,NULL)',
  ]) {
    await assert.rejects(runtime.query(sql), { code: "42501" });
  }
});
