import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import pg from "pg";
import { digest } from "../auth/crypto.js";

const databaseUrl = process.env.FIXLY_MODERATION_TEST_DATABASE_URL;

test("provider moderation with real PostgreSQL and restricted Admin runtime", {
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
  const { acceptCustomerBid } = await import("../../services/customerBidAcceptanceService.js");
  const { submitProviderBid } = await import("../../services/providerBidService.js");
  const { createOrGetConversation } = await import("../../services/conversationService.js");
  const { sendMessage } = await import("../../services/messageService.js");
  const { getLocationSnapshot, recordLocation, setLocationSharing } = await import("../../services/liveLocationService.js");
  const { technicianDocumentRepository } = await import("../../repositories/technicianDocumentRepository.js");
  const { startBooking, startJourney } = await import("../../services/bookingService.js");
  const { updateMyProfile } = await import("../../services/profileService.js");
  const { canUseMarketplaceSocket } = await import("../../middleware/socketAuth.js");
  const { deliverProviderModerationNotifications } = await import("../providers/notifications.js");
  const { createAuthDatabase } = await import("../config/db.js");
  const owner = new pg.Pool({ connectionString: databaseUrl });
  const activationTable = 'public."ProviderEmergencyActivation"';
  let activationWasEnabled;
  t.after(async () => {
    try {
      if (activationWasEnabled === true) {
        await owner.query(`INSERT INTO ${activationTable} VALUES (true) ON CONFLICT DO NOTHING`);
      } else if (activationWasEnabled === false) {
        await owner.query(`DELETE FROM ${activationTable}`);
      }
    } finally {
      await owner.end();
    }
  });
  activationWasEnabled = (await owner.query(`DELETE FROM ${activationTable} RETURNING enabled`)).rowCount > 0;
  // The notice routine skips locked rows, so other fixtures can stay queued.
  async function withClaimableDeliveries(deliveryIds, work) {
    const lock = await owner.connect();
    try {
      await lock.query("BEGIN");
      await lock.query(`
        SELECT "deliveryId" FROM public."ProviderModerationDelivery"
        WHERE "deliveredAt" IS NULL AND "suppressedAt" IS NULL
          AND "deliveryId" <> ALL ($1::uuid[])
        FOR UPDATE
      `, [deliveryIds]);
      return await work();
    } finally {
      try {
        await lock.query("ROLLBACK");
      } finally {
        lock.release();
      }
    }
  }
  t.after(() => prisma.$disconnect());
  t.after(() => marketplacePrisma.$disconnect());
  const scopedUrl = name => {
    const url = new URL(databaseUrl);
    url.username = name;
    return url.href;
  };
  const runtime = createAuthDatabase({ databaseUrl: scopedUrl("fixly_admin_feature_runtime") }, { requireSafeTelemetry: true });
  const authDb = createAuthDatabase({ databaseUrl: scopedUrl("fixly_admin_auth_runtime") }, { requireSafeTelemetry: true });
  const noticeDb = createAuthDatabase({ databaseUrl: scopedUrl("fixly_provider_notice_runtime") }, { requireSafeTelemetry: true });
  t.after(() => Promise.all([runtime.close(), authDb.close(), noticeDb.close()]));
  const market = new pg.Pool({ connectionString: marketUrl });
  t.after(() => market.end());
  const login = new URL(marketUrl).username;
  assert.match(login, /^[a-z_][a-z0-9_]*$/);
  await owner.query(`
    GRANT SELECT ON public."User", public."CustomerProfile", public."ServiceCategory", public."RepairRequest",
      public."ProviderProfile", public."ProviderSkill", public."ProviderDocument", public."ProviderVerificationState", public."Bid",
      public."Job", public."BookingLiveLocation", public."ProviderLocationPing", public."Message", public."Rating", public."OtpCode",
      public."Conversation", public."RequestMedia", public."Dispute"
      TO "${login}";
    GRANT UPDATE ("fullName","updatedAt","passwordHash","tokenVersion") ON public."User" TO "${login}";
    GRANT UPDATE ON public."ProviderProfile", public."ProviderSkill", public."RepairRequest",
      public."Job", public."Bid", public."Conversation" TO "${login}";
    GRANT INSERT, UPDATE, DELETE ON public."BookingLiveLocation", public."ProviderLocationPing", public."ProviderDocument", public."ProviderVerificationState" TO "${login}";
    GRANT INSERT, UPDATE ON public."OtpCode" TO "${login}";
    GRANT INSERT ON public."Job", public."Bid", public."Conversation", public."Message" TO "${login}";
  `);
  for (const [db, name] of [[runtime, "fixly_admin_feature_runtime"], [authDb, "fixly_admin_auth_runtime"],
    [noticeDb, "fixly_provider_notice_runtime"], [market, login]]) {
    assert.deepEqual((await db.query("SELECT session_user, current_user")).rows,
      [{ session_user: name, current_user: name }]);
  }
  await assert.rejects(runtime.query('SELECT digest FROM public."AdminSession"'), { code: "42501" });
  await assert.rejects(runtime.query("SELECT public.fixly_admin_session_insert($1,$2,now(),now(),now())",
    ["0".repeat(64), randomUUID()]), { code: "42501" });
  await assert.rejects(market.query('SELECT * FROM public."ProviderModerationEvent"'), { code: "42501" });
  await assert.rejects(noticeDb.query('DELETE FROM public."ProviderModerationDelivery"'), { code: "42501" });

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
  const [staff, customer, provider, category] = await Promise.all([
    user("ADMIN"), user("CUSTOMER"), user("PROVIDER"),
    prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  const staffPassword = randomUUID();
  await prisma.adminStaff.create({ data: {
    userId: staff.id, email: staff.email, passwordHash: await bcrypt.hash(staffPassword, 10), enabled: true, permissions,
  } });
  await prisma.providerSkill.create({ data: {
    providerId: provider.id, categoryId: category.id, verificationStatus: "APPROVED",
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

  const origin = "http://127.0.0.1:3001";
  const { createAuthService } = await import("../auth/service.js");
  const auth = await createAuthService({ db: authDb, key: randomBytes(32) });
  const server = createApp({ admin: { origin, db: authDb, moderationDb: runtime, auth } }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  const loginResponse = await fetch(base + "/api/admin/auth/login", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: staff.email, password: staffPassword }),
  });
  assert.equal(loginResponse.status, 200);
  const cookieHeader = loginResponse.headers.getSetCookie()[0].split(";")[0];
  const cookie = cookieHeader.split("=")[1];
  const session = await fetch(base + "/api/admin/auth/session", { headers: { Cookie: cookieHeader } });
  assert.equal(session.status, 200);
  const { csrfToken, staffId } = await session.json();
  assert.equal(staffId, staff.id);
  const assessmentPath = "/skills/" + candidateSkill.id + "/assessment";
  async function staffRequest(path, input, id = candidateProvider.id) {
    const response = await fetch(base + "/api/admin/providers/" + id + path, {
      method: input ? (path.endsWith("/schedule") ? "POST" : "PATCH") : "GET",
      headers: { Origin: origin, Cookie: "fixly_admin_session=" + cookie, "X-CSRF-Token": csrfToken,
        "Content-Type": "application/json" },
      body: input && JSON.stringify(input),
    });
    return { status: response.status, result: await response.json() };
  }
  const body = (expectedRevision, extra = {}) => ({
    expectedRevision, commandId: randomUUID(), reason: "Internal operational reason", ...extra,
  });
  async function api(operation, command, options = {}) {
    const url = "/api/admin/providers/" + (options.providerId ?? provider.id) + "/moderation";
    const response = await fetch(base + url + (operation ? "/" + operation : ""), {
      method: command ? "POST" : "GET",
      headers: {
        Origin: origin, Cookie: "fixly_admin_session=" + cookie, "X-CSRF-Token": csrfToken,
        "Content-Type": "application/json", ...options.headers,
      },
      body: command && JSON.stringify(command),
    });
    return { status: response.status, result: await response.json() };
  }
  const sql = "SELECT public.fixly_admin_provider_moderation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)";
  const dbCommand = (client, operation, command, providerId = provider.id) => client.query(sql, [
    digest(cookie), staff.id, providerId, operation, command.expectedRevision, command.commandId,
    command.reason, command.emergencyOverride ?? false, command.overrideReason ?? null, null,
  ]);

  const token = version => jwt.sign({ id: provider.id, role: "PROVIDER", tokenVersion: version },
    process.env.JWT_SECRET, { expiresIn: "5m" });
  const profile = (version, cookieAuth = false) => fetch(base + "/api/profile/me", {
    headers: cookieAuth ? { Cookie: "fixly_token=" + token(version) } : { Authorization: "Bearer " + token(version) },
  });
  const socket = { data: {
    user: { role: "PROVIDER", id: provider.id }, marketplaceSession: { tokenVersion: 0, expiresAt: Date.now() + 300000 },
  } };
  const request = () => prisma.repairRequest.create({ data: {
    customerId: customer.id, categoryId: category.id, status: "OPEN", description: "Fixture",
    biddingDeadline: new Date(Date.now() + 240000),
  } });
  const submit = row => submitProviderBid({ userId: provider.id, requestId: row.id,
    input: { price: "500", note: "I can inspect the fixture" } });
  const accept = (row, offer) => acceptCustomerBid({ userId: customer.id, requestId: row.id, bidId: offer.id });
  const row = await request();
  const thread = await prisma.conversation.create({ data: {
    requestId: row.id, providerId: provider.id, customerId: customer.id,
  } });

  assert.deepEqual(await api(""), { status: 200, result: { state: "ACTIVE", revision: 0 } });
  assert.equal((await api("", undefined, { providerId: customer.id })).status, 404);
  assert.equal((await api("restrict", body(0), { headers: { Cookie: "invalid" } })).status, 401);
  assert.equal((await api("restrict", body(0), { headers: { Origin: "https://wrong.test" } })).status, 403);
  assert.equal((await api("restrict", body(0), { headers: { "X-CSRF-Token": "wrong" } })).status, 403);
  assert.equal((await api("restrict", body(0, { extra: true }))).status, 400);
  assert.equal((await api("restrict", body(0, { reason: "abc\u0001" }))).status, 400);
  await assert.rejects(runtime.query('SELECT reason FROM "ProviderModerationEvent"'), { code: "42501" });

  for (const reason of ["Reason\u00adtext", "Reason\u{e0020}text", "Reason\u202eoverridden"]) {
    assert.equal((await api("restrict", body(0, { reason }))).status, 400);
    await assert.rejects(dbCommand(runtime, "restrict", body(0, { reason })), { code: "22023" });
  }
  await assert.rejects(dbCommand(runtime, "restrict", body(0, { reason: "\u00a0Edge whitespace\u3000" })), {
    code: "22023",
  });
  for (const db of [runtime, market, noticeDb]) {
    await assert.rejects(db.query('INSERT INTO public."ProviderModerationEvent" DEFAULT VALUES'), { code: "42501" });
    await assert.rejects(db.query('TRUNCATE public."ProviderModerationEvent"'), { code: "42501" });
  }
  const restriction = body(0, { reason: "\u00a0Internal operational reason\u3000" });
  const skillWriter = await owner.connect();
  let offer, committed;
  try {
    await skillWriter.query("BEGIN");
    await skillWriter.query('SELECT id FROM "ProviderSkill" WHERE "providerId" = $1 FOR NO KEY UPDATE', [provider.id]);
    const submitting = submit(row);
    await waitForLock(owner, '"ProviderSkill"');
    const restricting = api("restrict", restriction);
    await waitForLock(owner, "fixly_admin_provider_moderation");
    await skillWriter.query("COMMIT");
    [offer, committed] = await Promise.all([submitting, restricting]);
  } finally {
    await skillWriter.query("ROLLBACK");
    skillWriter.release();
  }
  assert.deepEqual(committed, { status: 200, result: { revision: 1, state: "RESTRICTED", eventId: restriction.commandId } });
  assert.deepEqual(await api("restrict", restriction), committed);
  const audited = await prisma.providerModerationEvent.findUniqueOrThrow({ where: { commandId: restriction.commandId } });
  assert.equal(audited.reason, "Internal operational reason");
  assert.equal(audited.actorId, staff.id);
  assert.equal((await api("restrict", restriction, { providerId: candidateProvider.id })).result.error.code, "COMMAND_CONFLICT");
  assert.equal((await api("restrict", { ...restriction, reason: "Different reason" })).result.error.code, "COMMAND_CONFLICT");
  assert.equal((await api("unrestrict", body(0))).result.error.code, "STALE_REVISION");
  assert.equal((await api("restrict", body(1))).result.error.code, "ILLEGAL_TRANSITION");
  assert.equal((await profile(0, true)).status, 200);
  assert.equal(await canUseMarketplaceSocket(socket), true);
  const edited = await fetch(base + "/api/profile/me", {
    method: "PATCH", headers: { Authorization: "Bearer " + token(0), "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "Provider edited after restriction" }),
  });
  assert.equal(edited.status, 200);
  const asset = { publicId: "fixture/identity", resourceType: "image", format: "jpg" };
  await technicianDocumentRepository.saveUpload(provider.id, "CNIC_FRONT", asset, 0);
  const offersResponse = await fetch(base + "/api/repair-requests/" + row.id + "/offers", {
    headers: { Authorization: "Bearer " + jwt.sign({ id: customer.id, role: "CUSTOMER", tokenVersion: 0 }, process.env.JWT_SECRET) },
  });
  assert.equal((await offersResponse.json()).offers[0].availability, "UNAVAILABLE");
  const verification = { status: "PASS", notes: "Completed appointment", revision: 1 };
  assert.equal((await staffRequest("/interview")).result.interview.reschedulingRequired, true);
  assert.equal((await staffRequest(assessmentPath)).result.assessment.reschedulingRequired, true);
  assert.equal((await staffRequest("/interview/eligible-interviewers")).result.providers.length, 0);
  assert.equal((await staffRequest("/interview/result", verification)).status, 409);
  assert.equal((await staffRequest(assessmentPath + "/result", verification)).status, 409);
  for (const setting of ["true", "false"]) {
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED = setting;
    await assert.rejects(submit(await request()), { status: 403 });
  }
  await assert.rejects(accept(row, offer), { status: 409 });
  await assert.rejects(sendMessage({ conversationId: thread.id, userId: provider.id, role: "PROVIDER", content: "Hello" }), { status: 403 });
  assert.equal((await prisma.bid.findUnique({ where: { id: offer.id } })).status, "PENDING");

  const emergencyFields = { emergencyOverride: true, overrideReason: "Emergency without bookings" };
  assert.equal((await api("suspend", body(1, emergencyFields))).result.error.code, "OVERRIDE_REQUIRES_BOOKINGS");
  assert.equal((await api("suspend", body(1, { overrideReason: emergencyFields.overrideReason }))).status, 400);
  assert.equal((await api("suspend", body(1, { ...emergencyFields, emergencyOverride: false }))).status, 400);
  assert.equal((await api("suspend", body(1, { emergencyOverride: true }))).status, 400);
  await assert.rejects(dbCommand(runtime, "suspend", body(1, { ...emergencyFields, emergencyOverride: false })), {
    code: "22023",
  });
  const states = [
    ["suspend", "SUSPENDED"], ["deactivate", "DEACTIVATED"], ["reinstate", "SUSPENDED"],
    ["unsuspend", "RESTRICTED"], ["unrestrict", "ACTIVE"],
  ];
  for (const [index, [operation, state]] of states.entries()) {
    const result = await api(operation, body(index + 1));
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.result.state, state);
  }
  assert.equal((await profile(0)).status, 401);
  assert.equal(await canUseMarketplaceSocket(socket), false);
  assert.equal((await profile(2)).status, 200);
  assert.equal((await staffRequest("/interview")).result.interview.reschedulingRequired, true);
  assert.equal((await staffRequest(assessmentPath)).result.assessment.reschedulingRequired, true);

  // Hold the accepted booking uncommitted, then queue an ordinary hard sanction.
  const bookingWriter = await market.connect();
  const bookingId = randomUUID();
  const customerActor = { id: customer.id, role: "CUSTOMER", tokenVersion: 0 };
  const providerActor = { id: provider.id, role: "PROVIDER", tokenVersion: 2 };
  const customerLease = randomUUID();
  const providerLease = randomUUID();
  let customerConsent;
  const freshCustomerLease = randomUUID();
  try {
    await bookingWriter.query("BEGIN");
    await bookingWriter.query('UPDATE "Bid" SET status = \'ACCEPTED\' WHERE id = $1', [offer.id]);
    await bookingWriter.query(`INSERT INTO "Job"
      (id,"requestId","acceptedBidId","customerId","providerId",status,"journeyStage","confirmedAt","journeyStartedAt")
      VALUES ($1,$2,$3,$4,$5,'CONFIRMED','ON_THE_WAY',now() AT TIME ZONE 'UTC',now() AT TIME ZONE 'UTC')`,
    [bookingId, row.id, offer.id, customer.id, provider.id]);
    await bookingWriter.query('UPDATE "RepairRequest" SET status = \'CONFIRMED\' WHERE id = $1', [row.id]);
    const blocked = api("suspend", body(6));
    await waitForLock(owner, "fixly_admin_provider_moderation");
    await bookingWriter.query("COMMIT");
    assert.equal((await blocked).result.error.code, "ACTIVE_BOOKINGS");
    customerConsent = await setLocationSharing(customerActor, bookingId, {
      enabled: true, lease: customerLease, revision: null,
    });
    await setLocationSharing(providerActor, bookingId, { enabled: true, lease: providerLease, revision: null });
    assert.equal((await getLocationSnapshot(customerActor, bookingId)).participants.every(person => person.sharing), true);

    const override = body(6, { emergencyOverride: true, overrideReason: "Emergency override reason" });
    await prisma.adminStaff.update({ where: { userId: staff.id }, data: { permissions: permissions.slice(0, -1) } });
    assert.equal((await api("suspend", override)).status, 403);
    await prisma.adminStaff.update({ where: { userId: staff.id }, data: { permissions } });
    assert.equal((await api("suspend", override)).result.error.code, "OVERRIDE_DISABLED");
    await owner.query('INSERT INTO public."ProviderEmergencyActivation" VALUES (true)');
    const emergency = await api("suspend", override);
    const followUps = await fetch(base + "/api/admin/providers/moderation/emergency-follow-ups?bookingId=" + bookingId,
      { headers: { Cookie: cookieHeader } });
    assert.equal(followUps.status, 200);
    const cases = await followUps.json();
    assert.equal(cases.total, 1);
    assert.equal(cases.items[0].caseId, override.commandId);
    assert.deepEqual(cases.items[0].affectedBookings, [{ bookingId, requestId: row.id }]);
    const deliveries = await prisma.providerModerationDelivery.findMany({ where: { commandId: override.commandId } });
    const fixtureRecipients = [customer.id, provider.id, staff.id];
    assert.deepEqual(deliveries.filter(delivery => fixtureRecipients.includes(delivery.recipientId))
      .map(delivery => [delivery.audience, delivery.recipientId]).sort(),
    [["customer", customer.id], ["provider", provider.id], ["staff", staff.id]]);
    assert.ok(deliveries.filter(delivery => !fixtureRecipients.includes(delivery.recipientId))
      .every(delivery => delivery.audience === "staff"));
    assert.deepEqual(cases.items[0].deliveries.map(delivery => delivery.deliveryId).sort(),
      deliveries.map(delivery => delivery.deliveryId).sort());
    assert.ok(cases.items[0].deliveries.every(delivery => delivery.status === "pending"));
    assert.equal(emergency.result.caseId, override.commandId);
    assert.equal(emergency.status, 200, JSON.stringify(emergency));
    assert.equal((await accept(row, offer)).replayed, true);
    const history = await api("history");
    assert.deepEqual(history.result.items[0].affectedBookings, [{ bookingId, requestId: row.id }]);
    assert.equal(history.result.total, 7);
    assert.deepEqual(await api("suspend", override), emergency);
    assert.equal(await prisma.providerModerationDelivery.count({ where: { commandId: override.commandId } }), deliveries.length);
    await assert.rejects(owner.query('DELETE FROM "ProviderModerationEvent" WHERE "commandId" = $1', [override.commandId]));
    assert.equal((await profile(2, true)).status, 401);
    await assert.rejects(technicianDocumentRepository.saveUpload(provider.id, "CNIC_FRONT", asset, 2), { status: 403 });
    assert.equal((await getLocationSnapshot(customerActor, bookingId)).eligible, false);
    await assert.rejects(getLocationSnapshot(providerActor, bookingId), { status: 401 });
  } finally {
    await bookingWriter.query("ROLLBACK");
    bookingWriter.release();
  }

  assert.equal((await api("unsuspend", body(7))).status, 200);
  assert.equal((await getLocationSnapshot(customerActor, bookingId)).participants.every(person => !person.sharing), true);
  await assert.rejects(recordLocation(customerActor, bookingId, {
    lease: customerLease, capturedAt: Date.now(), latitude: 1, longitude: 1, accuracy: 10,
  }), { status: 409 });
  await assert.rejects(setLocationSharing(customerActor, bookingId, {
    enabled: true, lease: customerLease, revision: customerConsent.revision,
  }), { status: 409 });
  assert.equal((await setLocationSharing(customerActor, bookingId, {
    enabled: true, lease: freshCustomerLease, revision: customerConsent.revision,
  })).sharing, true);
  const candidate = await request();
  const pending = await submit(candidate);
  const newOpportunity = await request();
  const refreshed = { revision: { increment: 1 } };
  await prisma.providerInterview.update({ where: { providerId: candidateProvider.id }, data: refreshed });
  await prisma.providerSkillAssessment.update({ where: { skillId: candidateSkill.id }, data: refreshed });
  assert.equal((await staffRequest("/interview")).result.interview.reschedulingRequired, true);
  assert.equal((await staffRequest(assessmentPath)).result.assessment.reschedulingRequired, true);
  const nextResult = { ...verification, revision: 2 };
  const sanctionPool = new pg.Pool({ connectionString: scopedUrl("fixly_admin_feature_runtime") });
  t.after(() => sanctionPool.end());
  const sanctionWriter = await sanctionPool.connect();
  const command = body(8, { emergencyOverride: true, overrideReason: "Emergency override reason" });
  try {
    await sanctionWriter.query("BEGIN");
    await dbCommand(sanctionWriter, "deactivate", command);
    const selection = assert.rejects(accept(candidate, pending), { status: 409 });
    await waitForLock(owner, "providerModerationState");
    const writes = Promise.all([
      assert.rejects(submit(newOpportunity), { status: 403 }),
      assert.rejects(startJourney({ userId: provider.id, bookingId, tokenVersion: 3 }), { status: 403 }),
      assert.rejects(updateMyProfile(provider.id, { fullName: "Uncommitted profile change" }, 3), { status: 403 }),
      assert.rejects(technicianDocumentRepository.saveUpload(provider.id, "CNIC_FRONT", { ...asset, publicId: "new" }, 3),
        { status: 403 }),
      assert.rejects(sendMessage({ conversationId: thread.id, userId: provider.id, role: "PROVIDER",
        tokenVersion: 3, content: "Blocked in-flight message" }), { status: 403 }),
      assert.rejects(recordLocation(customerActor, bookingId, {
        lease: freshCustomerLease, capturedAt: Date.now(), latitude: 1, longitude: 1, accuracy: 10,
      }), { status: 409 }),
      staffRequest("/interview/result", nextResult).then(result => assert.equal(result.status, 409)),
      staffRequest(assessmentPath + "/result", nextResult).then(result => assert.equal(result.status, 409)),
    ]);
    await waitForLock(owner, "fixly_lock_provider_marketplace");
    await sanctionWriter.query("COMMIT");
    await selection;
    await writes;
  } finally {
    await sanctionWriter.query("ROLLBACK");
    sanctionWriter.release();
  }
  assert.equal((await prisma.bid.findUnique({ where: { id: pending.id } })).status, "PENDING");
  assert.equal(await prisma.bid.count({ where: { requestId: newOpportunity.id } }), 0);
  assert.equal(await prisma.message.count({ where: { conversationId: thread.id } }), 0);
  assert.equal((await prisma.user.findUnique({ where: { id: provider.id } })).fullName, "Provider edited after restriction");
  const rolledBack = body(9);
  await assert.rejects(runtime.transaction(async client => {
    await dbCommand(client, "reinstate", rolledBack);
    throw new Error("forced rollback");
  }), /forced rollback/);
  assert.equal(await prisma.providerModerationEvent.count({ where: { commandId: rolledBack.commandId } }), 0);
  assert.equal((await api("")).result.state, "DEACTIVATED");

  const fixtureDeliveryIds = (await prisma.providerModerationDelivery.findMany({
    where: { recipientId: { in: [provider.id, customer.id, staff.id] } },
    select: { deliveryId: true },
  })).map(delivery => delivery.deliveryId);
  const failed = new Set();
  await withClaimableDeliveries(fixtureDeliveryIds, () => deliverProviderModerationNotifications({
    db: noticeDb,
    send: async notice => { failed.add(notice.deliveryId); throw new Error("fixture"); },
  }));
  assert.equal(failed.size, 10);
  const retryIds = [...failed];
  await owner.query(`
    UPDATE public."ProviderModerationDelivery" SET "nextAttemptAt" = clock_timestamp() - interval '1 second'
    WHERE "deliveryId" = ANY ($1::uuid[])
  `, [retryIds]);
  const delivered = [];
  await withClaimableDeliveries(retryIds, () => deliverProviderModerationNotifications({
    db: noticeDb, send: async notice => delivered.push(notice),
  }));
  assert.equal(delivered.length, 10);
  assert.deepEqual(new Set(delivered.map(notice => notice.deliveryId)), failed);
  assert.ok(delivered.every(notice => !Object.hasOwn(notice, "reason") && !Object.hasOwn(notice, "overrideReason")));
  assert.equal(await prisma.providerModerationDelivery.count({
    where: { deliveryId: { in: retryIds }, deliveredAt: { not: null } },
  }), 10);
  await t.test("worker claims and acknowledgments use database epochs in two time zones", async () => {
    const utc = new pg.Client({ connectionString: scopedUrl("fixly_provider_notice_runtime") });
    const local = new pg.Client({ connectionString: scopedUrl("fixly_provider_notice_runtime") });
    await Promise.all([utc.connect(), local.connect()]);
    try {
      await utc.query("SET TIME ZONE 'UTC'");
      await local.query("SET TIME ZONE 'Asia/Karachi'");
      const choices = (await owner.query(`
        SELECT "deliveryId" FROM public."ProviderModerationDelivery"
        WHERE "deliveredAt" IS NULL AND "suppressedAt" IS NULL AND "deliveryId" = ANY ($1::uuid[])
        ORDER BY "deliveryId" LIMIT 2
      `, [fixtureDeliveryIds])).rows.map(row => row.deliveryId);
      assert.equal(choices.length, 2);
      await owner.query(`
        UPDATE public."ProviderModerationDelivery" SET "nextAttemptAt" = clock_timestamp() - interval '1 second'
        WHERE "deliveryId" = ANY ($1::uuid[])
      `, [choices]);
      const firstTokens = [randomUUID(), randomUUID()];
      const claim = async (db, token) => (await db.query("SELECT public.fixly_claim_provider_notice($1) AS notice", [token])).rows[0].notice;
      const finish = async (db, id, token, sent) =>
        (await db.query("SELECT public.fixly_finish_provider_notice($1,$2,$3) AS accepted", [id, token, sent])).rows[0].accepted;
      const notices = await withClaimableDeliveries(choices,
        () => Promise.all([claim(utc, firstTokens[0]), claim(local, firstTokens[1])]));
      assert.deepEqual(new Set(notices.map(notice => notice.deliveryId)), new Set(choices));
      const epochRows = (await owner.query(`
        SELECT EXTRACT(epoch FROM ("nextAttemptAt" - clock_timestamp()))::float AS seconds
        FROM public."ProviderModerationDelivery" WHERE "deliveryId" = ANY ($1::uuid[])
      `, [choices])).rows;
      assert.ok(epochRows.every(row => row.seconds > 110 && row.seconds <= 120));
      const id = notices[0].deliveryId;
      await owner.query(`
        UPDATE public."ProviderModerationDelivery" SET "nextAttemptAt" = clock_timestamp() - interval '1 second'
        WHERE "deliveryId" = $1
      `, [id]);
      assert.equal(await finish(utc, id, firstTokens[0], true), false);
      const replacement = randomUUID();
      assert.equal((await withClaimableDeliveries([id], () => claim(local, replacement))).deliveryId, id);
      assert.equal(await finish(utc, id, firstTokens[0], false), false);
      assert.equal(await finish(local, id, replacement, true), true);
      assert.equal(await finish(utc, notices[1].deliveryId, firstTokens[1], false), true);
      const outcome = (await owner.query(`
        SELECT ("deliveryId" = $1) AS delivered,
          EXTRACT(epoch FROM ("deliveredAt" - clock_timestamp()))::float AS ack,
          EXTRACT(epoch FROM ("nextAttemptAt" - clock_timestamp()))::float AS retry
        FROM public."ProviderModerationDelivery" WHERE "deliveryId" = ANY ($2::uuid[])
      `, [id, choices])).rows;
      assert.ok(outcome.find(row => row.delivered).ack > -10);
      assert.ok(outcome.find(row => !row.delivered).retry > 50);
    } finally {
      await Promise.all([utc.end(), local.end()]);
    }
  });
  assert.equal((await api("reinstate", rolledBack)).result.state, "ACTIVE");
  const restorationMatrix = [
    ["suspend", "SUSPENDED"], ["unsuspend", "ACTIVE"],
    ["deactivate", "DEACTIVATED"], ["reinstate", "ACTIVE"],
    ["restrict", "RESTRICTED"], ["deactivate", "DEACTIVATED"], ["reinstate", "RESTRICTED"],
  ];
  for (const [revision, [operation, state]] of restorationMatrix.entries()) {
    const restored = await api(operation, body(revision), { providerId: candidateProvider.id });
    assert.equal(restored.status, 200, JSON.stringify(restored));
    assert.equal(restored.result.state, state);
  }

  // Put each real writer behind a later resource lock. It already holds the
  // provider lock when the hard sanction queues, so the write commits first.
  let revision = 10;
  let tokenVersion = 4;
  async function writeBeforeSanction(table, write, waitingQuery = '"' + table + '"') {
    const blocker = await owner.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query(`LOCK TABLE "${table}" IN SHARE MODE`);
      const writing = write();
      await waitForLock(owner, waitingQuery);
      const sanction = api("suspend", body(revision, { emergencyOverride: true, overrideReason: "Emergency test after committed update" }));
      await waitForLock(owner, "fixly_admin_provider_moderation");
      await blocker.query("COMMIT");
      const [result, moderation] = await Promise.all([writing, sanction]);
      assert.equal(moderation.result.state, "SUSPENDED", JSON.stringify(moderation));
      assert.equal((await api("unsuspend", body(revision + 1))).result.state, "ACTIVE");
      revision += 2;
      tokenVersion++;
      return result;
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  }
  const confirmed = await accept(candidate, pending);
  assert.equal((await writeBeforeSanction("Job", () =>
    startBooking({ userId: provider.id, bookingId: confirmed.job.id, tokenVersion }))).booking.status, "IN_PROGRESS");
  assert.equal((await writeBeforeSanction("Message", () => sendMessage({
    conversationId: thread.id, userId: provider.id, role: "PROVIDER", tokenVersion, content: "Booked update",
  }))).content, "Booked update");
  assert.equal((await writeBeforeSanction("ProviderProfile", () =>
    updateMyProfile(provider.id, { bio: "Saved before hard sanction" }, tokenVersion))).providerProfile.bio,
  "Saved before hard sanction");
  assert.equal((await writeBeforeSanction("ProviderDocument", () =>
    technicianDocumentRepository.saveUpload(provider.id, "CNIC_FRONT", asset, tokenVersion))).document.status, "PENDING");
  const locationActor = { ...providerActor, tokenVersion };
  const priorConsent = (await getLocationSnapshot(locationActor, bookingId)).participants.find(person => person.role === "PROVIDER");
  assert.equal((await writeBeforeSanction("BookingLiveLocation", () => setLocationSharing(locationActor, bookingId, {
    enabled: true, lease: randomUUID(), revision: priorConsent.sharingRevision,
  }))).sharing, true);

  const reschedule = { ...appointment, scheduledAt: new Date(Date.now() + 3600000),
    reason: "Peer reinstated. Confirm a new appointment.", revision: 2 };
  delete reschedule.status;
  const general = await staffRequest("/interview/reschedule", reschedule);
  assert.equal(general.status, 200, JSON.stringify(general));
  assert.equal(general.result.interview.reschedulingRequired, false);
  const assessment = await staffRequest(assessmentPath + "/reschedule", reschedule);
  assert.equal(assessment.status, 200, JSON.stringify(assessment));
  assert.equal(assessment.result.assessment.reschedulingRequired, false);
  // Move the fixtures into the past without changing the scheduling evidence.
  await prisma.providerInterview.update({ where: { providerId: candidateProvider.id },
    data: { scheduledAt: appointment.scheduledAt } });
  await prisma.providerSkillAssessment.update({ where: { skillId: candidateSkill.id },
    data: { scheduledAt: appointment.scheduledAt } });
  assert.equal((await staffRequest("/interview/result", { ...verification, revision: 3 })).result.interview.status, "PASS");
  assert.equal((await staffRequest(assessmentPath + "/result", { ...verification, revision: 3 })).result.assessment.status,
    "PASS");

  const createThread = request => createOrGetConversation({
    requestId: request.id, userId: provider.id, role: "PROVIDER", tokenVersion,
  });
  const chatFirst = await request();
  assert.ok((await writeBeforeSanction("Conversation", () => createThread(chatFirst))).id);

  async function sanctionBeforeWrite(write, waitQuery) {
    const client = await sanctionPool.connect();
    try {
      await client.query("BEGIN");
      await dbCommand(client, "suspend", body(revision, {
        emergencyOverride: true, overrideReason: "Sanction first concurrency fixture",
      }));
      const result = Promise.resolve().then(write).then(value => ({ value }), error => ({ error }));
      await waitForLock(owner, waitQuery);
      await client.query("COMMIT");
      return await result;
    } finally {
      await client.query("ROLLBACK");
      client.release();
      assert.equal((await api("unsuspend", body(revision + 1))).status, 200);
      revision += 2;
      tokenVersion++;
    }
  }
  const chatSecond = await request();
  const chatDenied = await sanctionBeforeWrite(() => createThread(chatSecond), "fixly_lock_provider_marketplace");
  assert.ok([403, 404].includes(chatDenied.error?.status), JSON.stringify(chatDenied.error));
  assert.equal(await prisma.conversation.count({ where: { requestId: chatSecond.id } }), 0);

  for (const [name, write] of [
    ["profile", () => updateMyProfile(provider.id, { fullName: "Blocked by sanction" }, tokenVersion)],
    ["document upload", () => technicianDocumentRepository.saveUpload(provider.id, "CNIC_FRONT", asset, tokenVersion)],
    ["journey start", () => startJourney({ userId: provider.id, bookingId, tokenVersion })],
    ["booked message", () => sendMessage({ conversationId: thread.id, userId: provider.id,
      role: "PROVIDER", tokenVersion, content: "Blocked before send" })],
  ]) {
    await t.test(name + " waits behind a hard sanction", async () => {
      assert.equal((await sanctionBeforeWrite(write, "fixly_lock_provider_marketplace")).error?.status, 403);
    });
  }

  await t.test("bid submission and acceptance wait independently behind a hard sanction", async () => {
    const bidding = await request();
    assert.equal((await sanctionBeforeWrite(() => submit(bidding), "providerModerationState")).error?.status, 403);
    assert.equal(await prisma.bid.count({ where: { requestId: bidding.id } }), 0);
    const selection = await request();
    const offer = await submit(selection);
    assert.equal((await sanctionBeforeWrite(() => accept(selection, offer), "providerModerationState")).error?.status, 409);
    assert.equal((await prisma.bid.findUniqueOrThrow({ where: { id: offer.id } })).status, "PENDING");
    const booked = await writeBeforeSanction("Job", () => accept(selection, offer));
    assert.equal(booked.job.status, "CONFIRMED");
    assert.equal((await accept(selection, offer)).replayed, true);
  });

  await t.test("an alternate SQL writer queued behind moderation cannot accept a new commitment", async () => {
    const repair = await request();
    const offer = await submit(repair);
    const result = await sanctionBeforeWrite(async () => {
      const client = await market.connect();
      try {
        await client.query("BEGIN");
        await client.query('UPDATE public."Bid" SET status = $2 WHERE id = $1', [offer.id, "ACCEPTED"]);
        return await client.query("COMMIT");
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    }, 'UPDATE public."Bid" SET status');
    assert.equal(result.error?.code, "23514");
    assert.equal((await prisma.bid.findUniqueOrThrow({ where: { id: offer.id } })).status, "PENDING");
    assert.equal(await prisma.job.count({ where: { requestId: repair.id } }), 0);
  });

  await t.test("real journey and location mutations serialize with moderation", async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";
    process.env.JOB_JOURNEY_PREVIEW_ENABLED = "true";
    try {
      const repair = await request();
      const { job } = await accept(repair, await submit(repair));
      const advanced = await writeBeforeSanction("Job", () => startJourney({ userId: provider.id, bookingId: job.id, tokenVersion }));
      assert.equal(advanced.booking.journeyStage, "ON_THE_WAY");
      const lease = randomUUID();
      const consent = await setLocationSharing(customerActor, bookingId, {
        enabled: true, lease, revision: (await getLocationSnapshot(customerActor, bookingId))
          .participants.find(person => person.role === "CUSTOMER").sharingRevision,
      });
      assert.equal(consent.sharing, true);
      const sample = { lease, latitude: 33.7, longitude: 73, accuracy: 10, capturedAt: Date.now() };
      const locationWait = 'ORDER BY id COLLATE "C" FOR SHARE';
      assert.equal((await sanctionBeforeWrite(() => recordLocation(customerActor, bookingId, sample), locationWait)).error?.status, 409);
      const nextLease = randomUUID();
      const after = () => getLocationSnapshot(customerActor, bookingId);
      const revision = (await after()).participants.find(person => person.role === "CUSTOMER").sharingRevision;
      const data = { enabled: true, lease: nextLease, revision };
      assert.equal((await sanctionBeforeWrite(() => setLocationSharing(customerActor, bookingId, data), locationWait)).error?.status, 409);
      await setLocationSharing(customerActor, bookingId, data);
      await writeBeforeSanction("BookingLiveLocation", () => recordLocation(customerActor, bookingId, {
        ...sample, lease: nextLease, capturedAt: Date.now(),
      })).then(result => assert.equal(result.accepted, true));
    } finally {
      process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });

  await t.test("both mounted reschedule workflows serialize with a peer sanction", async () => {
    const trainee = await user("PROVIDER");
    await prisma.providerDocument.createMany({ data: ["CNIC_FRONT", "CNIC_BACK", "POLICE_VERIFICATION_CERTIFICATE"].map(documentType => ({
      providerId: trainee.id, documentType, publicId: randomUUID(), resourceType: "image", status: "APPROVED",
    })) });
    const skill = await prisma.providerSkill.create({ data: {
      providerId: trainee.id, categoryId: category.id, assessmentRequired: true,
    } });
    const schedule = {
      scheduledAt: reschedule.scheduledAt, meetingUrl: reschedule.meetingUrl,
      adminInterviewerId: staff.id, providerInterviewerId: provider.id,
    };
    const general = await staffRequest("/interview/schedule", schedule, trainee.id);
    assert.equal(general.status, 200, JSON.stringify(general));
    const assessment = await staffRequest("/skills/" + skill.id + "/assessment/schedule", {
      ...schedule, skillRevision: skill.reviewRevision,
    }, trainee.id);
    assert.equal(assessment.status, 200, JSON.stringify(assessment));
    for (const [path, audit, query, key] of [
      ["/interview", "ProviderInterviewAudit", "fixly_admin_provider_interview(", "interview"],
      ["/skills/" + skill.id + "/assessment", "ProviderApprovalAudit", "fixly_admin_provider_skill_assessment(", "assessment"],
    ]) {
      const write = revision => staffRequest(path + "/reschedule", { ...reschedule, revision }, trainee.id);
      const queued = await sanctionBeforeWrite(() => write(1), query);
      assert.equal(queued.value?.status, 409, JSON.stringify(queued.value));
      const before = await writeBeforeSanction(audit, () => write(1), query);
      assert.equal(before.status, 200, JSON.stringify(before));
      assert.equal(before.result[key].reschedulingRequired, false);
      assert.equal((await staffRequest(path, undefined, trainee.id)).result[key].reschedulingRequired, true);
    }
  });

  await t.test("hard-sanction commitment checks preserve completed, disputed and inconsistent records", async group => {
    async function booking(assignee, status, requestStatus = status) {
      const repair = await request();
      return prisma.$transaction(async tx => {
        const bid = await tx.bid.create({ data: { requestId: repair.id, providerId: assignee, status: "ACCEPTED", price: "100" } });
        const job = await tx.job.create({ data: {
          requestId: repair.id, acceptedBidId: bid.id, customerId: customer.id, providerId: assignee, status,
          ...(status === "COMPLETED" && { completedAt: new Date() }),
        } });
        await tx.repairRequest.update({ where: { id: repair.id }, data: { status: requestStatus } });
        return { job, bid };
      });
    }
    await group.test("direct commitment writes and moderation enforce Read Committed", async () => {
      const assignee = await user("PROVIDER");
      const { job, bid } = await booking(assignee.id, "COMPLETED");
      const writes = [
        ['UPDATE "Job" SET status = status WHERE id = $1', job.id],
        ['UPDATE "Bid" SET status = status WHERE id = $1', bid.id],
        ['UPDATE "RepairRequest" SET status = status WHERE id = $1', job.requestId],
      ];
      const feature = await sanctionPool.connect();
      const writer = await market.connect();
      const command = body(0);
      try {
        for (const level of ["REPEATABLE READ", "SERIALIZABLE", "READ UNCOMMITTED"]) {
          await writer.query("BEGIN");
          await writer.query('UPDATE "Job" SET status = status WHERE id = $1', [job.id]);
          await feature.query("BEGIN ISOLATION LEVEL " + level);
          const rejected = await dbCommand(feature, "suspend", command, assignee.id).catch(error => error);
          assert.equal(rejected.code, "0A000");
          await feature.query("ROLLBACK");
          await writer.query("ROLLBACK");

          await feature.query("BEGIN");
          await dbCommand(feature, "suspend", command, assignee.id);
          for (const [statement, id] of writes) {
            await writer.query("BEGIN ISOLATION LEVEL " + level);
            await assert.rejects(writer.query(statement, [id]), { code: "0A000" });
            await writer.query("ROLLBACK");
          }
          await feature.query("ROLLBACK");
        }
        await writer.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        await writer.query("SELECT txid_current_snapshot()");
        await dbCommand(feature, "suspend", command, assignee.id);
        const check = 'SELECT public.fixly_lock_provider_marketplace($1, NULL, false) AS state';
        await assert.rejects(writer.query(check, [assignee.id]), { code: "40001" });
        await writer.query("ROLLBACK");
        assert.equal((await writer.query(check, [assignee.id])).rows[0].state, "SUSPENDED");
        assert.ok((await dbCommand(feature, "suspend", command, assignee.id)).rows[0]);
        const oldSql = "SELECT public.fixly_admin_provider_moderation($1,$2,$3,$4,$5,$6,$7,$8,$9)";
        await assert.rejects(feature.query(oldSql,
          [digest(cookie), staff.id, assignee.id, "suspend", 0, command.commandId, command.reason, null, null]), { code: "42501" });
        await assert.rejects(writer.query(sql,
          [digest(cookie), staff.id, assignee.id, "suspend", 0, command.commandId, command.reason, false, null, null]), { code: "42501" });
      } finally {
        await feature.query("ROLLBACK");
        await writer.query("ROLLBACK");
        feature.release();
        writer.release();
      }
    });

    await group.test("queued emergency moderation records the complete committed booking set", async () => {
      const assignee = await user("PROVIDER");
      const existing = await booking(assignee.id, "IN_PROGRESS");
      const resolved = await booking(assignee.id, "DISPUTED", "COMPLETED");
      await prisma.dispute.create({ data: {
        jobId: resolved.job.id, raisedById: customer.id, reason: "Resolved fixture", status: "RESOLVED",
      } });
      const repair = await request();
      const queuedId = randomUUID();
      const bidId = randomUUID();
      const command = body(0, { emergencyOverride: true, overrideReason: "Queued emergency fixture" });
      const serializableUrl = new URL(scopedUrl("fixly_admin_feature_runtime"));
      serializableUrl.searchParams.set("options", "-c default_transaction_isolation=serializable");
      const serializableDefaults = createAuthDatabase({ databaseUrl: serializableUrl.href }, { requireSafeTelemetry: true });
      try {
        await assert.rejects(serializableDefaults.transaction(async client => {
          const { rows: [isolation] } = await client.query(`
            SELECT current_setting('default_transaction_isolation') AS fallback,
                   current_setting('transaction_isolation') AS actual
          `);
          assert.deepEqual(isolation, { fallback: "serializable", actual: "read committed" });
          await dbCommand(client, "suspend", command, assignee.id);
          await client.query("DO $$ BEGIN RAISE EXCEPTION 'Fixture serialization failure' USING ERRCODE = '40001'; END $$");
        }), { code: "40001" });
        assert.equal(await prisma.providerModerationEvent.count({ where: { commandId: command.commandId } }), 0);
        assert.equal(await prisma.providerModerationFollowUp.count({ where: { commandId: command.commandId } }), 0);
        assert.equal(await prisma.providerModerationDelivery.count({ where: { commandId: command.commandId } }), 0);
      } finally {
        await serializableDefaults.close();
      }
      const writer = await market.connect();
      let emergency;
      try {
        await writer.query("BEGIN");
        await writer.query(`INSERT INTO "Bid" (id,"requestId","providerId",status,price)
          VALUES ($1,$2,$3,'ACCEPTED',100)`, [bidId, repair.id, assignee.id]);
        await writer.query(`INSERT INTO "Job" (id,"requestId","acceptedBidId","customerId","providerId",status)
          VALUES ($1,$2,$3,$4,$5,'CONFIRMED')`, [queuedId, repair.id, bidId, customer.id, assignee.id]);
        await writer.query(`UPDATE "RepairRequest" SET status = 'CONFIRMED' WHERE id = $1`, [repair.id]);
        const queued = api("suspend", command, { providerId: assignee.id });
        await waitForLock(owner, "fixly_admin_provider_moderation");
        await writer.query("COMMIT");
        emergency = await queued;
      } finally {
        await writer.query("ROLLBACK");
        writer.release();
      }
      assert.equal(emergency.status, 200, JSON.stringify(emergency));
      assert.equal(emergency.result.caseId, command.commandId);
      assert.deepEqual(await api("suspend", command, { providerId: assignee.id }), emergency);
      const affected = await prisma.providerModerationFollowUp.findMany({
        where: { commandId: command.commandId }, select: { bookingId: true, requestId: true },
      });
      assert.deepEqual(new Map(affected.map(row => [row.bookingId, row.requestId])), new Map([
        [existing.job.id, existing.job.requestId], [queuedId, repair.id],
      ]));
      assert.equal(affected.length, 2);
    });

    await group.test("scoped dispute mutations protect original and destination commitments", async () => {
      const insert = `INSERT INTO "Dispute" (id,"jobId","raisedById",reason,status) VALUES ($1,$2,$3,'Fixture',$4)`;
      const remove = 'DELETE FROM "Dispute" WHERE id = ANY($1::text[])';
      const move = 'UPDATE "Dispute" SET "jobId" = $2 WHERE id = $1';
      const status = 'UPDATE "Dispute" SET status = $2 WHERE id = $1';
      const add = async (writer, jobId, state = "RESOLVED") => {
        const id = randomUUID();
        await writer.query(insert, [id, jobId, customer.id, state]);
        return id;
      };
      await assert.rejects(market.query(remove, [[]]), { code: "42501" });
      await assert.rejects(market.query(status, [randomUUID(), "OPEN"]), { code: "42501" });
      await assert.rejects(add(market, randomUUID()), { code: "42501" });
      await assert.rejects(market.query('TRUNCATE "Dispute"'), { code: "42501" });

      // Grant only the disposable writer this workflow, and restore its grants on all exits.
      await owner.query(`GRANT INSERT, DELETE, UPDATE ("jobId", status) ON public."Dispute" TO "${login}"`);
      const writer = await market.connect();
      const feature = await sanctionPool.connect();
      try {
        const assignee = await user("PROVIDER");
        const { job, bid } = await booking(assignee.id, "DISPUTED", "COMPLETED");
        const peer = await user("PROVIDER");
        const { job: destination } = await booking(peer.id, "DISPUTED", "COMPLETED");
        const first = await add(writer, job.id, "OPEN");
        await writer.query(status, [first, "UNDER_REVIEW"]);
        for (const level of ["REPEATABLE READ", "SERIALIZABLE", "READ UNCOMMITTED"]) {
          await writer.query("BEGIN ISOLATION LEVEL " + level);
          await assert.rejects(writer.query(status, [first, "RESOLVED"]), { code: "0A000" });
          await writer.query("ROLLBACK");
        }
        await writer.query(status, [first, "RESOLVED"]);
        assert.equal((await writer.query(move, [first, destination.id])).rowCount, 1);
        assert.equal((await writer.query(move, [first, job.id])).rowCount, 1);

        // Writer first. Its last-row removal makes the previously resolved job active.
        await writer.query("BEGIN");
        await writer.query(remove, [[first]]);
        const blocked = dbCommand(feature, "suspend", body(0), assignee.id).catch(error => error);
        await waitForLock(owner, "fixly_admin_provider_moderation");
        await writer.query("COMMIT");
        assert.equal((await blocked).code, "FA412");
        const resolved = await add(writer, job.id);

        // Moderation first. The waiting writer has to check the newly sanctioned provider.
        await feature.query("BEGIN");
        await dbCommand(feature, "suspend", body(0), assignee.id);
        const waiting = writer.query(remove, [[resolved]]).catch(error => error);
        await waitForLock(owner, 'DELETE FROM "Dispute"');
        await feature.query("COMMIT");
        assert.equal((await waiting).code, "23514");
        await assert.rejects(writer.query(move, [resolved, destination.id]), { code: "23514" });
        await assert.rejects(writer.query(status, [resolved, "OPEN"]), { code: "23514" });
        await assert.rejects(add(writer, job.id, "OPEN"), { code: "23514" });
        const other = await add(writer, job.id);
        await assert.rejects(writer.query(remove, [[resolved, other]]), { code: "23514" });
        assert.equal((await writer.query(remove, [[other]])).rowCount, 1);
        assert.equal(await prisma.dispute.count({ where: { jobId: job.id } }), 1);

        await dbCommand(feature, "restrict", body(0), peer.id);
        const activePeer = await user("PROVIDER");
        const { job: openJob } = await booking(activePeer.id, "CONFIRMED");
        const open = await add(writer, openJob.id, "OPEN");
        await assert.rejects(writer.query(move, [open, destination.id]), { code: "23514" });
        const peerRow = await add(writer, destination.id);
        await assert.rejects(writer.query(remove, [[peerRow]]), { code: "23514" });

        await prisma.$transaction(async tx => {
          await tx.$executeRaw`ALTER TABLE "Bid" DISABLE TRIGGER provider_commitment_bid_links`;
          await tx.bid.update({ where: { id: bid.id }, data: { status: "REJECTED" } });
          await tx.$executeRaw`ALTER TABLE "Bid" ENABLE TRIGGER provider_commitment_bid_links`;
        });
        await assert.rejects(add(writer, job.id), { code: "23514", message: "Inconsistent booking commitment" });
      } finally {
        await feature.query("ROLLBACK");
        await writer.query("ROLLBACK");
        feature.release();
        writer.release();
        await owner.query(`REVOKE INSERT, DELETE, UPDATE ("jobId", status) ON public."Dispute" FROM "${login}"`);
      }
      await assert.rejects(market.query(remove, [[]]), { code: "42501" });
    });

    const completedProvider = await user("PROVIDER");
    const completed = await booking(completedProvider.id, "COMPLETED");
    const pending = await request();
    await prisma.bid.create({ data: { requestId: pending.id, providerId: completedProvider.id, price: "100" } });
    assert.equal((await api("suspend", body(0), { providerId: completedProvider.id })).status, 200);
    assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: completed.job.id } }), completed.job);

    const disputedProvider = await user("PROVIDER");
    const disputed = await booking(disputedProvider.id, "DISPUTED", "COMPLETED");
    const dispute = await prisma.dispute.create({ data: {
      jobId: disputed.job.id, raisedById: customer.id, reason: "Fixture dispute",
    } });
    const target = { providerId: disputedProvider.id };
    assert.equal((await api("deactivate", body(0), target)).result.error.code, "ACTIVE_BOOKINGS");
    await prisma.dispute.update({ where: { id: dispute.id }, data: { status: "RESOLVED" } });
    assert.equal((await api("deactivate", body(0), target)).status, 200);
    assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: disputed.job.id } }), disputed.job);

    const inconsistentProvider = await user("PROVIDER");
    const inconsistent = await booking(inconsistentProvider.id, "CONFIRMED");
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`ALTER TABLE "Bid" DISABLE TRIGGER provider_commitment_bid_links`;
      await tx.bid.update({ where: { id: inconsistent.bid.id }, data: { status: "REJECTED" } });
      await tx.$executeRaw`ALTER TABLE "Bid" ENABLE TRIGGER provider_commitment_bid_links`;
    });
    const inconsistentTarget = { providerId: inconsistentProvider.id };
    assert.equal((await api("suspend", body(0), inconsistentTarget)).result.error.code, "INCONSISTENT_BOOKING");
    assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: inconsistent.job.id } }), inconsistent.job);
    assert.equal((await api("", undefined, inconsistentTarget)).result.revision, 0);
  });

  const actionOnly = permissions.filter(permission => permission !== "providers:moderation:read");
  await prisma.adminStaff.update({ where: { userId: staff.id }, data: { permissions: actionOnly } });
  const hard = await api("suspend", body(revision, { emergencyOverride: true, overrideReason: "Recovery test fixture" }));
  assert.equal(hard.status, 200, JSON.stringify(hard));
  assert.ok(hard.result.caseId);
  assert.equal((await fetch(base + "/api/admin/providers/moderation/emergency-follow-ups", {
    headers: { Cookie: cookieHeader },
  })).status, 403);
  const staffDelivery = await prisma.providerModerationDelivery.findFirstOrThrow({
    where: { commandId: hard.result.caseId, audience: "staff", recipientId: staff.id },
  });
  const suppression = await withClaimableDeliveries([staffDelivery.deliveryId],
    () => noticeDb.query("SELECT public.fixly_claim_provider_notice($1) AS notice", [randomUUID()]));
  assert.equal(suppression.rows[0].notice.suppressed, true);
  assert.ok((await prisma.providerModerationDelivery.findFirstOrThrow({
    where: { deliveryId: staffDelivery.deliveryId },
  })).suppressedAt);
  await prisma.adminStaff.update({ where: { userId: staff.id }, data: { permissions } });
  process.env.BREVO_API_KEY = "fixture-key";
  process.env.BREVO_SENDER_EMAIL = "fixture@example.test";
  process.env.JWT_EXPIRES_IN = "1h";
  const originalFetch = globalThis.fetch;
  let recoveryCode;
  t.mock.method(globalThis, "fetch", (url, options) => {
    if (url !== "https://api.brevo.com/v3/smtp/email") return originalFetch(url, options);
    const message = JSON.parse(options.body);
    assert.equal(message.to[0].email, provider.email);
    recoveryCode = message.textContent.match(/\b[0-9]{6}\b/)[0];
    return Promise.resolve(new Response(null, { status: 201 }));
  });
  const authPost = (path, input) => fetch(base + "/api/auth/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  assert.equal((await authPost("forgot-password", { email: provider.email })).status, 200);
  assert.ok(recoveryCode);
  const password = "DisposableRecovery!123";
  assert.equal((await authPost("reset-password", { email: provider.email, otp: recoveryCode, newPassword: password })).status, 200);
  const resetAccount = await prisma.user.findUniqueOrThrow({ where: { id: provider.id } });
  assert.equal(await bcrypt.compare(password, resetAccount.passwordHash), true);
  assert.equal(resetAccount.providerModerationState, "SUSPENDED");
  assert.equal((await authPost("provider/login", { identifier: provider.email, password })).status, 401);
  assert.equal((await api("unsuspend", body(revision + 1))).status, 200);
  assert.equal((await staffRequest("/interview")).result.interview.status, "PASS");
  assert.equal((await staffRequest(assessmentPath)).result.assessment.status, "PASS");
  const freshLogin = await authPost("provider/login", { identifier: provider.email, password });
  assert.equal(freshLogin.status, 200);
  const restoredCookie = freshLogin.headers.getSetCookie()[0].split(";")[0];
  assert.equal((await fetch(base + "/api/profile/me", { headers: { Cookie: restoredCookie } })).status, 200);

  const logout = await fetch(base + "/api/admin/auth/logout", {
    method: "POST", headers: { Cookie: cookieHeader, Origin: origin, "X-CSRF-Token": csrfToken },
  });
  assert.equal(logout.status, 204);
  await assert.rejects(dbCommand(runtime, "restrict", body(revision)), { code: "FA401" });
  assert.equal((await api("history")).status, 401);
  const secondLogin = await fetch(base + "/api/admin/auth/login", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: staff.email, password: staffPassword }),
  });
  assert.equal(secondLogin.status, 200);
  const secondCookie = secondLogin.headers.getSetCookie()[0].split(";")[0];
  const secondDigest = digest(secondCookie.split("=")[1]);
  await owner.query(`
    UPDATE public."AdminSession" SET "idleExpiresAt" = clock_timestamp() - interval '1 second' WHERE digest = $1
  `, [secondDigest]);
  assert.equal((await fetch(base + "/api/admin/providers/moderation/emergency-follow-ups", {
    headers: { Cookie: secondCookie },
  })).status, 401);
  await assert.rejects(runtime.query("SELECT public.fixly_admin_emergency_follow_ups($1,$2,NULL,NULL,1)",
    [secondDigest, staff.id]), { code: "FA401" });
});

async function waitForLock(pool, query) {
  for (let index = 0; index < 100; index++) {
    const result = await pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database() AND wait_event_type = 'Lock' AND query LIKE $1",
      ["%" + query + "%"],
    );
    if (result.rowCount) return;
    await delay(20);
  }
  assert.fail("Expected a waiting transaction");
}
