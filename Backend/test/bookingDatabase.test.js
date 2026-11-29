import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;

test("booking APIs with disposable PostgreSQL", {
  skip: !databaseUrl && "Requires a disposable migrated fixly_booking_test database",
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_booking_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "false";
  process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";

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
  const bid = (requestId, providerId, status = "PENDING", db = prisma) => db.bid.create({ data: {
    requestId, providerId, status, price: "2500.01", etaMinutes: 45, note: "Replace the worn seal",
  } });
  async function api(path, actor, method = "GET", cookie = false, input) {
    const headers = {};
    if (actor) {
      const token = jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET);
      if (cookie) headers.Cookie = `fixly_token=${token}`;
      else headers.Authorization = `Bearer ${token}`;
    }
    if (input !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, { method, headers, body: input === undefined ? undefined : JSON.stringify(input) });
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
    return prisma.$transaction(async tx => {
      const accepted = await bid(repair.id, assignee.id, "ACCEPTED", tx);
      return tx.job.create({ data: {
        customerId: owner.id, providerId: assignee.id, requestId: repair.id, acceptedBidId: accepted.id, status, confirmedAt,
        ...(status === "COMPLETED" && { startedAt: confirmedAt, completedAt: confirmedAt }),
      } });
    });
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
      assert.equal(detail.request.detailedAddress, primary.detailedAddress);
      assert.equal(detail.request.latitude, null);
      assert.equal(detail.request.longitude, null);
      assert.equal(detail.request.locationSource, null);
      const counterpartKey = role === "customer" ? "provider" : "customer";
      assert.deepEqual(detail[counterpartKey], { id: wrongRole.id, fullName: wrongRole.fullName,
        ...(role === "customer" && { rating: { average: null, count: 0 } }) });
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

  const start = (id, actor = provider, input) => api(`/provider/bookings/${id}/start`, actor, "POST", false, input);

  await t.test("Start Job enforces provider session, ownership and empty input", async () => {
    assert.equal((await start(booking.id, null)).status, 401);
    assert.equal((await start(booking.id, customer)).status, 403);
    const unrelatedResult = await start(booking.id, otherProvider);
    const absentResult = await start(randomUUID(), otherProvider);
    assert.equal(unrelatedResult.status, 404);
    assert.deepEqual(unrelatedResult, absentResult);
    assert.equal((await start("invalid")).status, 400);
    for (const input of [{ providerId: otherProvider.id }, { status: "COMPLETED", startedAt: new Date() }, []]) {
      assert.equal((await start(booking.id, provider, input)).status, 400);
    }
    assert.equal((await api(`/provider/bookings/${booking.id}/start?status=COMPLETED`, provider, "POST")).status, 400);
    await prisma.user.update({ where: { id: provider.id }, data: { isVerified: false } });
    try {
      assert.equal((await start(booking.id)).status, 401);
    } finally {
      await prisma.user.update({ where: { id: provider.id }, data: { isVerified: true } });
    }
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("invalid lifecycle state or accepted bid link fails without repair", async () => {
    assert.equal((await start(completed.id)).status, 409);
    assert.equal((await start(disputed.id)).status, 409);
    assert.equal((await start(foreign.id, otherProvider)).status, 409);
    const corrupt = await createBooking(otherCustomer, otherProvider, "CONFIRMED", new Date());
    await prisma.repairRequest.update({ where: { id: corrupt.requestId }, data: { status: "CONFIRMED" } });
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`ALTER TABLE "Bid" DISABLE TRIGGER provider_commitment_bid_links`;
      await tx.bid.update({ where: { id: corrupt.acceptedBidId }, data: { providerId: provider.id } });
      await tx.$executeRaw`ALTER TABLE "Bid" ENABLE TRIGGER provider_commitment_bid_links`;
    });
    assert.equal((await start(corrupt.id, otherProvider)).status, 409);
    const unchanged = await prisma.job.findUniqueOrThrow({ where: { id: corrupt.id }, include: { request: true } });
    assert.equal(unchanged.status, "CONFIRMED");
    assert.equal(unchanged.request.status, "CONFIRMED");
    assert.equal(unchanged.startedAt, null);
    await prisma.bid.update({ where: { id: corrupt.acceptedBidId }, data: { providerId: otherProvider.id } });
    await prisma.job.update({ where: { id: corrupt.id }, data: { status: "IN_PROGRESS" } });
    await prisma.repairRequest.update({ where: { id: corrupt.requestId }, data: { status: "IN_PROGRESS" } });
    assert.equal((await start(corrupt.id, otherProvider)).status, 409);
  });

  await t.test("a database failure on the request update rolls back the job update", async () => {
    // This trigger exists only inside the opt-in disposable database.
    await prisma.$executeRaw`CREATE FUNCTION fixly_test_rollback_start() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture rejects request update'; END; $$`;
    try {
      await prisma.$executeRaw`CREATE TRIGGER fixly_test_rollback_start BEFORE UPDATE OF status ON "RepairRequest"
        FOR EACH ROW WHEN (NEW.status = 'IN_PROGRESS') EXECUTE FUNCTION fixly_test_rollback_start()`;
      const failed = await start(booking.id);
      assert.equal(failed.status, 500);
      assert.deepEqual(failed.body, { message: "Something went wrong. Please try again." });
      const persisted = await prisma.job.findUniqueOrThrow({ where: { id: booking.id }, include: { request: true } });
      assert.equal(persisted.status, "CONFIRMED");
      assert.equal(persisted.request.status, "CONFIRMED");
      assert.equal(persisted.startedAt, null);
    } finally {
      await prisma.$executeRaw`DROP TRIGGER IF EXISTS fixly_test_rollback_start ON "RepairRequest"`;
      await prisma.$executeRaw`DROP FUNCTION fixly_test_rollback_start()`;
    }
  });

  await t.test("concurrent starts commit once, preserve the price and keep booking views aligned", async () => {
    const results = await Promise.all([start(booking.id), start(booking.id, provider, {}), start(booking.id)]);
    assert(results.every(result => result.status === 200));
    assert.equal(results.filter(result => !result.body.replayed).length, 1);
    const started = results[0].body.booking;
    assert.equal(started.status, "IN_PROGRESS");
    assert.equal(started.request.status, "IN_PROGRESS");
    assert(Date.parse(started.startedAt) >= Date.parse(booking.confirmedAt));
    for (const result of results) assert.deepEqual(result.body.booking, started);
    assert.deepEqual((await start(booking.id)).body, { replayed: true, booking: started });
    const persisted = await prisma.job.findUniqueOrThrow({ where: { id: booking.id }, include: { request: true, acceptedBid: true } });
    assert.equal(persisted.startedAt.toISOString(), started.startedAt);
    assert.equal(persisted.status, "IN_PROGRESS");
    assert.equal(persisted.request.status, "IN_PROGRESS");
    assert.equal(persisted.acceptedBidId, winner.id);
    assert.equal(persisted.acceptedBid.status, "ACCEPTED");
    assert.equal(persisted.acceptedBid.price.toFixed(), "2500.01");
    assert.equal((await prisma.bid.findUniqueOrThrow({ where: { id: competing.id } })).status, "REJECTED");
    for (const [role, actor] of [["customer", customer], ["provider", provider]]) {
      const path = `/${role}/bookings`;
      const read = await api(`${path}/${booking.id}`, actor);
      assert.equal(read.body.booking.status, "IN_PROGRESS");
      assert.equal(read.body.booking.startedAt, started.startedAt);
      assert.equal(read.body.booking.agreedPrice, "2500.01");
      const listed = await api(`${path}?status=IN_PROGRESS`, actor);
      assert.deepEqual(listed.body.bookings.map(row => row.id), [booking.id]);
    }
    assert.equal((await api(`/provider/bids/${winner.id}`, provider)).body.bid.statusLabel, "Job Won");
    assert.equal((await api(`/provider/bids/${competing.id}`, emptyProvider)).body.bid.statusLabel, "Job Awarded to Another Provider");
    await prisma.providerSkill.create({ data: {
      providerId: emptyProvider.id, categoryId: category.id, verificationStatus: "PENDING",
    } });
    const available = await api("/provider/requests", emptyProvider);
    assert.equal(available.status, 200);
    assert(available.body.requests.some(row => row.id === unrelated.id));
    assert(!available.body.requests.some(row => row.id === primary.id));
    assert.equal((await api(`/provider/requests/${primary.id}`, emptyProvider)).status, 404);
    assert.equal((await api(`/repair-requests/${primary.id}/cancel`, customer, "POST")).status, 409);
    assert.equal((await api(`/repair-requests/${primary.id}/offers/${competing.id}/accept`, customer, "POST")).status, 409);
    const offers = await api(`/repair-requests/${primary.id}/offers`, customer);
    assert.equal(offers.body.request.status, "IN_PROGRESS");
    assert.equal(offers.body.request.selectedBidId, winner.id);
    assert.equal((await api(`/repair-requests/${primary.id}`, customer)).body.request.status, "IN_PROGRESS");
    const [bookedConversation, losingConversation] = await Promise.all([provider, emptyProvider].map(actor =>
      prisma.conversation.create({ data: { requestId: primary.id, customerId: customer.id, providerId: actor.id } })));
    const send = (conversation, actor) => api(`/conversations/${conversation.id}/messages`, actor, "POST", false, { content: "The work has started." });
    assert.equal((await send(bookedConversation, provider)).status, 201);
    assert.equal((await send(bookedConversation, customer)).status, 201);
    assert.equal((await send(losingConversation, emptyProvider)).status, 403);
  });

  await t.test("confirmed locations persist through draft edits, submission and authorized booking details", async () => {
    const destination = {
      serviceArea: "Islamabad", detailedAddress: "Fixture building, Street 8",
      landmark: "Fixture park", latitude: 33.7, longitude: 73.05, locationSource: "MAP_PIN",
    };
    const create = input => api("/repair-requests/drafts", otherCustomer, "POST", false, {
      categoryId: category.id, description: "Replace a fixture light", ...input,
    });
    for (const invalid of [
      { latitude: 91 }, { longitude: 181 }, { latitude: "33.7" }, { longitude: null },
      { locationSource: "MANUAL" }, { locationSource: "UNKNOWN" }, { serviceArea: "Lahore" },
      { detailedAddress: "  " }, { landmark: 12 },
    ]) assert.equal((await create({ ...destination, ...invalid })).status, 400);
    const created = await create(destination);
    assert.equal(created.status, 201);
    const draftId = created.body.draft.id;
    const readPath = `/repair-requests/${draftId}`;
    const editPath = `${readPath}/location`;
    const update = (actor, data) => api(editPath, actor, "PATCH", false, data);
    assert.equal((await update(null, destination)).status, 401);
    assert.equal((await update(emptyProvider, destination)).status, 403);
    assert.equal((await update(emptyCustomer, destination)).status, 404);
    assert.equal((await update(otherCustomer, { ...destination, status: "OPEN" })).status, 400);
    const restore = await api(readPath, otherCustomer);
    assert.equal(restore.cache, "private, no-store");
    for (const [field, value] of Object.entries(destination)) assert.equal(restore.body.request[field], value);
    const manual = await update(otherCustomer, { serviceArea: "Rawalpindi", detailedAddress: "Updated fixture address" });
    assert.equal(manual.status, 200);
    assert.equal(manual.body.draft.latitude, null);
    assert.equal(manual.body.draft.longitude, null);
    assert.equal(manual.body.draft.landmark, null);
    assert.equal(manual.body.draft.locationSource, "MANUAL");
    assert.equal((await update(otherCustomer, { ...destination, locationSource: "GPS" })).status, 200);
    await prisma.requestMedia.create({ data: {
      requestId: draftId, mediaType: "PHOTO", stage: "BEFORE", fileUrl: "https://example.invalid/fixture",
    } });
    const submitted = await api(`${readPath}/submit`, otherCustomer, "POST");
    assert.equal(submitted.status, 200);
    assert.equal(submitted.body.request.locationSource, "GPS");
    assert.equal((await update(otherCustomer, destination)).status, 409);
    const discovery = await api(`/provider/requests/${draftId}`, emptyProvider);
    assert.equal(discovery.status, 200);
    assert.equal(discovery.body.request.serviceArea, "Islamabad");
    for (const key of ["detailedAddress", "landmark", "latitude", "longitude", "locationSource"]) {
      assert.equal(Object.hasOwn(discovery.body.request, key), false);
    }
    const offer = await bid(draftId, emptyProvider.id);
    const accepted = await api(`${readPath}/offers/${offer.id}/accept`, otherCustomer, "POST");
    assert.equal(accepted.status, 201);
    const jobId = accepted.body.job.id;
    const providerPath = `/provider/bookings/${jobId}`;
    assert.equal((await api(providerPath)).status, 401);
    assert.equal((await api(providerPath, otherProvider)).status, 404);
    assert.equal((await api(providerPath, otherCustomer)).status, 403);
    assert.equal((await update(otherCustomer, destination)).status, 409);
    for (const [path, actor] of [[providerPath, emptyProvider], [`/customer/bookings/${jobId}`, otherCustomer]]) {
      const assigned = await api(path, actor);
      assert.equal(assigned.status, 200);
      assert.equal(assigned.cache, "private, no-store");
      for (const [field, value] of Object.entries({ ...destination, locationSource: "GPS" })) {
        assert.equal(assigned.body.booking.request[field], value);
      }
    }
    const list = await api("/provider/bookings", emptyProvider);
    assert.equal(Object.hasOwn(list.body.bookings.find(row => row.id === jobId).request, "latitude"), false);
  });
  await t.test("journey enrollment, authorization and atomic start on PostgreSQL", async t => {
    const originalEnvironment = process.env.NODE_ENV;
    t.after(() => {
      if (originalEnvironment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalEnvironment;
      process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";
    });
    async function acceptNewBooking() {
      const repair = await request(customer.id);
      const offer = await bid(repair.id, emptyProvider.id);
      // Customer restrictions apply to bid acceptance as well as request creation.
      const selected = await api(`/repair-requests/${repair.id}/offers/${offer.id}/accept`, customer, "POST");
      assert.equal(selected.status, 201);
      return prisma.job.findUniqueOrThrow({ where: { id: selected.body.job.id } });
    }

    await prisma.user.update({ where: { id: customer.id }, data: { customerRestricted: false } });
    process.env.JOB_JOURNEY_PREVIEW_ENABLED = "true";
    process.env.NODE_ENV = "production";
    const legacy = await acceptNewBooking();
    assert.equal(legacy.journeyStage, null);
    process.env.NODE_ENV = "development";
    const enrolled = await acceptNewBooking();
    const path = `/provider/bookings/${enrolled.id}`;
    const journey = (id = enrolled.id, actor = emptyProvider, input) =>
      api(`/provider/bookings/${id}/start-journey`, actor, "POST", false, input);
    const read = () => prisma.job.findUniqueOrThrow({
      where: { id: enrolled.id }, include: { request: true, acceptedBid: true },
    });
    const initial = await read();
    assert.equal(initial.journeyStage, "CONFIRMED");
    assert.equal(initial.journeyStartedAt, null);

    await t.test("only enrolled bookings and verified assigned providers can start", async () => {
      assert.equal((await api(path, emptyProvider)).body.booking.canStartJourney, true);
      assert.equal((await journey(enrolled.id, null)).status, 401);
      assert.equal((await journey(enrolled.id, customer)).status, 403);
      const foreignStart = await journey(enrolled.id, otherProvider);
      assert.equal(foreignStart.status, 404);
      assert.deepEqual(foreignStart, await journey(randomUUID(), otherProvider));
      assert.equal((await journey("invalid")).status, 400);
      assert.equal((await journey(enrolled.id, emptyProvider, { journeyStartedAt: new Date() })).status, 400);
      assert.equal((await api(path + "/start-journey?journeyStage=ON_THE_WAY", emptyProvider, "POST")).status, 400);
      await prisma.user.update({ where: { id: emptyProvider.id }, data: { isVerified: false } });
      try {
        assert.equal((await journey()).status, 401);
      } finally {
        await prisma.user.update({ where: { id: emptyProvider.id }, data: { isVerified: true } });
      }
      assert.equal((await journey(legacy.id)).status, 409);
      assert.equal((await start(legacy.id, emptyProvider)).status, 200);
      assert.equal((await journey(legacy.id)).status, 409);
      assert.equal((await start(enrolled.id, emptyProvider)).status, 409);
      process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";
      assert.equal((await api(path, emptyProvider)).body.booking.canStartJourney, false);
      assert.equal((await journey()).status, 409);
      assert.equal((await start(enrolled.id, emptyProvider)).status, 409);
      process.env.JOB_JOURNEY_PREVIEW_ENABLED = "true";
      assert.deepEqual(await read(), initial);
    });

    await t.test("inconsistent request or accepted bid leaves the job untouched", async () => {
      await prisma.repairRequest.update({ where: { id: enrolled.requestId }, data: { status: "IN_PROGRESS" } });
      assert.equal((await journey()).status, 409);
      assert.equal((await read()).request.status, "IN_PROGRESS");
      await prisma.repairRequest.update({ where: { id: enrolled.requestId }, data: { status: "CONFIRMED" } });
      await prisma.$transaction(async tx => {
        await tx.$executeRaw`ALTER TABLE "Bid" DISABLE TRIGGER provider_commitment_bid_links`;
        await tx.bid.update({ where: { id: enrolled.acceptedBidId }, data: { providerId: otherProvider.id } });
        await tx.$executeRaw`ALTER TABLE "Bid" ENABLE TRIGGER provider_commitment_bid_links`;
      });
      assert.equal((await journey()).status, 409);
      assert.equal((await read()).acceptedBid.providerId, otherProvider.id);
      await prisma.bid.update({ where: { id: enrolled.acceptedBidId }, data: { providerId: emptyProvider.id } });
      assert.deepEqual(await read(), initial);
    });

    await t.test("deferred database failure rolls back the journey transition at commit", async () => {
      await prisma.$executeRaw`CREATE FUNCTION fixly_test_rollback_journey() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture rejects journey update'; END; $$`;
      try {
        await prisma.$executeRaw`CREATE CONSTRAINT TRIGGER fixly_test_rollback_journey
          AFTER UPDATE ON "Job" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
          WHEN (NEW."journeyStage" = 'ON_THE_WAY') EXECUTE FUNCTION fixly_test_rollback_journey()`;
        assert.equal((await journey()).status, 500);
        assert.deepEqual(await read(), initial);
      } finally {
        await prisma.$executeRaw`DROP TRIGGER IF EXISTS fixly_test_rollback_journey ON "Job"`;
        await prisma.$executeRaw`DROP FUNCTION fixly_test_rollback_journey()`;
      }
    });

    await t.test("concurrent starts produce one timestamp and preserve the confirmed repair", async () => {
      const [directStart, ...results] = await Promise.all([
        start(enrolled.id, emptyProvider), journey(), journey(enrolled.id, emptyProvider, {}), journey(),
      ]);
      assert.equal(directStart.status, 409);
      assert(results.every(result => result.status === 200));
      assert.equal(results.filter(result => !result.body.replayed).length, 1);
      const outcome = results[0].body.booking;
      assert.equal(outcome.journeyStage, "ON_THE_WAY");
      assert(Date.parse(outcome.journeyStartedAt) >= initial.confirmedAt.getTime());
      assert.equal(outcome.status, "CONFIRMED");
      assert.equal(outcome.request.status, "CONFIRMED");
      assert.equal(outcome.startedAt, null);
      for (const result of results) assert.deepEqual(result.body.booking, outcome);
      assert.deepEqual(await read(), {
        ...initial, journeyStage: "ON_THE_WAY", journeyStartedAt: new Date(outcome.journeyStartedAt),
      });
      process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";
      assert.deepEqual((await journey()).body, { replayed: true, booking: outcome });
      assert.equal((await start(enrolled.id, emptyProvider)).status, 409);
      for (const [role, actor] of [["provider", emptyProvider], ["customer", customer]]) {
        const list = `/${role}/bookings`;
        const detail = (await api(`${list}/${enrolled.id}`, actor)).body.booking;
        const listed = (await api(list + "?status=CONFIRMED", actor)).body.bookings.find(row => row.id === enrolled.id);
        for (const booking of [detail, listed]) {
          assert.equal(booking.journeyStartedAt, outcome.journeyStartedAt);
          assert.equal(booking.journeyStage, "ON_THE_WAY");
          assert.equal(booking.startedAt, null);
          assert.equal(booking.agreedPrice, "2500.01");
        }
        assert.equal(detail.canStartJourney, role === "provider" ? false : undefined);
      }
    });
  });

});
