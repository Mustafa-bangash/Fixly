import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;

test("booking APIs with disposable PostgreSQL", {
  skip: !databaseUrl && "Requires a disposable migrated fixly_booking_test database",
}, async t => {
  assert.equal(new URL(databaseUrl).pathname, "/fixly_booking_test");
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "false";

  const { prisma } = await import("../src/config/prisma.js");
  const { createApp } = await import("../src/createApp.js");
  t.after(() => prisma.$disconnect());
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const makeUser = (role, extra = {}) => prisma.user.create({ data: {
    email: `${randomUUID()}@example.invalid`, phone: randomUUID(), fullName: `${role} fixture`,
    passwordHash: "fixture", role, isVerified: true,
    ...(role === "PROVIDER" && { providerProfile: { create: {} } }), ...extra,
  } });
  const [customer, otherCustomer, emptyCustomer, provider, otherProvider, emptyProvider, category] = await Promise.all([
    makeUser("CUSTOMER"), makeUser("CUSTOMER"), makeUser("CUSTOMER"), makeUser("PROVIDER"),
    makeUser("PROVIDER"), makeUser("PROVIDER"), prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  const request = customerId => prisma.repairRequest.create({ data: {
    customerId, categoryId: category.id, status: "OPEN", description: "Repair the leaking tap",
    serviceArea: "Fixture area", detailedAddress: "Private fixture address", biddingDeadline: new Date(Date.now() + 600_000),
  } });
  const bid = (requestId, providerId, status = "PENDING") => prisma.bid.create({ data: {
    requestId, providerId, status, price: "2500.01", etaMinutes: 45, note: "Replace the worn seal",
  } });
  async function api(path, actor, method = "GET", cookie = false) {
    const headers = {};
    if (actor) {
      const token = jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET);
      if (cookie) headers.Cookie = `fixly_token=${token}`;
      else headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(base + path, { method, headers });
    return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
  }

  const primary = await request(customer.id);
  const unrelated = await request(otherCustomer.id);
  const winner = await bid(primary.id, provider.id);
  const competing = await bid(primary.id, emptyProvider.id);
  const pending = await bid(unrelated.id, emptyProvider.id);
  await prisma.providerSkill.create({ data: {
    providerId: provider.id, categoryId: category.id, verificationStatus: "PENDING",
  } });
  const acceptance = await api(`/repair-requests/${primary.id}/offers/${winner.id}/accept`, customer, "POST");
  assert.equal(acceptance.status, 201);
  const booking = acceptance.body.job;
  assert.equal((await prisma.bid.findUniqueOrThrow({ where: { id: competing.id } })).status, "REJECTED");
  assert.equal((await prisma.bid.findUniqueOrThrow({ where: { id: pending.id } })).status, "PENDING");

  // Existing participants retain read access after losing eligibility to submit bids.
  await prisma.providerSkill.deleteMany({ where: { providerId: provider.id } });
  await prisma.requestMedia.createMany({ data: [
    { requestId: primary.id, mediaType: "PHOTO", stage: "BEFORE", fileUrl: "https://example.invalid/private", publicId: "private-fixture" },
    { requestId: primary.id, mediaType: "VIDEO", stage: "BEFORE", fileUrl: "https://example.invalid/pending", cleanupStatus: "PENDING" },
  ] });

  async function createBooking(owner, assignee, status, confirmedAt) {
    const repair = await request(owner.id);
    const accepted = await bid(repair.id, assignee.id, "ACCEPTED");
    return prisma.job.create({ data: {
      customerId: owner.id, providerId: assignee.id, requestId: repair.id, acceptedBidId: accepted.id, status, confirmedAt,
      ...(status === "COMPLETED" && { startedAt: confirmedAt, completedAt: confirmedAt }),
    } });
  }
  const foreign = await createBooking(otherCustomer, otherProvider, "IN_PROGRESS", new Date("2025-01-01"));
  const completed = await createBooking(customer, provider, "COMPLETED", new Date("2024-01-01"));
  const disputed = await createBooking(customer, provider, "DISPUTED", completed.confirmedAt);
  const observedIds = [booking.id, foreign.id, completed.id, disputed.id];
  const snapshot = async () => Promise.all([
    prisma.job.findMany({ where: { id: { in: observedIds } }, orderBy: { id: "asc" } }),
    prisma.repairRequest.findMany({ where: { customerId: { in: [customer.id, otherCustomer.id] } }, orderBy: { id: "asc" } }),
    prisma.bid.findMany({ where: { providerId: { in: [provider.id, otherProvider.id, emptyProvider.id] } }, orderBy: { id: "asc" } }),
    prisma.requestMedia.findMany({ where: { requestId: primary.id }, orderBy: { id: "asc" } }),
  ]);
  await prisma.user.update({ where: { id: customer.id }, data: { customerRestricted: true } });
  const before = await snapshot();

  for (const [role, actor, other, empty, wrongRole] of [
    ["customer", customer, otherCustomer, emptyCustomer, provider],
    ["provider", provider, otherProvider, emptyProvider, customer],
  ]) {
    const path = `/${role}/bookings`;
    await t.test(`${role} sees only persisted assigned bookings, in deterministic order`, async () => {
      const result = await api(path, actor, "GET", role === "provider");
      const olderIds = [completed.id, disputed.id].sort().reverse();
      assert.equal(result.status, 200);
      assert.equal(result.cache, "private, no-store");
      assert.deepEqual(result.body.bookings.map(x => x.id), [booking.id, ...olderIds]);
      assert.deepEqual(result.body.pagination, { page: 1, limit: 20, total: 3, totalPages: 1 });
      assert.deepEqual((await api(path + "?page=2&limit=1", actor)).body.bookings.map(x => x.id), olderIds.slice(0, 1));
      assert.deepEqual((await api(path + "?page=9&limit=1", actor)).body.bookings, []);
      assert.deepEqual((await api(path + "?status=COMPLETED", actor)).body.bookings.map(x => x.id), [completed.id]);
      assert.deepEqual((await api(path + "?status=DISPUTED", actor)).body.bookings.map(x => x.id), [disputed.id]);
      assert.deepEqual((await api(path + "?status=IN_PROGRESS", other)).body.bookings.map(x => x.id), [foreign.id]);
      assert.deepEqual((await api(path, empty)).body, { bookings: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    });

    await t.test(`${role} detail exposes the agreed price and permitted participant data`, async () => {
      const result = await api(`${path}/${booking.id}`, actor);
      assert.equal(result.status, 200);
      assert.equal(result.cache, "private, no-store");
      const detail = result.body.booking;
      assert.equal(detail.requestId, primary.id);
      assert.equal(detail.acceptedBidId, winner.id);
      assert.equal(detail.status, "CONFIRMED");
      assert.equal(detail.agreedPrice, "2500.01");
      assert.equal(detail.request.description, primary.description);
      assert.deepEqual(detail.request.category, { id: category.id, name: category.name });
      assert.deepEqual(detail.acceptedBid, {
        id: winner.id, status: "ACCEPTED", note: winner.note, etaMinutes: winner.etaMinutes,
        createdAt: winner.createdAt.toISOString(),
      });
      assert.equal(detail.request.media.length, 1);
      assert.deepEqual(Object.keys(detail.request.media[0]).sort(), ["createdAt", "id", "mediaType", "stage"]);
      assert.equal(detail.request.serviceArea, primary.serviceArea);
      assert.equal(detail.request.detailedAddress, role === "customer" ? primary.detailedAddress : undefined);
      const counterpartKey = role === "customer" ? "provider" : "customer";
      assert.deepEqual(detail[counterpartKey], { id: wrongRole.id, fullName: wrongRole.fullName });
      assert.equal(detail[role], undefined);
      const finished = (await api(`${path}/${completed.id}`, actor)).body.booking;
      assert.equal(finished.status, "COMPLETED");
      assert.equal(finished.startedAt, completed.startedAt.toISOString());
      assert.equal(finished.completedAt, completed.completedAt.toISOString());
    });

    await t.test(`${role} authorization, ID validation and bounded query validation`, async () => {
      const detailPath = `${path}/${booking.id}`;
      for (const endpoint of [path, detailPath]) {
        assert.equal((await api(endpoint)).status, 401);
        assert.equal((await api(endpoint, wrongRole)).status, 403);
      }
      const foreignResult = await api(detailPath, other);
      const missingResult = await api(`${path}/${randomUUID()}`, other);
      assert.equal(foreignResult.status, 404);
      assert.deepEqual(foreignResult.body, missingResult.body);
      assert.equal((await api(`${path}/invalid`, actor)).status, 400);
      assert.equal((await api(detailPath + "?status=CONFIRMED", actor)).status, 400);
      for (const query of ["page=0", "page=1000001", "limit=101", "limit=1&limit=2", "status=REJECTED",
        "status=CONFIRMED&status=COMPLETED", "customerId=some-id", "providerId=some-id"]) {
        assert.equal((await api(`${path}?${query}`, actor)).status, 400, query);
      }
    });
  }

  await t.test("reads leave booking, bid, repair request and media rows unchanged", async () => {
    assert.deepEqual(await snapshot(), before);
  });
});
