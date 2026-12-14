import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_ACCEPTANCE_TEST_DATABASE_URL;

test("customer bid acceptance on disposable PostgreSQL", {
  skip: !databaseUrl && "Requires an opt-in disposable migrated PostgreSQL database",
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_acceptance_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = "fixture-customer-acceptance-secret";
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true";
  const { prisma } = await import("../src/config/prisma.js");
  const { AUTH_COOKIE_NAME } = await import("../src/utils/cookieOptions.js");
  const { default: customerRoutes } = await import("../src/routes/repairRequestRoutes.js");
  const { default: providerRoutes } = await import("../src/routes/providerRequestRoutes.js");
  const { acceptCustomerBid } = await import("../src/services/customerBidAcceptanceService.js");
  const { cancelRepairRequest } = await import("../src/services/repairRequestService.js");
  const { submitProviderBid } = await import("../src/services/providerBidService.js");
  const { sendMessage } = await import("../src/services/messageService.js");
  t.after(() => prisma.$disconnect());

  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/repair-requests", customerRoutes);
  app.use("/api/provider", providerRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const user = (role, verifiedProfile = true, hasProfile = role === "PROVIDER") => prisma.user.create({
    data: {
      role, isVerified: true, fullName: "Acceptance fixture",
      email: `${randomUUID()}@example.invalid`, phone: randomUUID(), passwordHash: "fixture",
      ...(hasProfile && { providerProfile: { create: { isVerified: verifiedProfile } } }),
    },
  });
  const [owner, foreign, first, second, pending, unrelated, noProfile, category, otherCategory] = await Promise.all([
    user("CUSTOMER"), user("CUSTOMER"), user("PROVIDER"), user("PROVIDER"),
    user("PROVIDER", false), user("PROVIDER"), user("PROVIDER", true, false),
    prisma.serviceCategory.create({ data: { name: randomUUID() } }),
    prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  await prisma.providerSkill.createMany({
    data: [first, second, pending, unrelated].map(provider => ({
      providerId: provider.id,
      categoryId: provider === unrelated ? otherCategory.id : category.id,
      verificationStatus: provider === pending ? "PENDING" : "APPROVED",
    })),
  });
  const request = data => prisma.repairRequest.create({ data: {
    customerId: owner.id, categoryId: category.id, description: "Leaking pipe", status: "OPEN",
    biddingDeadline: new Date(Date.now() + 60000), ...data,
  } });
  const bid = (row, provider = first, status = "PENDING", db = prisma) => db.bid.create({ data: {
    requestId: row.id, providerId: provider.id, price: "2500.01", note: "I can inspect the pipe.", status,
  } });
  const fixtures = async data => {
    const row = await request(data);
    return { row, selected: await bid(row) };
  };
  const path = (row, selected) => `/api/repair-requests/${row.id}/offers/${selected.id}/accept`;
  async function api(route, actor, { method = "GET", body, cookie = false } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (actor) {
      const token = jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET);
      if (cookie) headers.Cookie = `${AUTH_COOKIE_NAME}=${token}`;
      else headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(origin + route, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const post = (row, selected, actor = owner, options) =>
    api(path(row, selected), actor, { method: "POST", ...options });
  const accept = (row, selected) => acceptCustomerBid({ userId: owner.id, requestId: row.id, bidId: selected.id });
  const cancel = row => cancelRepairRequest({ userId: owner.id, requestId: row.id });
  const submit = row => submitProviderBid({
    userId: second.id, requestId: row.id, input: { price: "3300", note: "I can replace the valve." },
  });
  const jobData = (row, selected, overrides) => ({
    requestId: row.id, acceptedBidId: selected.id, customerId: owner.id, providerId: selected.providerId, ...overrides,
  });
  const state = row => prisma.repairRequest.findUniqueOrThrow({
    where: { id: row.id }, include: { job: true, bids: { orderBy: { id: "asc" } } },
  });

  await t.test("authenticates the owner and rejects invalid, cross-request, and caller-owned inputs", async () => {
    const { row, selected } = await fixtures();
    const before = await state(row);
    assert.equal((await post(row, selected, null)).status, 401);
    assert.equal((await post(row, selected, first)).status, 403);
    const hidden = await post(row, selected, foreign);
    assert.equal(hidden.status, 404);
    assert.deepEqual(hidden, await post({ id: randomUUID() }, selected));
    const unknown = await post(row, { id: randomUUID() });
    assert.equal(unknown.status, 404);
    const elsewhere = await fixtures();
    assert.deepEqual(await post(row, elsewhere.selected), unknown);
    assert.equal((await post(row, { id: "bad" })).status, 400);
    assert.equal((await post(row, selected, owner, { body: { providerId: second.id } })).status, 400);
    assert.equal((await api(path(row, selected) + "?customerId=other", owner, { method: "POST" })).status, 400);
    assert.deepEqual(await state(row), before);
  });

  await t.test("creates one confirmed booking, rejects competitors, preserves history and projects safe outcomes", async () => {
    const { row, selected } = await fixtures({ biddingDeadline: new Date(0) });
    const [loser, historical, earlierQuote] = await Promise.all([
      bid(row, second), bid(row, second, "WITHDRAWN"), bid(row, first, "REJECTED"),
    ]);
    const [winnerConversation, loserConversation] = await Promise.all([first, second].map(provider =>
      prisma.conversation.create({ data: { requestId: row.id, customerId: owner.id, providerId: provider.id } })));
    const response = await post(row, selected, owner, { body: {}, cookie: true });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const confirmedAt = response.body.job.confirmedAt;
    assert.ok(Number.isFinite(Date.parse(confirmedAt)));
    assert.deepEqual(response.body, {
      message: "Provider selected successfully.",
      request: { id: row.id, status: "CONFIRMED" },
      acceptedBid: { id: selected.id, status: "ACCEPTED" },
      job: { id: response.body.job.id, status: "CONFIRMED", confirmedAt },
    });
    const saved = await state(row);
    assert.equal(saved.status, "CONFIRMED");
    assert.equal(saved.job.id, response.body.job.id);
    for (const [field, value] of Object.entries(jobData(row, selected))) assert.equal(saved.job[field], value);
    assert.deepEqual(new Map(saved.bids.map(item => [item.id, item.status])), new Map([
      [selected.id, "ACCEPTED"], [loser.id, "REJECTED"], [historical.id, "WITHDRAWN"], [earlierQuote.id, "REJECTED"],
    ]));
    assert.deepEqual(await post(row, selected), { status: 200, body: response.body });
    assert.equal((await post(row, loser)).status, 409);
    await assert.rejects(bid(row, second, "ACCEPTED"), { code: "P2002" });
    await assert.rejects(prisma.job.create({ data: jobData(row, loser) }), { code: "P2002" });
    await assert.rejects(cancel(row), { status: 409 });
    await assert.rejects(submit(row), { status: 409 });
    const offers = await api(`/api/repair-requests/${row.id}/offers`, owner);
    assert.equal(offers.body.request.hasJob, true);
    assert.equal(offers.body.request.selectedBidId, selected.id);
    assert.deepEqual(new Map(offers.body.offers.map(item => [item.id, item.status])),
      new Map([[selected.id, "ACCEPTED"], [loser.id, "REJECTED"], [earlierQuote.id, "REJECTED"]]));
    const earlier = await api(`/api/provider/bids/${earlierQuote.id}`, first);
    assert.equal(earlier.body.bid.statusLabel, "Rejected");
    assert.equal(earlier.body.bid.statusMessage, null);
    const send = (conversation, actor) => sendMessage({
      conversationId: conversation.id, userId: actor.id, role: "PROVIDER", content: "I can start next week.",
    });
    assert.equal((await send(winnerConversation, first)).content, "I can start next week.");
    await assert.rejects(send(loserConversation, second), { status: 403 });
    for (const [actor, choice, label, message] of [
      [first, selected, "Job Won", "Congratulations! The customer selected your offer."],
      [second, loser, "Job Awarded to Another Provider", "The customer selected another provider for this job. Better luck next time! Explore more available jobs."],
    ]) {
      const listed = await api("/api/provider/bids", actor);
      const detail = await api(`/api/provider/bids/${choice.id}`, actor);
      assert.equal(listed.body.bids.find(item => item.id === choice.id).statusLabel, label);
      assert.equal(detail.body.bid.statusLabel, label);
      assert.equal(detail.body.bid.statusMessage, message);
      assert.deepEqual(Object.keys(detail.body.bid.request).sort(), [
        "biddingDeadline", "category", "categoryId", "categoryNameSnapshot", "emergencyType", "isEmergency", "status",
        "subcategory", "subcategoryId", "subcategoryNameSnapshot",
      ]);
      assert.equal(detail.body.bid.request.isEmergency, false);
      assert.equal(detail.body.bid.request.emergencyType, null);
      const listedBid = listed.body.bids.find(item => item.id === choice.id);
      assert.equal(listedBid.request.isEmergency, false);
      assert.equal(listedBid.request.emergencyType, null);
      assert.equal(detail.body.bid.canViewRequest, false);
    }
    assert.deepEqual(await state(row), saved);
  });

  // Seed deliberately incoherent records as an owner-only legacy fixture.
  const legacy = callback => prisma.$transaction(async tx => {
    await tx.$executeRaw`ALTER TABLE "Job" DISABLE TRIGGER provider_commitment_job_links`;
    await tx.$executeRaw`ALTER TABLE "Bid" DISABLE TRIGGER provider_commitment_bid_links`;
    const value = await callback(tx);
    await tx.$executeRaw`ALTER TABLE "Job" ENABLE TRIGGER provider_commitment_job_links`;
    await tx.$executeRaw`ALTER TABLE "Bid" ENABLE TRIGGER provider_commitment_bid_links`;
    return value;
  });

  await t.test("rejects terminal, null-deadline and nonpending states while allowing closed bidding", async () => {
    for (const data of [
      { status: "DRAFT" }, { status: "EXPIRED" }, { status: "COMPLETED" },
      { status: "IN_PROGRESS" }, { status: "CONFIRMED" }, { biddingDeadline: null },
    ]) {
      const { row, selected } = await fixtures(data);
      assert.equal((await post(row, selected)).status, 409);
      assert.equal((await state(row)).job, null);
    }
    const cancelled = await fixtures();
    await cancel(cancelled.row);
    assert.equal((await post(cancelled.row, cancelled.selected)).status, 409);
    const row = await request();
    for (const status of ["REJECTED", "WITHDRAWN", "ACCEPTED"]) {
      const selected = status === "ACCEPTED" ? await legacy(tx => bid(row, first, status, tx)) : await bid(row, first, status);
      assert.equal((await post(row, selected)).status, 409);
      if (status === "REJECTED") {
        const { body } = await api(`/api/provider/bids/${selected.id}`, first);
        assert.equal(body.bid.statusLabel, "Rejected");
        assert.equal(body.bid.statusMessage, null);
      }
    }
    const closed = await fixtures({ status: "BIDDING_CLOSED", biddingDeadline: new Date(0) });
    assert.equal((await post(closed.row, closed.selected)).status, 201);
  });

  await t.test("uses strict and relaxed provider eligibility with verified accounts and exact skills", async t => {
    t.after(() => { process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true"; });
    const row = await request();
    const selected = await bid(row, pending);
    assert.equal((await post(row, selected)).status, 409);
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "false";
    const wrong = await bid(row, unrelated);
    assert.equal((await post(row, wrong)).status, 409);
    // PostgreSQL itself rejects a provider without a profile as a bid owner.
    await assert.rejects(bid(row, noProfile), { code: "P2003" });
    assert.equal((await post(row, selected)).status, 201);
    const revoked = await fixtures();
    await prisma.user.update({ where: { id: first.id }, data: { isVerified: false } });
    try {
      assert.equal((await post(revoked.row, revoked.selected)).status, 409);
    } finally {
      await prisma.user.update({ where: { id: first.id }, data: { isVerified: true } });
    }
  });

  await t.test("returns a conflict for legacy mismatched bookings and orphaned acceptance", async () => {
    const wrongParty = await fixtures({ status: "CONFIRMED" });
    await legacy(async tx => {
      await tx.bid.update({ where: { id: wrongParty.selected.id }, data: { status: "ACCEPTED" } });
      await tx.job.create({ data: jobData(wrongParty.row, wrongParty.selected, { customerId: foreign.id }) });
    });
    assert.equal((await post(wrongParty.row, wrongParty.selected)).status, 409);

    const cross = await fixtures();
    const other = await request();
    await legacy(tx => tx.job.create({ data: jobData(other, cross.selected) }));
    assert.equal((await post(cross.row, cross.selected)).status, 409);
    assert.equal((await state(cross.row)).bids[0].status, "PENDING");

    const orphan = await request();
    const accepted = await legacy(tx => bid(orphan, first, "ACCEPTED", tx));
    assert.equal((await post(orphan, accepted)).status, 409);
    assert.equal((await state(orphan)).job, null);
  });

  await t.test("simultaneous same and different selections produce only one booking and winner", async () => {
    for (const sameBid of [true, false]) {
      const { row, selected } = await fixtures();
      const competing = await bid(row, second);
      const results = await Promise.all([post(row, selected), post(row, sameBid ? selected : competing)]);
      assert.deepEqual(results.map(item => item.status).sort(), sameBid ? [200, 201] : [201, 409]);
      if (sameBid) assert.deepEqual(results[0].body, results[1].body);
      const saved = await state(row);
      assert.equal(saved.bids.filter(item => item.status === "ACCEPTED").length, 1);
      assert.equal(saved.job.id, results.find(item => item.status === 201).body.job.id);
    }
  });

  async function waitForLock(query, minWaiters = 1) {
    const cutoff = Date.now() + 3500;
    do {
      const [row] = await prisma.$queryRaw`
        SELECT count(*) >= ${minWaiters} AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${query}
      `;
      if (row.waiting) return;
      await delay(10);
    } while (Date.now() < cutoff);
    assert.fail("The expected transaction did not wait on a lock");
  }

  const lock = (tx, row) => tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${row.id} FOR UPDATE`;
  const acceptanceLock = '%SELECT id FROM "RepairRequest"%"customerId"%FOR UPDATE%';
  const submissionLock = '%SELECT id FROM "RepairRequest" WHERE id = %FOR UPDATE%';
  const settled = promise => promise.then(value => ({ value }), error => ({ error }));

  await t.test("serializes acceptance and cancellation in both lock orders", async () => {
    for (const cancelFirst of [true, false]) {
      const { row, selected } = await fixtures();
      let accepting, cancelling;
      await prisma.$transaction(async tx => {
        await lock(tx, row);
        if (cancelFirst) cancelling = settled(cancel(row));
        else accepting = settled(accept(row, selected));
        await waitForLock(acceptanceLock);
        if (cancelFirst) accepting = settled(accept(row, selected));
        else cancelling = settled(cancel(row));
        await waitForLock(acceptanceLock, 2);
      });
      if (cancelFirst) {
        assert.equal((await accepting).error?.status, 409);
        assert.equal((await cancelling).value?.request.status, "CANCELLED");
      } else {
        assert.equal((await accepting).value?.job.status, "CONFIRMED");
        assert.equal((await cancelling).error?.status, 409);
      }
      const saved = await state(row);
      assert.equal(saved.status, cancelFirst ? "CANCELLED" : "CONFIRMED");
      assert.equal(saved.bids[0].status, cancelFirst ? "PENDING" : "ACCEPTED");
    }
  });

  await t.test("serializes acceptance against new bid submission in both lock orders", async () => {
    for (const submitFirst of [true, false]) {
      const { row, selected } = await fixtures();
      let accepting, bidding;
      await prisma.$transaction(async tx => {
        await lock(tx, row);
        if (submitFirst) {
          bidding = settled(submit(row));
          await waitForLock(submissionLock);
          accepting = settled(accept(row, selected));
          await waitForLock(acceptanceLock);
        } else {
          accepting = settled(accept(row, selected));
          await waitForLock(acceptanceLock);
          bidding = settled(submit(row));
          await waitForLock(submissionLock);
        }
      });
      assert.equal((await accepting).value?.job.status, "CONFIRMED");
      const submitted = await bidding;
      const saved = await state(row);
      if (submitFirst) assert.equal(saved.bids.find(item => item.id === submitted.value?.id)?.status, "REJECTED");
      else assert.equal(submitted.error?.status, 409);
      assert.equal(saved.bids.length, submitFirst ? 2 : 1);
    }
  });

  await t.test("accepts across the deadline but fails closed after persisted expiration takes the lock", async () => {
    for (const expires of [false, true]) {
      const { row, selected } = await fixtures();
      let accepting;
      await prisma.$transaction(async tx => {
        await lock(tx, row);
        accepting = settled(accept(row, selected));
        await waitForLock(acceptanceLock);
        await tx.$executeRaw`
          UPDATE "RepairRequest"
          SET "biddingDeadline" = (clock_timestamp() AT TIME ZONE 'UTC') + interval '100 milliseconds'
          WHERE id = ${row.id}
        `;
        if (expires) await tx.repairRequest.update({ where: { id: row.id }, data: { status: "EXPIRED" } });
        await delay(150);
      });
      const result = await accepting;
      if (expires) assert.equal(result.error?.status, 409);
      else assert.equal(result.value?.job.status, "CONFIRMED");
      assert.equal((await state(row)).status, expires ? "EXPIRED" : "CONFIRMED");
    }
  });

  await t.test("rechecks provider approval when revocation wins the eligibility lock", async () => {
    const { row, selected } = await fixtures();
    let accepting;
    await prisma.$transaction(async tx => {
      await tx.providerSkill.update({
        where: { providerId_categoryId: { providerId: first.id, categoryId: category.id } },
        data: { verificationStatus: "REJECTED" },
      });
      accepting = settled(accept(row, selected));
      await waitForLock('%FROM "ProviderSkill"%FOR SHARE%');
    });
    try {
      assert.equal((await accepting).error?.status, 409);
      assert.equal((await state(row)).job, null);
    } finally {
      await prisma.providerSkill.update({
        where: { providerId_categoryId: { providerId: first.id, categoryId: category.id } },
        data: { verificationStatus: "APPROVED" },
      });
    }
  });

  await t.test("a real Job insert failure rolls back the winner and all competing bid changes", async t => {
    const { row, selected } = await fixtures({ description: "Fixture: reject acceptance job insert" });
    await bid(row, second);
    const before = await state(row);
    await prisma.$executeRaw`
      CREATE FUNCTION test_fail_acceptance_job() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM "RepairRequest" WHERE id = NEW."requestId"
          AND description = 'Fixture: reject acceptance job insert') THEN
          RAISE EXCEPTION 'Injected fixture failure';
        END IF;
        RETURN NEW;
      END;
      $$
    `;
    t.after(async () => {
      await prisma.$executeRaw`DROP TRIGGER IF EXISTS test_fail_acceptance_job ON "Job"`;
      await prisma.$executeRaw`DROP FUNCTION test_fail_acceptance_job()`;
    });
    await prisma.$executeRaw`
      CREATE TRIGGER test_fail_acceptance_job BEFORE INSERT ON "Job"
      FOR EACH ROW EXECUTE FUNCTION test_fail_acceptance_job()
    `;
    const result = await post(row, selected);
    assert.equal(result.status, 500);
    assert.doesNotMatch(JSON.stringify(result.body), /Injected|trigger|fixture/);
    assert.deepEqual(await state(row), before);
  });
});
