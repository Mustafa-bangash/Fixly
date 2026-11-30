import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import bcrypt from "bcrypt";
import pg from "pg";

const databaseUrl = process.env.FIXLY_MODERATION_TEST_DATABASE_URL;

test("production initializer isolates optional configuration, connections and privileges", {
  timeout: 45_000,
  skip: !databaseUrl && "Requires a migrated disposable fixly_moderation_test database",
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_moderation_test(?:_[a-z0-9]+)?$/);
  const marketUrl = process.env.FIXLY_MODERATION_MARKETPLACE_TEST_DATABASE_URL;
  assert.ok(marketUrl, "Requires a separate marketplace fixture login");
  assert.equal(new URL(marketUrl).pathname, new URL(databaseUrl).pathname);
  process.env.DATABASE_URL = marketUrl;
  process.env.JWT_SECRET = "provider-moderation-test-secret";
  process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";
  const { createApp } = await import("../../createApp.js");
  const { prisma: marketplacePrisma } = await import("../../config/prisma.js");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../../generated/prisma/client.ts");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  const owner = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  t.after(() => owner.end());
  t.after(() => prisma.$disconnect());
  t.after(() => marketplacePrisma.$disconnect());
  const scopedUrl = name => {
    const url = new URL(databaseUrl);
    url.username = name;
    return url.href;
  };
  const permissions = [
    "admin:access", "providers:moderation:read", "providers:restrict", "providers:suspend",
    "providers:deactivate", "providers:moderation:override",
  ];
  permissions.unshift("providers:interviews:read", "providers:interviews:schedule", "providers:interviews:review",
    "providers:skill-assessments:read", "providers:skill-assessments:schedule", "providers:skill-assessments:review");
  const user = role => prisma.user.create({ data: {
    role, isVerified: true, fullName: role, email: randomUUID() + "@example.test",
    phone: randomUUID(), passwordHash: "fixture",
    ...(role === "PROVIDER" && { providerProfile: { create: { isVerified: true } } }),
  } });
  const [staff, provider, category] = await Promise.all([
    user("ADMIN"), user("PROVIDER"),
    prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  const staffPassword = randomUUID();
  await prisma.adminStaff.create({ data: {
    userId: staff.id, email: staff.email, passwordHash: await bcrypt.hash(staffPassword, 10), enabled: true, permissions,
  } });
  const candidateProvider = await user("PROVIDER");
  const candidateSkill = await prisma.providerSkill.create({ data: {
    providerId: candidateProvider.id, categoryId: category.id, assessmentRequired: true,
  } });
  await prisma.providerDocument.createMany({ data: ["CNIC_FRONT", "CNIC_BACK", "POLICE_VERIFICATION_CERTIFICATE"].map(documentType => ({
    providerId: candidateProvider.id, documentType, publicId: randomUUID(), resourceType: "image", status: "APPROVED",
  })) });
  const appointment = {
    status: "SCHEDULED", scheduledAt: new Date(Date.now() - 60_000), meetingUrl: "https://meet.google.com/abc-defg-hij",
    adminInterviewerId: staff.id, providerInterviewerId: provider.id,
  };
  await prisma.providerInterview.create({ data: { ...appointment, providerId: candidateProvider.id } });
  await prisma.providerSkillAssessment.create({ data: { ...appointment, skillId: candidateSkill.id } });
  await owner.query(`
    GRANT EXECUTE ON FUNCTION public.fixly_admin_provider_interview(text,text,text,jsonb) TO fixly_admin_auth_runtime;
    GRANT EXECUTE ON FUNCTION public.fixly_admin_provider_skill_assessment(text,text,text,text,jsonb) TO fixly_admin_auth_runtime;
  `);

  const { initializeAdmin } = await import("../index.js");
  const featureLogin = "fixly_admin_feature_runtime";
  const noticeLogin = "fixly_provider_notice_runtime";
  const featureSetting = "ADMIN_MODERATION_DATABASE_URL";
  const noticeSetting = "ADMIN_MODERATION_NOTICE_DATABASE_URL";
  const options = {
    ADMIN_DATABASE_URL: scopedUrl("fixly_admin_auth_runtime"),
    [featureSetting]: scopedUrl(featureLogin),
    [noticeSetting]: scopedUrl(noticeLogin),
    ADMIN_FRONTEND_ORIGIN: "http://127.0.0.1:3001",
    ADMIN_AUTH_KEY: randomBytes(32).toString("base64url"),
    NODE_ENV: "development",
    CLIENT_URL: "http://127.0.0.1:5173",
  };
  const previous = Object.fromEntries(Object.keys(options).map(name => [name, process.env[name]]));
  const diagnostic = t.mock.method(console, "error", () => {});
  const signature = "public.fixly_admin_emergency_follow_ups(text,text,uuid,uuid,integer)";
  const noticeSignature = "public.fixly_finish_provider_notice(uuid,uuid,boolean)";
  let cookie;
  async function check(moderation, notices, activity = moderation) {
    const instance = await initializeAdmin();
    let mounted;
    try {
      assert.ok(instance?.auth);
      assert.equal(Boolean(instance.moderationDb), moderation);
      assert.equal(Boolean(instance.noticeDb), notices);
      const activityInstalled = (await owner.query(`SELECT to_regprocedure(
        'public.fixly_admin_read_provider_activity(text,text,uuid,text,date,date,uuid,integer,public."BidStatus",public."RequestStatus",public."JobStatus")'
      ) IS NOT NULL AS installed`)).rows[0].installed;
      assert.equal(Boolean(instance.activityDb), activityInstalled && activity);
      mounted = createApp({ admin: instance }).listen(0, "127.0.0.1");
      await once(mounted, "listening");
      const base = "http://127.0.0.1:" + mounted.address().port + "/api/admin";
      const request = (path, options) => fetch(base + path, { signal: AbortSignal.timeout(5_000), ...options });
      // A fresh initializer can read the same database-backed session with the same key.
      if (!cookie) {
        const response = await request("/auth/login", {
          method: "POST", headers: { Origin: instance.origin, "Content-Type": "application/json" },
          body: JSON.stringify({ email: staff.email, password: staffPassword }),
        });
        assert.equal(response.status, 200);
        cookie = response.headers.getSetCookie()[0].split(";")[0];
      }
      const headers = { Cookie: cookie };
      assert.equal((await request("/auth/session", { headers })).status, 200);
      const path = "/providers/" + candidateProvider.id;
      assert.equal((await request(path + "/interview", { headers })).status, 200);
      assert.equal((await request(path + "/skills/" + candidateSkill.id + "/assessment", { headers })).status, 200);
      assert.equal((await request(path + "/moderation", { headers })).status, moderation ? 200 : 404);
    } finally {
      if (mounted) await new Promise(resolve => mounted.close(resolve));
      const pools = [instance?.db, instance?.moderationDb, instance?.noticeDb, instance?.activityDb].filter(Boolean);
      await Promise.all([...new Set(pools)].map(pool => pool.close()));
    }
  }

  try {
    Object.assign(process.env, options);
    await check(true, true);
    for (const [setting, role] of [[featureSetting, featureLogin], [noticeSetting, noticeLogin]]) {
      const expected = [setting !== featureSetting, setting !== noticeSetting];
      delete process.env[setting];
      await check(...expected);
      process.env[setting] = "malformed-secret-fixture";
      await check(...expected);
      const remote = new URL(options[setting]);
      remote.port = "1";
      process.env[setting] = remote.href;
      await check(...expected);
      process.env[setting] = options[setting];

      // The optional URL must share the auth endpoint. Reject a real connection
      // for only its login so the auth database stays reachable.
      const { rows: [limits] } = await owner.query(
        "SELECT rolconnlimit, rolcanlogin FROM pg_roles WHERE rolname = $1", [role]);
      try {
        await owner.query(`ALTER ROLE ${role} CONNECTION LIMIT 0`);
        await check(...expected);
        await owner.query(`ALTER ROLE ${role} CONNECTION LIMIT ${limits.rolconnlimit} NOLOGIN`);
        await check(...expected);
      } finally {
        await owner.query(`ALTER ROLE ${role} CONNECTION LIMIT ${limits.rolconnlimit} ${limits.rolcanlogin ? "LOGIN" : "NOLOGIN"}`);
      }
    }

    for (const [routine, role] of [[signature, featureLogin], [noticeSignature, noticeLogin]]) {
      try {
        await owner.query(`REVOKE EXECUTE ON FUNCTION ${routine} FROM ${role}`);
        await check(role !== featureLogin, role !== noticeLogin, true);
      } finally {
        await owner.query(`GRANT EXECUTE ON FUNCTION ${routine} TO ${role}`);
      }
    }
    await check(true, true);
    assert.equal(diagnostic.mock.callCount(), 10);
    assert.doesNotMatch(JSON.stringify(diagnostic.mock.calls.map(call => call.arguments)), /malformed-secret-fixture|postgresql:\/\//);
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
