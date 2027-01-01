import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { Writable } from "node:stream";
import test from "node:test";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { Server } from "socket.io";
import { io as connectSocket } from "../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js";

const databaseUrl = process.env.FIXLY_EVIDENCE_TEST_DATABASE_URL;

test("repair evidence and completion API on disposable PostgreSQL", {
  skip: !databaseUrl && "Requires a migrated disposable fixly_booking_test_evidence database",
  timeout: 30_000,
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_booking_test_evidence(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import("../src/config/prisma.js");
  const { createApp } = await import("../src/createApp.js");
  const { default: cloudinary } = await import("../src/config/cloudinary.js");
  const { registerLiveLocationSocket } = await import("../src/services/liveLocationSocket.js");
  const { cleanRepairEvidence } = await import("../src/services/repairEvidenceService.js");
  cloudinary.config({ cloud_name: "evidence-test", api_key: "fixture-key", api_secret: "fixture-secret" });

  const app = createApp();
  const http = createServer(app);
  const sockets = new Server(http);
  Object.assign(app.locals, registerLiveLocationSocket(sockets));
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const base = `http://127.0.0.1:${http.address().port}`;
  const clients = [];
  t.after(async () => {
    clients.forEach(client => client.disconnect());
    await sockets.close();
    await prisma.$disconnect();
  });

  const bitmap = sharp({ create: { width: 8, height: 8, channels: 3, background: "#133447" } });
  const [jpeg, png] = await Promise.all([bitmap.clone().jpeg().toBuffer(), bitmap.clone().png().toBuffer()]);
  const firstPhoto = new Blob([jpeg], { type: "image/jpeg" });
  const secondPhoto = new Blob([png], { type: "image/png" });
  const uploads = [];
  const remote = new Map();
  const destroyed = [];
  let uploadGate, failUpload, failDelete;
  t.mock.method(cloudinary.uploader, "upload_stream", (options, callback) => new Writable({
    write(buffer, _encoding, done) {
      const { public_id: id, type, resource_type } = options;
      assert.equal(type, "authenticated");
      assert.equal(resource_type, "image");
      assert.equal(options.overwrite, false);
      uploads.push(id);
      remote.set(id, Buffer.from(buffer));
      const finish = () => {
        // Simulate a remote success followed by an uncertain response on the second upload.
        if (failUpload?.(id)) callback(new Error("fixture Cloudinary failure"));
        else callback(null, { public_id: id, resource_type, type, format: buffer[0] === 0xff ? "jpg" : "png" });
        done();
      };
      if (uploadGate) {
        const gate = uploadGate;
        uploadGate = null;
        gate.entered.resolve();
        void gate.finish.promise.then(finish);
      } else finish();
    },
  }));
  t.mock.method(cloudinary.uploader, "destroy", async (id, options) => {
    assert.equal(options.type, "authenticated");
    assert.equal(options.invalidate, true);
    destroyed.push(id);
    if (failDelete?.(id)) throw new Error("fixture destroy outage");
    return { result: remote.delete(id) ? "ok" : "not found" };
  });

  const user = role => prisma.user.create({ data: {
    role, email: `${randomUUID()}@example.invalid`, fullName: role, phone: randomUUID(),
    passwordHash: "fixture", isVerified: true,
    ...(role === "PROVIDER" && { providerProfile: { create: {} } }),
  } });
  const [customer, foreignProvider, category, foreignCustomer] = await Promise.all([
    user("CUSTOMER"), user("PROVIDER"), prisma.serviceCategory.create({ data: { name: randomUUID() } }), user("CUSTOMER"),
  ]);
  async function fixture(stage = "IDENTITY_CONFIRMED", status = "CONFIRMED", provider = null) {
    provider ??= await user("PROVIDER");
    return prisma.$transaction(async tx => {
      const request = await tx.repairRequest.create({ data: {
        customerId: customer.id, categoryId: category.id, status, description: "Original public booking description",
        serviceArea: "Islamabad", biddingDeadline: new Date(),
      } });
      const accepted = await tx.bid.create({ data: {
        requestId: request.id, providerId: provider.id, price: "1000", status: "ACCEPTED",
      } });
      const confirmedAt = new Date(Date.now() - 60_000);
      const job = await tx.job.create({ data: {
        requestId: request.id, acceptedBidId: accepted.id, providerId: provider.id,
        customerId: customer.id, status, confirmedAt, journeyStage: stage,
        ...(stage && { journeyStartedAt: confirmedAt }),
        ...(stage === "IDENTITY_CONFIRMED" || stage === "IDENTITY_MISMATCH"
          ? { arrivedAt: confirmedAt, identityDecidedAt: confirmedAt } : {}),
        ...(status === "IN_PROGRESS" && { startedAt: confirmedAt }),
      } });
      return { job, provider };
    });
  }
  const token = actor => jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET);
  async function api(job, actor, suffix = "", { method = "GET", body, key, role = "provider" } = {}) {
    const headers = actor ? { Authorization: `Bearer ${token(actor)}` } : {};
    if (key !== undefined) headers["Idempotency-Key"] = key;
    if (typeof body === "string") headers["Content-Type"] = "application/json";
    const response = await fetch(`${base}/api/${role}/bookings/${job.id}${suffix}`, { method, headers, body });
    const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : await response.text();
    return { status: response.status, cache: response.headers.get("cache-control"), data };
  }
  const submission = (job, provider, { key = randomUUID(), photos = [firstPhoto], description = "  Visible crack at the joint.  ", outcome } = {}) => {
    const body = new FormData();
    body.set("description", description);
    if (outcome !== undefined) body.set("outcome", outcome);
    for (const photo of photos) body.append("photos", photo, "fixture-image");
    return api(job, provider, outcome === undefined ? "/start" : "/service-outcome", { method: "POST", body, key });
  };
  const startJson = (job, actor) => api(job, actor, "/start", { method: "POST", body: "{}" });
  const read = (job, actor, role) => api(job, actor, "/before-repair-evidence", { role });
  const persisted = job => prisma.job.findUniqueOrThrow({ where: { id: job.id }, include: { request: true, repairEvidence: true } });
  const expireCleanup = batch => prisma.repairEvidence.update({
    where: { id: batch.id }, data: { cleanupAt: new Date(0) },
  });

  await t.test("validates ownership, lifecycle, actual image data and upload bounds before storage", async () => {
    const { job, provider } = await fixture();
    const onTheWay = await fixture("ON_THE_WAY", "CONFIRMED", provider);
    const mismatch = await fixture("IDENTITY_MISMATCH", "CONFIRMED", provider);
    assert.equal((await submission(job, null)).status, 401);
    assert.equal((await submission(job, customer)).status, 403);
    assert.equal((await submission(job, foreignProvider)).status, 404);
    assert.equal((await submission(onTheWay.job, provider)).status, 409);
    assert.equal((await submission(mismatch.job, provider)).status, 409);
    assert.equal((await startJson(job, provider)).status, 409);
    assert.equal((await read(job, provider)).status, 409);
    assert.equal((await submission(job, provider, { key: "" })).status, 400);
    assert.equal((await submission(job, provider, { photos: [] })).status, 400);
    assert.equal((await submission(job, provider, { photos: Array(6).fill(firstPhoto) })).status, 400);
    assert.equal((await submission(job, provider, { description: " ".repeat(3) })).status, 400);
    assert.equal((await submission(job, provider, { description: "x".repeat(1001) })).status, 400);
    assert.equal((await submission(job, provider, { photos: [new Blob([jpeg.subarray(0, -12)], { type: "image/jpeg" })] })).status, 400);
    // Keep this within a provider's upload rate bucket.
    const oversized = await fixture();
    assert.equal((await submission(oversized.job, oversized.provider, {
      photos: [new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: "image/jpeg" })],
    })).status, 413);
    assert.equal(uploads.length, 0);
    assert.deepEqual((await persisted(job)).repairEvidence, []);
  });

  await t.test("serializes concurrent starts, stores originals privately, and reconciles the customer", async () => {
    const { job, provider } = await fixture();
    const customerSocket = connectSocket(`${base}/booking-location`, {
      auth: { token: token(customer) }, transports: ["websocket"], forceNew: true, reconnection: false,
    });
    clients.push(customerSocket);
    await once(customerSocket, "connect");
    assert.deepEqual(await customerSocket.timeout(1000).emitWithAck("journey:subscribe", job.id), { ok: true });
    const notification = once(customerSocket, "journey:changed");
    const gate = { entered: Promise.withResolvers(), finish: Promise.withResolvers() };
    uploadGate = gate;
    const input = { key: randomUUID(), photos: [firstPhoto, secondPhoto] };
    const first = submission(job, provider, input);
    try {
      await Promise.race([gate.entered.promise, first.then(result => {
        assert.fail(`Expected an upload to be in progress, got HTTP ${result.status}`);
      })]);
      const inFlight = await persisted(job);
      assert.equal(inFlight.status, "CONFIRMED");
      assert.equal(inFlight.request.status, "CONFIRMED");
      assert.equal(inFlight.repairEvidence[0].state, "UPLOADING");
      assert.equal((await submission(job, provider, input)).status, 409);
      assert.equal((await startJson(job, provider)).status, 409);
    } finally {
      gate.finish.resolve();
    }

    const result = await first;
    assert.equal(result.status, 200);
    assert.equal(result.cache, "private, no-store");
    assert.deepEqual(await notification, [{ bookingId: job.id }]);
    const saved = await persisted(job);
    assert.equal(saved.status, "IN_PROGRESS");
    assert.equal(saved.request.status, "IN_PROGRESS");
    assert.equal(saved.repairEvidence.length, 1);
    const [evidence] = saved.repairEvidence;
    assert.equal(evidence.state, "FINALIZED");
    assert.equal(evidence.description, input.description?.trim() ?? "Visible crack at the joint.");
    assert.deepEqual(evidence.formats, ["jpg", "png"]);
    assert.equal(saved.startedAt.toISOString(), result.data.booking.startedAt);
    assert.equal(+evidence.finalizedAt, +saved.startedAt);
    assert.deepEqual([...remote.values()], [jpeg, png]);
    assert.equal((await submission(job, provider, input)).data.replayed, true);
    assert.equal((await submission(job, provider, { ...input, description: "Changed payload" })).status, 409);
    assert.equal(uploads.length, 2);
    assert.equal((await startJson(job, provider)).data.replayed, true);

    assert.equal((await read(job, foreignProvider)).status, 404);
    assert.equal((await read(job, customer)).status, 403);
    assert.equal((await read(job, customer, "customer")).status, 404);
    const customerDetail = await api(job, customer, "", { role: "customer" });
    assert.equal(customerDetail.data.booking.startedAt, result.data.booking.startedAt);
    assert.equal(customerDetail.data.booking.status, "IN_PROGRESS");
    assert(!JSON.stringify(customerDetail.data).includes(evidence.description));
    assert(!JSON.stringify(customerDetail.data).includes("repair-evidence"));

    const authorized = await read(job, provider);
    assert.equal(authorized.cache, "private, no-store");
    for (const photo of authorized.data.evidence.photos) {
      const signed = new URL(photo.url);
      assert.equal(signed.protocol, "https:");
      assert(signed.pathname.endsWith("/image/download"));
      assert.equal(signed.searchParams.get("type"), "authenticated");
      assert(signed.searchParams.has("signature"));
      assert(Math.abs(Number(signed.searchParams.get("expires_at")) - Date.now() / 1000 - 300) < 10);
    }
  });

  await t.test("cleans partial uploads and retries deletion without touching finalized evidence", async () => {
    const { job, provider } = await fixture();
    const finalizedIds = [...remote.keys()];
    failUpload = id => id.endsWith("/2");
    const input = { photos: [firstPhoto, secondPhoto], key: randomUUID() };
    try {
      assert.equal((await submission(job, provider, input)).status, 503);
    } finally {
      failUpload = null;
    }
    const state = await persisted(job);
    assert.equal(state.status, "CONFIRMED");
    assert.equal(state.request.status, "CONFIRMED");
    const [abandoned] = state.repairEvidence;
    assert.equal(abandoned.state, "CLEANUP");
    const saved = await submission(job, provider, input);
    assert.equal(saved.status, 200);
    await expireCleanup(abandoned);
    failDelete = id => id.includes(abandoned.id) && id.endsWith("/2");
    try {
      await Promise.all([cleanRepairEvidence(), cleanRepairEvidence()]);
    } finally {
      failDelete = null;
    }
    assert.equal(await prisma.repairEvidence.count({ where: { id: abandoned.id } }), 1);
    assert.equal(destroyed.filter(id => id.includes(abandoned.id)).length, 2);
    await expireCleanup(abandoned);
    await cleanRepairEvidence();
    assert.equal(await prisma.repairEvidence.count({ where: { id: abandoned.id } }), 0);
    assert(![...remote.keys()].some(id => id.includes(abandoned.id)));
    assert(finalizedIds.every(id => remote.has(id) && !destroyed.includes(id)));
  });

  await t.test("a PostgreSQL write failure rolls back finalization and both lifecycle writes", async () => {
    const { job, provider } = await fixture();
    await prisma.$executeRawUnsafe(`CREATE FUNCTION evidence_test_block_start() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'evidence rollback fixture'; END; $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER evidence_test_block_start BEFORE UPDATE ON "RepairRequest"
      FOR EACH ROW WHEN (NEW.id = '${job.requestId}' AND NEW.status = 'IN_PROGRESS')
      EXECUTE FUNCTION evidence_test_block_start()`);
    try {
      assert.equal((await submission(job, provider)).status, 500);
      const state = await persisted(job);
      assert.equal(state.status, "CONFIRMED");
      assert.equal(state.startedAt, null);
      assert.equal(state.request.status, "CONFIRMED");
      const [batch] = state.repairEvidence;
      assert.equal(batch.state, "CLEANUP");
      assert.equal(batch.finalizedAt, null);
      await expireCleanup(batch);
      await cleanRepairEvidence();
      assert(![...remote.keys()].some(id => id.includes(batch.id)));
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER evidence_test_block_start ON "RepairRequest"');
      await prisma.$executeRawUnsafe("DROP FUNCTION evidence_test_block_start()");
    }
    assert.equal((await submission(job, provider)).status, 200);
  });

  await t.test("reclaims crashed uploads and preserves historical and legacy repairs", async () => {
    const { job, provider } = await fixture();
    const abandoned = await prisma.repairEvidence.create({ data: {
      jobId: job.id, stage: "BEFORE", description: "Abandoned fixture", formats: ["jpg"],
      submissionKey: randomUUID(), payloadHash: "a".repeat(64), cleanupAt: new Date(0),
    } });
    const orphanId = `fixly/repair-evidence/${abandoned.id}/1`;
    remote.set(orphanId, jpeg);
    await cleanRepairEvidence();
    assert.equal((await prisma.repairEvidence.findUniqueOrThrow({ where: { id: abandoned.id } })).state, "CLEANUP");
    assert(remote.has(orphanId));
    await expireCleanup(abandoned);
    await cleanRepairEvidence();
    assert(!remote.has(orphanId));
    assert.equal((await submission(job, provider)).status, 200);

    const legacy = await fixture(null);
    assert.equal((await startJson(legacy.job, legacy.provider)).status, 200);
    assert.deepEqual((await read(legacy.job, legacy.provider)).data, { evidence: null });
    const historical = await fixture("IDENTITY_CONFIRMED", "IN_PROGRESS");
    const replay = await startJson(historical.job, historical.provider);
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);
    assert.equal(replay.data.booking.startedAt, historical.job.startedAt.toISOString());
    assert.deepEqual((await read(historical.job, historical.provider)).data, { evidence: null });
    assert.equal((await submission(historical.job, historical.provider)).status, 409);
  });

  const confirm = (job, actor = customer) => api(job, actor, "/confirm-completion",
    { method: "POST", role: "customer", body: "{}" });
  const concern = (job, details = { reason: "Still leaking" }) => api(job, customer, "/completion-concern",
    { method: "POST", role: "customer", body: JSON.stringify(details) });
  const afterEvidence = (job, actor, role) => api(job, actor, "/after-repair-evidence", { role });

  await t.test("records each outcome privately and independently of completion", async () => {
    for (const outcome of ["RESOLVED", "PARTIALLY_RESOLVED", "UNRESOLVED"]) {
      const { job, provider } = await fixture("IDENTITY_CONFIRMED", "IN_PROGRESS");
      const privateDescription = "  Private final repair description.  ";
      const input = { key: randomUUID(), description: privateDescription, outcome };
      const submitted = await submission(job, provider, input);
      assert.equal(submitted.status, 200);
      const saved = await persisted(job);
      assert.equal(saved.status, "IN_PROGRESS");
      assert.equal(saved.request.status, "IN_PROGRESS");
      assert.equal(saved.completedAt, null);
      assert.equal(saved.journeyStage, "SERVICE_OUTCOME");
      assert.equal(saved.serviceOutcome, outcome);
      const [batch] = saved.repairEvidence;
      assert.equal(batch.stage, "AFTER");
      assert.equal(batch.state, "FINALIZED");
      assert.equal(+batch.finalizedAt, +saved.outcomeReportedAt);
      assert.equal((await submission(job, provider, input)).data.replayed, true);
      assert.equal((await submission(job, provider, { ...input, outcome: "RESOLVED", description: "Changed" })).status, 409);
      const customerDetail = await api(job, customer, "", { role: "customer" });
      assert.equal(customerDetail.data.booking.identityDecision, "CONFIRMED");
      assert.equal(customerDetail.data.booking.serviceOutcome, outcome);
      assert(!JSON.stringify(customerDetail.data).includes(privateDescription.trim()));
      assert(!JSON.stringify(customerDetail.data).includes("repair-evidence"));
      assert.equal((await afterEvidence(job, customer, "customer")).status, 404);
      assert.equal((await afterEvidence(job, customer)).status, 403);
      assert.equal((await afterEvidence(job, foreignProvider)).status, 404);
      const privateRead = await afterEvidence(job, provider);
      assert.equal(privateRead.cache, "private, no-store");
      assert.equal(privateRead.data.evidence.description, privateDescription.trim());
      assert(new URL(privateRead.data.evidence.photos[0].url).searchParams.has("signature"));
      assert.equal((await confirm(job, foreignCustomer)).status, 404);
      assert.equal((await confirm(job, provider)).status, 403);

      const completed = await confirm(job);
      assert.equal(completed.status, 200);
      assert.equal(completed.data.booking.serviceOutcome, outcome);
      const finalized = await persisted(job);
      assert.equal(finalized.status, "COMPLETED");
      assert.equal(finalized.request.status, "COMPLETED");
      assert.equal(finalized.completedAt.toISOString(), completed.data.booking.completedAt);
      assert(finalized.completedAt >= saved.outcomeReportedAt);
      const replay = await confirm(job);
      assert.equal(replay.data.replayed, true);
      assert.equal(replay.data.booking.completedAt, completed.data.booking.completedAt);
      assert.equal((await concern(job)).status, 409);
      assert.equal((await submission(job, provider, input)).data.replayed, true);
      assert.equal((await submission(job, provider, { ...input, key: randomUUID() })).status, 409);
      assert.equal((await afterEvidence(job, provider)).status, 200);
    }
  });

  await t.test("guards upload, blocks premature decisions and publishes after commit", async () => {
    const pending = await fixture();
    assert.equal((await submission(pending.job, pending.provider, { outcome: "RESOLVED" })).status, 409);
    const { job, provider } = await fixture(null, "IN_PROGRESS");
    const input = { outcome: "UNRESOLVED", key: randomUUID() };
    assert.equal((await submission(job, foreignProvider, input)).status, 404);
    assert.equal((await submission(job, customer, input)).status, 403);
    assert.equal((await submission(job, provider, { ...input, outcome: "UNKNOWN" })).status, 400);
    assert.equal((await submission(job, provider, { ...input, description: " " })).status, 400);
    assert.equal((await submission(job, provider, { ...input, photos: [] })).status, 400);
    const socket = connectSocket(`${base}/booking-location`, {
      auth: { token: token(customer) }, transports: ["websocket"], forceNew: true, reconnection: false,
    });
    clients.push(socket);
    await once(socket, "connect");
    assert.deepEqual(await socket.timeout(1000).emitWithAck("journey:subscribe", job.id), { ok: true });
    const notification = once(socket, "journey:changed");
    const gate = { entered: Promise.withResolvers(), finish: Promise.withResolvers() };
    uploadGate = gate;
    const first = submission(job, provider, input);
    try {
      await Promise.race([gate.entered.promise, first.then(result => assert.fail(`Expected upload, got ${result.status}`))]);
      assert.equal((await persisted(job)).serviceOutcome, null);
      assert.equal((await confirm(job)).status, 409);
      assert.equal((await concern(job)).status, 409);
      assert.deepEqual((await afterEvidence(job, provider)).data, { evidence: null });
      assert.equal((await submission(job, provider, input)).status, 409);
    } finally {
      gate.finish.resolve();
    }
    assert.equal((await first).status, 200);
    assert.deepEqual(await notification, [{ bookingId: job.id }]);
    assert.equal((await persisted(job)).journeyStage, null);
    assert.deepEqual((await read(job, provider)).data, { evidence: null });
    assert.equal((await confirm(job)).status, 200);
    socket.disconnect();
  });

  await t.test("persists one concern and serializes it against completion", async () => {
    const { job, provider } = await fixture("IDENTITY_CONFIRMED", "IN_PROGRESS");
    assert.equal((await submission(job, provider, { outcome: "UNRESOLVED" })).status, 200);
    assert.equal((await concern(job, { reason: " " })).status, 400);
    const details = { reason: "  Still leaking  ", description: "  Water beneath the joint.  " };
    const [first, retry] = await Promise.all([concern(job, details), concern(job, details)]);
    assert.deepEqual([first.data.replayed, retry.data.replayed].sort(), [false, true]);
    assert.equal((await concern(job, { reason: "Changed" })).status, 409);
    assert.equal((await confirm(job)).status, 409);
    const [report] = await prisma.dispute.findMany({ where: { jobId: job.id } });
    assert.equal(report.kind, "SERVICE_COMPLETION_CONCERN");
    assert.equal(report.raisedById, customer.id);
    assert.equal(report.reason, details.reason.trim());
    assert.equal(report.description, details.description.trim());
    assert.equal(report.status, "OPEN");
    const saved = await persisted(job);
    assert.equal(saved.completedAt, null);
    assert.equal(saved.request.status, "IN_PROGRESS");
    const detail = await api(job, customer, "", { role: "customer" });
    assert.equal(detail.data.booking.completionConcernOpen, true);

    const race = await fixture("IDENTITY_CONFIRMED", "IN_PROGRESS");
    assert.equal((await submission(race.job, race.provider, { outcome: "PARTIALLY_RESOLVED" })).status, 200);
    const [completion, raised] = await Promise.all([confirm(race.job), concern(race.job)]);
    assert.deepEqual([completion.status, raised.status].sort(), [200, 409]);
    const state = await persisted(race.job);
    assert.equal(state.status, completion.status === 200 ? "COMPLETED" : "IN_PROGRESS");
    assert.equal(state.request.status, state.status);
    assert.equal(await prisma.dispute.count({ where: { jobId: race.job.id } }), raised.status === 200 ? 1 : 0);
  });

  await t.test("rolls back failed writes and cleans abandoned after-repair images", async () => {
    const { job, provider } = await fixture("IDENTITY_CONFIRMED", "IN_PROGRESS");
    const input = { outcome: "RESOLVED", key: randomUUID(), photos: [firstPhoto, secondPhoto] };
    failUpload = id => id.endsWith("/2");
    try {
      assert.equal((await submission(job, provider, input)).status, 503);
    } finally {
      failUpload = null;
    }
    await prisma.$executeRawUnsafe(`CREATE FUNCTION evidence_test_block_completion() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'completion rollback fixture'; END; $$`);
    try {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER evidence_test_block_outcome BEFORE UPDATE ON "Job"
        FOR EACH ROW WHEN (NEW.id = '${job.id}' AND NEW."serviceOutcome" IS NOT NULL)
        EXECUTE FUNCTION evidence_test_block_completion()`);
      try {
        assert.equal((await submission(job, provider, input)).status, 500);
        const state = await persisted(job);
        assert.equal(state.serviceOutcome, null);
        assert.equal(state.journeyStage, "IDENTITY_CONFIRMED");
        assert.equal(state.request.status, "IN_PROGRESS");
        assert.equal(state.repairEvidence.length, 2);
        for (const batch of state.repairEvidence) {
          assert.equal(batch.stage, "AFTER");
          assert.equal(batch.state, "CLEANUP");
          assert.equal(batch.finalizedAt, null);
          await expireCleanup(batch);
        }
        await cleanRepairEvidence();
        assert.deepEqual((await persisted(job)).repairEvidence, []);
        assert(!state.repairEvidence.some(batch => [...remote.keys()].some(id => id.includes(batch.id))));
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER evidence_test_block_outcome ON "Job"');
      }

      assert.equal((await submission(job, provider, input)).status, 200);
      await prisma.$executeRawUnsafe(`CREATE TRIGGER evidence_test_block_completion BEFORE UPDATE ON "RepairRequest"
        FOR EACH ROW WHEN (NEW.id = '${job.requestId}' AND NEW.status = 'COMPLETED')
        EXECUTE FUNCTION evidence_test_block_completion()`);
      try {
        assert.equal((await confirm(job)).status, 500);
        const state = await persisted(job);
        assert.equal(state.status, "IN_PROGRESS");
        assert.equal(state.request.status, "IN_PROGRESS");
        assert.equal(state.completedAt, null);
        assert.equal(state.repairEvidence[0].state, "FINALIZED");
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER evidence_test_block_completion ON "RepairRequest"');
      }
      assert.equal((await confirm(job)).status, 200);
    } finally {
      await prisma.$executeRawUnsafe("DROP FUNCTION evidence_test_block_completion()");
    }
  });

  await t.test("customer alerts follow committed provider changes, survive disconnects and isolate receipts", async () => {
    const { submitProviderBid } = await import("../src/services/providerBidService.js");
    const { acceptCustomerBid } = await import("../src/services/customerBidAcceptanceService.js");
    const { dispatchLifecycle } = await import("../src/services/customerAlertService.js");
    const { registerCaseNotificationSocket } = await import("../src/services/caseNotificationSocket.js");
    const publish = registerCaseNotificationSocket(sockets);
    const owner = await user("CUSTOMER"), provider = await user("PROVIDER");
    await prisma.providerProfile.update({ where: { userId: provider.id }, data: { isVerified: true } });
    await prisma.providerSkill.create({ data: { providerId: provider.id, categoryId: category.id, verificationStatus: "APPROVED" } });
    const request = await prisma.repairRequest.create({ data: {
      customerId: owner.id, categoryId: category.id, status: "OPEN", description: "Private fixture",
      serviceArea: "Islamabad", detailedAddress: "Private address", biddingDeadline: new Date(Date.now() + 3600000),
    } });
    async function alerts(actor, path = "", method = "GET") {
      const response = await fetch(base + "/api/customer/alerts" + path, { method, headers: { Authorization: "Bearer " + token(actor) } });
      return { status: response.status, ...await response.json() };
    }
    const socket = connectSocket(base + "/case-updates", { auth: { token: token(owner) }, transports: ["websocket"], forceNew: true });
    clients.push(socket);
    await once(socket, "cases:ready", { signal: AbortSignal.timeout(3000) });
    const args = { requestId: request.id, userId: provider.id, tokenVersion: 0, input: { price: "1000", note: "Private proposal", warrantyDays: 7 } };
    const bid = await submitProviderBid(args);
    const changed = once(socket, "alerts:changed", { signal: AbortSignal.timeout(3000) });
    await dispatchLifecycle(publish);
    assert.deepEqual(await changed, [{}]);
    const first = await alerts(owner);
    assert.equal(first.unreadCount, 1);
    assert.equal(first.notifications[0].requestId, request.id);
    const read = "/" + first.notifications[0].id + "/read";
    assert.equal((await alerts(provider)).status, 403);
    assert.equal((await alerts(foreignCustomer, read, "POST")).status, 404);
    assert.equal((await alerts(owner)).unreadCount, 1);
    await Promise.all([alerts(owner, read, "POST"), alerts(owner, read, "POST")]);
    assert.equal((await alerts(owner)).unreadCount, 0);
    socket.disconnect();
    await assert.rejects(prisma.$transaction(async tx => {
      await tx.bid.update({ where: { id: bid.id }, data: { price: "700" } });
      throw Error("rollback");
    }), /rollback/);
    await submitProviderBid({ ...args, bidId: bid.id });
    assert.equal((await alerts(owner)).unreadCount, 0);
    const revised = { ...args, bidId: bid.id, input: { ...args.input, price: "900" } };
    await Promise.all([submitProviderBid(revised), submitProviderBid(revised)]);
    await dispatchLifecycle(publish);
    const ready = once(socket, "cases:ready", { signal: AbortSignal.timeout(3000) });
    socket.connect();
    await ready;
    assert.equal((await alerts(owner, "?state=UNREAD")).unreadCount, 1);

    process.env.NODE_ENV = "development";
    process.env.JOB_JOURNEY_PREVIEW_ENABLED = "true";
    const { job } = await acceptCustomerBid({ requestId: request.id, bidId: bid.id, userId: owner.id, input: {} });
    const post = async (actor, path, input = {}) => {
      const result = await api(job, actor, "/" + path, { role: actor.role.toLowerCase(), method: "POST", body: JSON.stringify(input) });
      assert.equal(result.status, 200, path + " " + JSON.stringify(result.data));
    };
    await Promise.all([post(provider, "start-journey"), post(provider, "start-journey")]);
    await post(provider, "arrival");
    await post(owner, "identity", { decision: "CONFIRMED" });
    assert.equal((await submission(job, provider)).status, 200);
    assert.equal((await submission(job, provider, { outcome: "RESOLVED" })).status, 200);
    await post(owner, "confirm-completion");
    await post(provider, "payment", { action: "propose", version: 0, reason: "Private discount", amount: "800" });
    await post(owner, "payment", { action: "accept", version: 1 });
    await post(owner, "payment", { action: "confirm", version: 2, amount: "800" });
    await post(provider, "payment", { action: "confirm", version: 3, amount: "800" });
    const inbox = await alerts(owner);
    assert.equal(inbox.unreadCount, 8);
    assert.deepEqual(inbox.notifications.map(n => n.eventKind).sort(), [
      "OFFER", "OFFER_REVISED", "TRAVELLING", "ARRIVED", "REPAIR_STARTED", "OUTCOME", "PAYMENT_PROPOSED", "CASH_RECEIVED", "WARRANTY_ACTIVE",
    ].sort());
    assert.doesNotMatch(JSON.stringify(inbox), /Private|address|discount|latitude|longitude|payload|eventKey/i);
    assert.equal((await alerts(owner, "/read-all", "POST")).status, 200);
    assert.equal((await alerts(owner, "?state=UNREAD")).notifications.length, 0);
    assert.equal((await alerts(owner)).notifications.length, 9);
  });
});
