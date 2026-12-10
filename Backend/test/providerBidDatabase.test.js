import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import express from "express";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_BID_TEST_DATABASE_URL;

test("bid submission against disposable PostgreSQL", {
  skip: !databaseUrl && "Requires an opt-in disposable PostgreSQL database with migrations applied",
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_bid_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = "fixture-bid-submission-secret";
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { default: providerRoutes } = await import("../src/routes/providerRequestRoutes.js");
  const { default: requestRoutes } = await import("../src/routes/repairRequestRoutes.js");
  const { submitProviderBid } = await import("../src/services/providerBidService.js");
  const { cancelRepairRequest } = await import("../src/services/repairRequestService.js");
  t.after(() => prisma.$disconnect());

  const app = express();
  app.use(express.json());
  app.use("/api/provider", providerRoutes);
  app.use("/api/repair-requests", requestRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const user = (role, profileVerified = true, isVerified = true) => prisma.user.create({ data: {
    fullName: "Bid fixture", email: `${randomUUID()}@example.invalid`, phone: randomUUID(),
    passwordHash: "fixture", role, isVerified,
    ...(role === "PROVIDER" && { providerProfile: { create: { isVerified: profileVerified } } }),
  } });
  const [owner, foreign, first, second, unapproved, pending, unrelated, unverifiedAccount, category, otherCategory] =
    await Promise.all([
      user("CUSTOMER"), user("CUSTOMER"), user("PROVIDER"), user("PROVIDER"), user("PROVIDER", false),
      user("PROVIDER"), user("PROVIDER"), user("PROVIDER", true, false),
      prisma.serviceCategory.create({ data: { name: randomUUID() } }),
      prisma.serviceCategory.create({ data: { name: randomUUID() } }),
    ]);
  await prisma.providerSkill.createMany({ data: [first, second, unapproved, pending, unrelated, unverifiedAccount]
    .map(provider => ({
      providerId: provider.id, categoryId: provider === unrelated ? otherCategory.id : category.id,
      verificationStatus: provider === pending ? "PENDING" : "APPROVED",
    })) });

  const quote = { price: "2500.01", note: "  I can replace the leaking valve.  " };
  const newRequest = overrides => prisma.repairRequest.create({ data: {
    customerId: owner.id, categoryId: category.id, description: "Repair the leaking tap.",
    detailedAddress: "Private fixture address", status: "OPEN", biddingDeadline: new Date(Date.now() + 60000),
    ...overrides,
  } });
  const fetchAs = async (path, actor, input) => {
    const headers = { "Content-Type": "application/json" };
    if (actor) {
      headers.Authorization = `Bearer ${jwt.sign({
        id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion,
      }, process.env.JWT_SECRET)}`;
    }
    const response = await fetch(origin + path, {
      headers, ...(input && { method: "POST", body: JSON.stringify(input) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const post = (request, actor = first, input = quote) =>
    fetchAs(`/api/provider/requests/${request.id}/bids`, actor, input);
  const submit = (request, actor = first) =>
    submitProviderBid({ requestId: request.id, userId: actor.id, input: quote });
  const directBid = (request, status, db = prisma) => db.bid.create({ data: {
    requestId: request.id, providerId: first.id, price: "100.00", etaMinutes: 15, status,
  } });
  const count = request => prisma.bid.count({ where: { requestId: request.id } });

  await t.test("My Bids reads only owned records, including historical bids, with stable pagination", async () => {
    const [actor, empty] = await Promise.all([user("PROVIDER", false), user("PROVIDER")]);
    await prisma.providerSkill.create({ data: {
      providerId: actor.id, categoryId: category.id, verificationStatus: "PENDING",
    } });
    const [open, closed, expired, booked] = await Promise.all([
      newRequest(), newRequest(), newRequest({ biddingDeadline: new Date(0) }), newRequest(),
    ]);
    const stamp = new Date("2026-11-20T12:00:00Z");
    const exact = "123456789012345678901234567890.123456789";
    const note = "First line\nSecond line";
    const [pending, historical, rejected, accepted] = await Promise.all([
      [open, "PENDING"], [closed, "WITHDRAWN"], [expired, "REJECTED"], [booked, "ACCEPTED"],
    ].map(([request, status], index) => prisma.$transaction(async tx => {
      const bid = await tx.bid.create({ data: {
        requestId: request.id, providerId: actor.id, status, price: exact, note,
        createdAt: index === 3 ? new Date(stamp.getTime() - 1000) : stamp,
        etaMinutes: index === 3 ? 25 : null,
      } });
      if (status === "ACCEPTED") await tx.job.create({ data: {
        requestId: request.id, acceptedBidId: bid.id, customerId: owner.id, providerId: actor.id,
      } });
      return bid;
    })));
    await cancelRepairRequest({ requestId: closed.id, userId: owner.id });
    const competitor = await directBid(open, "PENDING");
    const list = "/api/provider/bids";
    assert.equal((await fetchAs(list)).status, 401);
    assert.equal((await fetchAs(list, owner)).status, 403);
    assert.equal((await fetchAs(`${list}/${pending.id}`, owner)).status, 403);
    assert.equal((await fetchAs(`${list}/${pending.id}`)).status, 401);
    assert.deepEqual((await fetchAs(list, empty)).body, {
      bids: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
    for (const query of ["limit=101", "page=0", "page=1000001", "page=1&page=2", "providerId=other", "limit=1.2"]) {
      assert.equal((await fetchAs(`${list}?${query}`, actor)).status, 400);
    }
    assert.equal((await fetchAs(`${list}?limit=100`, actor)).body.pagination.limit, 100);
    const expected = [pending, historical, rejected].sort((a, b) => b.id.localeCompare(a.id)).concat(accepted);
    const pages = await Promise.all([1, 2].map(page => fetchAs(`${list}?page=${page}&limit=2`, actor)));
    const listed = pages.flatMap(page => page.body.bids);
    assert.deepEqual(listed.map(bid => bid.id), expected.map(bid => bid.id));
    assert.deepEqual(pages[1].body.pagination, { page: 2, limit: 2, total: 4, totalPages: 2 });
    assert.ok(listed.every(bid => bid.price === exact && !Object.hasOwn(bid, "note") && !Object.hasOwn(bid, "providerId")));
    const ownedDetail = async bid => (await fetchAs(`${list}/${bid.id}`, actor)).body.bid;
    const own = await ownedDetail(pending);
    assert.equal(own.note, note);
    assert.equal(own.canViewRequest, true);
    assert.equal(own.price, exact);
    const cancelled = await ownedDetail(historical);
    assert.equal(cancelled.status, "WITHDRAWN");
    assert.equal(cancelled.request.status, "CANCELLED");
    assert.equal(cancelled.canViewRequest, false);
    assert.equal((await ownedDetail(rejected)).canViewRequest, false);
    const assigned = await ownedDetail(accepted);
    assert.equal(assigned.canViewRequest, false);
    assert.equal(assigned.etaMinutes, 25);
    const missing = await fetchAs(`${list}/${randomUUID()}`, actor);
    assert.equal(missing.status, 404);
    assert.deepEqual(await fetchAs(`${list}/${competitor.id}`, actor), missing);
    assert.equal((await fetchAs(`${list}/bad-id`, actor)).status, 400);
    assert.equal((await fetchAs(`${list}/${pending.id}?providerId=other`, actor)).status, 400);
    assert.deepEqual(await prisma.bid.findMany({
      where: { providerId: actor.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    }), expected);
  });

  await t.test("persists the bid and updates owner-scoped offers and counts", async () => {
    const request = await newRequest();
    const { status, body } = await post(request);
    assert.equal(status, 201, JSON.stringify(body));
    const { bid } = body;
    assert.deepEqual(bid, {
      id: bid.id, requestId: request.id, providerId: first.id, price: "2500.01",
      etaMinutes: null, warrantyDays: 0, note: quote.note.trim(), status: "PENDING", createdAt: bid.createdAt,
    });
    assert.ok(Number.isFinite(Date.parse(bid.createdAt)));
    const stored = await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } });
    assert.equal(stored.providerId, first.id);
    assert.equal(stored.status, "PENDING");
    assert.equal(stored.price.toFixed(), quote.price);
    const providerDetailPath = `/api/provider/requests/${request.id}`;
    assert.deepEqual((await fetchAs(providerDetailPath, first)).body.request.myBid, { id: bid.id, status: "PENDING" });
    assert.equal((await fetchAs(providerDetailPath, second)).body.request.myBid, null);
    assert.equal((await fetchAs(providerDetailPath, owner)).status, 403);
    const offersPath = `/api/repair-requests/${request.id}/offers`;
    const owned = await fetchAs(offersPath, owner);
    assert.equal(owned.status, 200);
    assert.equal(owned.body.pagination.total, 1);
    assert.equal(owned.body.offers[0].id, bid.id);
    assert.equal(owned.body.offers[0].etaMinutes, null);
    assert.equal((await fetchAs(offersPath, foreign)).status, 404);
    const detail = await fetchAs(`/api/repair-requests/${request.id}`, owner);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.request.bidCount, 1);

    const max = `${"9".repeat(35)}.99`;
    const secondBid = await post(request, second, { ...quote, price: max, etaMinutes: 25 });
    assert.equal(secondBid.status, 201);
    assert.equal(secondBid.body.bid.price, max);
    assert.equal(secondBid.body.bid.etaMinutes, 25);
    const all = await fetchAs(offersPath, owner);
    assert.equal(all.body.pagination.total, 2);
    assert.equal(all.body.offers.find(offer => offer.id === secondBid.body.bid.id).price, max);
  });

  await t.test("requires verified provider and matching approved skill without disclosing request details", async () => {
    const request = await newRequest();
    assert.equal((await post(request, null)).status, 401);
    assert.equal((await post(request, unverifiedAccount)).status, 401);
    for (const actor of [owner, unapproved, pending, unrelated]) {
      const response = await post(request, actor);
      assert.equal(response.status, 403);
      assert.deepEqual(Object.keys(response.body), ["message"]);
      assert.doesNotMatch(response.body.message, /private|address|leaking|fixture/i);
    }
    assert.equal((await post({ id: randomUUID() })).status, 404);
    assert.equal((await post({ id: "bad-id" })).status, 400);
    assert.equal((await post(request, first, { ...quote, providerId: second.id })).status, 400);
    assert.equal(await count(request), 0);
  });

  await t.test("rejects cancelled, closed, expired, confirmed, completed, null-deadline and elapsed OPEN requests", async () => {
    for (const status of ["CANCELLED", "BIDDING_CLOSED", "EXPIRED", "CONFIRMED", "COMPLETED", "DRAFT", "IN_PROGRESS"]) {
      const request = await newRequest({ status });
      assert.equal((await post(request)).status, 409, status);
      assert.equal(await count(request), 0);
    }
    const [{ cutoff }] = await prisma.$queryRaw`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS cutoff`;
    for (const biddingDeadline of [null, cutoff]) {
      const request = await newRequest({ biddingDeadline });
      assert.equal((await post(request)).status, 409);
      assert.equal(await count(request), 0);
      assert.equal((await prisma.repairRequest.findUniqueOrThrow({ where: { id: request.id } })).status, "OPEN");
    }
    const accepted = await newRequest();
    await prisma.$transaction(async tx => {
      const bid = await directBid(accepted, "ACCEPTED", tx);
      await tx.job.create({ data: { requestId: accepted.id, acceptedBidId: bid.id,
        customerId: owner.id, providerId: first.id } });
    });
    assert.equal((await post(accepted, second)).status, 409);
    assert.equal(await count(accepted), 1);
  });

  await t.test("keeps historical bids and enforces pending uniqueness even for direct writes", async () => {
    const request = await newRequest();
    const historical = await Promise.all(["REJECTED", "WITHDRAWN", "REJECTED"]
      .map(status => directBid(request, status)));
    assert.equal((await post(request)).status, 201);
    assert.equal((await post(request)).status, 409);
    await assert.rejects(directBid(request, "PENDING"), { code: "P2002" });
    assert.equal(await count(request), 4);
    for (const bid of historical) {
      assert.deepEqual(await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } }), bid);
    }
  });

  await t.test("simultaneous requests allow one bid per provider and retain different providers' bids", async () => {
    const request = await newRequest();
    const responses = await Promise.all([post(request), post(request), post(request, second)]);
    assert.deepEqual(responses.map(response => response.status).sort(), [201, 201, 409]);
    assert.equal(await count(request), 2);
  });

  async function waitForLock(query) {
    const end = Date.now() + 3000;
    do {
      const [row] = await prisma.$queryRaw`
        SELECT EXISTS (SELECT FROM pg_stat_activity WHERE datname = current_database()
        AND wait_event_type = 'Lock' AND query LIKE ${query}) AS waiting
      `;
      if (row.waiting) return;
      await delay(10);
    } while (Date.now() < end);
    assert.fail(`Expected blocked operation matching ${query}`);
  }

  const bidLock = '%SELECT id FROM "RepairRequest" WHERE id = %FOR UPDATE%';
  const cancellationLock = '%SELECT id FROM "RepairRequest"%"customerId"%FOR UPDATE%';
  const lockRequest = (tx, request) =>
    tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${request.id} FOR UPDATE`;
  const settled = promise => promise.then(value => ({ value }), error => ({ error }));

  await t.test("rechecks deadline after waiting on the request lock", async () => {
    const request = await newRequest();
    let bidding;
    await prisma.$transaction(async tx => {
      await lockRequest(tx, request);
      bidding = settled(submit(request));
      await waitForLock(bidLock);
      await tx.$executeRaw`
        UPDATE "RepairRequest" SET "biddingDeadline" = (clock_timestamp() AT TIME ZONE 'UTC') + interval '100 milliseconds'
        WHERE id = ${request.id}
      `;
      await delay(150);
    });
    assert.equal((await bidding).error?.status, 409);
    assert.equal(await count(request), 0);
  });

  await t.test("serializes cancellation and bidding in both commit orders", async () => {
    for (const cancelFirst of [true, false]) {
      const request = await newRequest();
      let bidding, cancellation;
      const startBid = () => { bidding = settled(submit(request)); };
      const startCancel = () => { cancellation = settled(cancelRepairRequest({ userId: owner.id, requestId: request.id })); };
      await prisma.$transaction(async tx => {
        await lockRequest(tx, request);
        if (cancelFirst) {
          startCancel();
          await waitForLock(cancellationLock);
          startBid();
          await waitForLock(bidLock);
        } else {
          startBid();
          await waitForLock(bidLock);
          startCancel();
          await waitForLock(cancellationLock);
        }
      });
      assert.equal((await cancellation).value?.request.status, "CANCELLED");
      const result = await bidding;
      if (cancelFirst) assert.equal(result.error?.status, 409);
      else assert.equal(result.value?.status, "PENDING");
      assert.equal(await count(request), cancelFirst ? 0 : 1);
    }
  });

  await t.test("rechecks booking or accepted status committed while bidding is queued", async () => {
    for (const book of [false, true]) {
      const request = await newRequest();
      const original = await directBid(request, "PENDING");
      let submission;
      await prisma.$transaction(async tx => {
        await lockRequest(tx, request);
        submission = settled(submit(request, second));
        await waitForLock(bidLock);
        // Seed one legacy inconsistency while keeping the live guards enabled elsewhere.
        if (book) {
          await tx.$executeRaw`ALTER TABLE "Job" DISABLE TRIGGER provider_commitment_job_links`;
          await tx.job.create({ data: {
            requestId: request.id, acceptedBidId: original.id, customerId: owner.id, providerId: first.id,
          } });
          await tx.$executeRaw`ALTER TABLE "Job" ENABLE TRIGGER provider_commitment_job_links`;
        } else {
          await tx.$executeRaw`ALTER TABLE "Bid" DISABLE TRIGGER provider_commitment_bid_links`;
          await tx.bid.update({ where: { id: original.id }, data: { status: "ACCEPTED" } });
          await tx.$executeRaw`ALTER TABLE "Bid" ENABLE TRIGGER provider_commitment_bid_links`;
        }
      });
      assert.equal((await submission).error?.status, 409);
      assert.equal(await count(request), 1);
      assert.equal(await prisma.job.count({ where: { requestId: request.id } }), book ? 1 : 0);
      assert.equal((await prisma.bid.findUnique({ where: { id: original.id } })).status, book ? "PENDING" : "ACCEPTED");
    }
  });

  await t.test("rechecks provider skill approval after a concurrent revocation", async () => {
    const request = await newRequest();
    let submission;
    await prisma.$transaction(async tx => {
      await tx.providerSkill.update({
        where: { providerId_categoryId: { providerId: first.id, categoryId: category.id } },
        data: { verificationStatus: "REJECTED" },
      });
      submission = settled(submit(request));
      await waitForLock('%FROM "ProviderSkill"%FOR SHARE%');
    });
    assert.equal((await submission).error?.status, 403);
    assert.equal(await count(request), 0);
  });

  await t.test("missing or unsupported configuration keeps strict verification", async t => {
    t.after(() => { process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true"; });
    const request = await newRequest();
    for (const setting of [undefined, "", "FALSE", " false ", "0", "no"]) {
      if (setting === undefined) delete process.env.PROVIDER_BID_VERIFICATION_REQUIRED;
      else process.env.PROVIDER_BID_VERIFICATION_REQUIRED = setting;
      assert.equal((await post(request, unapproved)).status, 403);
      assert.equal((await post(request, pending)).status, 403);
    }
    assert.equal(await count(request), 0);
  });

  await t.test("relaxed verification allows only pending or approved exact matches", async t => {
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "false";
    t.after(() => { process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true"; });
    const request = await newRequest();
    const noSkill = await user("PROVIDER");
    const noProfile = await prisma.user.create({ data: {
      fullName: "Bid fixture", email: `${randomUUID()}@example.invalid`, phone: randomUUID(),
      passwordHash: "fixture", role: "PROVIDER", isVerified: true,
    } });
    const pendingUnverifiedProfile = await user("PROVIDER", false);
    const rejected = await user("PROVIDER");
    await prisma.providerSkill.createMany({ data: [
      { providerId: pendingUnverifiedProfile.id, categoryId: category.id, verificationStatus: "PENDING" },
      { providerId: rejected.id, categoryId: category.id, verificationStatus: "REJECTED" },
    ] });

    assert.equal((await post(request, null)).status, 401);
    assert.equal((await post(request, unverifiedAccount)).status, 401);
    for (const actor of [owner, noProfile, noSkill, unrelated, rejected]) {
      assert.equal((await post(request, actor)).status, 403);
    }
    for (const actor of [pending, pendingUnverifiedProfile, unapproved, second]) {
      assert.equal((await fetchAs(`/api/provider/requests/${request.id}`, actor)).status, 200);
      const response = await post(request, actor);
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.bid.status, "PENDING");
    }
    assert.equal(await count(request), 4);
  });

  await t.test("relaxed verification preserves lifecycle, uniqueness and proposal privacy", async t => {
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "false";
    t.after(() => { process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true"; });
    for (const overrides of [
      { status: "CANCELLED" }, { status: "EXPIRED" }, { biddingDeadline: new Date(0) }, { biddingDeadline: null },
    ]) {
      const request = await newRequest(overrides);
      assert.equal((await post(request, pending)).status, 409);
      assert.equal(await count(request), 0);
    }
    const request = await newRequest();
    assert.equal((await post(request, pending, { ...quote, note: "Message me on WhatsApp." })).status, 400);
    assert.equal(await count(request), 0);
    assert.equal((await post(request, pending)).status, 201);
    assert.equal((await post(request, pending)).status, 409);
    assert.equal(await count(request), 1);
  });
});
