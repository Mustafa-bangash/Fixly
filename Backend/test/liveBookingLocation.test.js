import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { io as connectSocket } from "../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js";

const databaseUrl = process.env.FIXLY_LOCATION_TEST_DATABASE_URL;
const secret = randomUUID();
if (databaseUrl) {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_location_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
}

test("validates approximate accuracy and capture freshness without a database", async () => {
  const { validLocation } = await import("../src/services/liveLocationService.js");
  const bookingId = randomUUID();
  const now = Date.now();
  const sample = { lease: randomUUID(), latitude: 33.7, longitude: 73.05, accuracy: 10_000, capturedAt: now };
  assert.equal(validLocation(bookingId, sample, now).accuracy, 10_000);
  for (const invalid of [{ accuracy: 10_001 }, { capturedAt: now - 30_001 }, { capturedAt: now + 5001 }, { longitude: 181 }]) {
    assert.throws(() => validLocation(bookingId, { ...sample, ...invalid }, now), { status: 400 });
  }
});

test("booking consent, location, invalidation and routing on PostgreSQL", {
  timeout: 15000,
  skip: !databaseUrl && "Requires a migrated disposable fixly_location_test database",
}, async t => {
  process.env.JWT_SECRET = secret;
  const { prisma } = await import("../src/config/prisma.js");
  const { createApp } = await import("../src/createApp.js");
  const { registerLiveLocationSocket } = await import("../src/services/liveLocationSocket.js");
  const { cleanBookingLocations } = await import("../src/services/liveLocationService.js");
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

  const createUser = role => prisma.user.create({ data: {
    role, email: `${randomUUID()}@example.invalid`, fullName: role, phone: randomUUID(), passwordHash: "fixture",
    isVerified: true, ...(role === "PROVIDER" && { providerProfile: { create: {} } }),
  } });
  const [customer, provider, stranger, otherProvider, category] = await Promise.all([
    createUser("CUSTOMER"), createUser("PROVIDER"), createUser("CUSTOMER"), createUser("PROVIDER"),
    prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  const confirmedAt = new Date(Date.now() - 10000);
  async function createJob(stage) {
    const request = await prisma.repairRequest.create({ data: {
      customerId: customer.id, categoryId: category.id, status: "CONFIRMED", description: "Leaking pipe",
      serviceArea: "Islamabad", detailedAddress: "Fixture address", biddingDeadline: new Date(),
      latitude: 33.72, longitude: 73.08, locationSource: "MAP_PIN",
    } });
    return prisma.$transaction(async tx => {
      const bid = await tx.bid.create({ data: {
        requestId: request.id, providerId: provider.id, price: "1200", etaMinutes: 12, status: "ACCEPTED",
      } });
      return tx.job.create({ data: { requestId: request.id, acceptedBidId: bid.id, providerId: provider.id,
        customerId: customer.id, confirmedAt, journeyStage: stage, journeyStartedAt: stage === "ON_THE_WAY" ? confirmedAt : null,
      } });
    });
  }
  const [job, pending] = await Promise.all([createJob("ON_THE_WAY"), createJob("CONFIRMED")]);
  const token = (actor, expiresIn = 120) => jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, secret, { expiresIn });
  async function request(actor, method = "GET", suffix = "", input, bookingId = job.id, expiresIn = 120) {
    const response = await fetch(`${base}/api/${actor.role.toLowerCase()}/bookings/${bookingId}/location${suffix}`, {
      method, headers: { Authorization: `Bearer ${token(actor, expiresIn)}`, "Content-Type": "application/json" },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return { status: response.status, data: await response.json() };
  }
  async function connect(actor) {
    const client = connectSocket(`${base}/booking-location`, {
      auth: { token: token(actor) }, transports: ["websocket"], forceNew: true, reconnection: false,
    });
    clients.push(client);
    await Promise.race([once(client, "connect"), once(client, "connect_error").then(([error]) => { throw error; })]);
    return client;
  }
  const lease = randomUUID();
  const grant = { enabled: true, lease, revision: null };
  const sample = (time = Date.now(), extra = {}) => ({ lease, latitude: 33.7, longitude: 73.05,
    accuracy: 8, heading: 10, speed: 8, capturedAt: time, ...extra });
  const person = (result, role) => result.data.participants.find(participant => participant.role === role);

  await t.test("rejects wrong participants, stages, sessions and client-supplied identity", async () => {
    assert.equal((await request(stranger)).status, 404);
    assert.equal((await request(stranger, "GET", "/route")).status, 404);
    assert.equal((await request(provider, "GET", "", undefined, job.id, -1)).status, 401);
    assert.deepEqual((await request(customer, "GET", "", undefined, pending.id)).data, { eligible: false, participants: [] });
    assert.equal((await request(provider, "PUT", "/sharing", grant, pending.id)).status, 409);
    assert.equal((await request(provider, "POST", "", sample())).status, 409);
    assert.equal((await request(provider, "POST", "", sample(Date.now(), { userId: customer.id }))).status, 400);
    assert.equal((await request(provider, "POST", "", sample(Date.now(), { latitude: 91 }))).status, 400);
    assert.equal((await request(provider, "POST", "", sample(Date.now(), { accuracy: -1 }))).status, 400);
    assert.equal((await request(provider, "POST", "", sample(Date.now() - 40_000))).status, 400);
    assert.equal((await request(provider, "POST", "", sample(Date.now() + 60_000))).status, 400);
  });

  let first;
  await t.test("authorized subscriptions, explicit consent, ordered writes, read isolation and reconnect", async () => {
    const viewer = await connect(customer);
    const outsider = await connect(stranger);
    assert.deepEqual(await outsider.timeout(1000).emitWithAck("location:subscribe", job.id), { ok: false, status: 404 });
    assert.deepEqual(await viewer.timeout(1000).emitWithAck("location:subscribe", job.id), { ok: true });
    let leaked = false;
    outsider.on("location:changed", () => { leaked = true; });
    const changed = once(viewer, "location:changed");
    assert.equal((await request(provider, "PUT", "/sharing", grant)).status, 200);
    assert.deepEqual((await changed)[0], { bookingId: job.id });
    assert.equal(leaked, false);
    first = Date.now();
    const before = once(viewer, "location:changed");
    const concurrent = await Promise.all([
      request(provider, "POST", "", sample(first)),
      request(provider, "POST", "", sample(first)),
    ]);
    assert.deepEqual(concurrent.map(item => item.data.accepted).sort(), [false, true]);
    assert.deepEqual((await before)[0], { bookingId: job.id });
    assert.equal((await request(provider, "POST", "", sample(first - 1))).data.accepted, false);
    assert.equal((await request(provider, "POST", "", sample(first + 1))).status, 429);
    const fresh = person(await request(customer), "PROVIDER");
    assert.equal(fresh.userId, provider.id);
    assert.equal(fresh.position.latitude, 33.7);
    assert.equal(fresh.position.capturedAt, first);
    assert.equal(typeof fresh.position.receivedAt, "string");
    assert.equal(fresh.sharingUntil, Date.parse(fresh.position.receivedAt) + 90_000);
    assert.equal(fresh.sharingRevision, undefined);
    viewer.disconnect();
    const reconnected = await connect(customer);
    assert.deepEqual(await reconnected.timeout(1000).emitWithAck("location:subscribe", job.id), { ok: true });
    assert.equal(person(await request(customer), "PROVIDER").position.capturedAt, first);
    assert.equal((await request(provider, "POST", "", sample(Date.now(), { lease: randomUUID() }))).status, 409);
    const customerLease = randomUUID();
    assert.equal((await request(customer, "PUT", "/sharing", { enabled: true, lease: customerLease, revision: null })).status, 200);
    assert.equal((await request(customer, "POST", "", sample(Date.now(), { lease: customerLease, latitude: 33.74 }))).status, 200);
    const shared = await request(provider);
    assert.equal(person(shared, "CUSTOMER").position.latitude, 33.74);
    assert.deepEqual(shared.data.destination, { latitude: 33.72, longitude: 73.08 });
  });

  await t.test("road route uses server coordinates, validates response, and falls back on outage", async () => {
    let requested;
    let bad = false;
    const osrm = createServer((req, res) => {
      requested = req.url;
      res.end(JSON.stringify({ code: "Ok", routes: [{
        geometry: { type: "LineString", coordinates: [[73.05, 33.7], [73.08, 33.72]] },
        distance: bad ? -1 : 2500, duration: 480,
      }] }));
    });
    osrm.listen(0, "127.0.0.1");
    await once(osrm, "listening");
    t.after(() => new Promise(resolve => osrm.close(resolve)));
    const endpoint = `http://127.0.0.1:${osrm.address().port}`;
    process.env.BOOKING_OSRM_URL = endpoint;
    t.after(() => { delete process.env.BOOKING_OSRM_URL; });
    const result = await request(customer, "GET", "/route");
    assert.equal(result.data.route.distanceMetres, 2500);
    assert.equal(result.data.route.durationSeconds, 480);
    assert.match(requested, /73\.05,33\.7;73\.08,33\.72/);
    assert.equal((await request(customer, "GET", "/route?origin=33,73")).status, 400);
    const { requestRoadRoute } = await import("../src/services/bookingRouting.js");
    const origin = { latitude: 33.7, longitude: 73.05 };
    bad = true;
    assert.equal(await requestRoadRoute(endpoint, origin, origin), null);
    assert.equal(await requestRoadRoute(endpoint, origin, origin, async (_url, { signal }) => {
      assert(signal instanceof AbortSignal);
      throw new DOMException("request timed out", "TimeoutError");
    }), null);
    delete process.env.BOOKING_OSRM_URL;
    assert.deepEqual((await request(customer, "GET", "/route")).data, { route: null });
  });

  await t.test("authorized customer receives an approximate provider fix, with no route or ETA", async () => {
    const approximateJob = await createJob("ON_THE_WAY");
    const viewer = await connect(customer);
    assert.deepEqual(await viewer.timeout(1000).emitWithAck("location:subscribe", approximateJob.id), { ok: true });
    const granted = once(viewer, "location:changed");
    assert.equal((await request(provider, "PUT", "/sharing", grant, approximateJob.id)).status, 200);
    await granted;
    assert.equal((await request(provider, "POST", "", sample(Date.now(), { accuracy: 10001 }), approximateJob.id)).status, 400);
    const changed = once(viewer, "location:changed");
    const capturedAt = Date.now();
    const posted = await request(provider, "POST", "", sample(capturedAt, { accuracy: 6800 }), approximateJob.id);
    assert.deepEqual(posted.data, { accepted: true, changed: true });
    assert.deepEqual((await changed)[0], { bookingId: approximateJob.id });
    const shared = person(await request(customer, "GET", "", undefined, approximateJob.id), "PROVIDER");
    assert.equal(shared.position.accuracy, 6800);
    assert.equal(shared.position.capturedAt, capturedAt);
    const previousOsrm = process.env.BOOKING_OSRM_URL;
    let routed = false;
    const osrm = createServer((_req, res) => { routed = true; res.writeHead(500).end(); });
    osrm.listen(0, "127.0.0.1");
    await once(osrm, "listening");
    process.env.BOOKING_OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;
    try {
      assert.deepEqual((await request(customer, "GET", "/route", undefined, approximateJob.id)).data, { route: null });
      assert.equal(routed, false);
    } finally {
      if (previousOsrm === undefined) delete process.env.BOOKING_OSRM_URL;
      else process.env.BOOKING_OSRM_URL = previousOsrm;
      await new Promise(resolve => osrm.close(resolve));
    }
  });

  async function bookingApi(actor, id, action = "", input, role = actor.role.toLowerCase()) {
    const response = await fetch(`${base}/api/${role}/bookings/${id}${action}`, {
      method: action ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token(actor)}`, "Content-Type": "application/json" },
      body: input === undefined ? undefined : JSON.stringify(input),
    });
    return { status: response.status, data: await response.json() };
  }

  await t.test("arrival is atomic, manually confirmed and scoped to participants", async () => {
    const { id } = await createJob("ON_THE_WAY");
    const viewer = await connect(customer);
    const technician = await connect(provider);
    const outsider = await connect(stranger);
    for (const socket of [viewer, technician]) {
      assert.deepEqual(await socket.timeout(1000).emitWithAck("journey:subscribe", id), { ok: true });
    }
    assert.deepEqual(await outsider.timeout(1000).emitWithAck("journey:subscribe", id), { ok: false, status: 404 });
    assert.equal((await bookingApi(customer, id, "/arrival", {}, "provider")).status, 403);
    assert.equal((await bookingApi(otherProvider, id, "/arrival", {})).status, 404);
    assert.equal((await bookingApi(otherProvider, id, "/start", {})).status, 404);
    assert.equal((await bookingApi(provider, pending.id, "/arrival", {})).status, 409);
    assert.equal((await bookingApi(provider, id, "/arrival", { arrivedAt: confirmedAt })).status, 400);
    assert.equal((await bookingApi(customer, id, "/identity", { decision: "CONFIRMED" })).status, 409);
    assert.equal((await bookingApi(provider, id, "/start", {})).status, 409);

    for (const actor of [customer, provider]) {
      assert.equal((await request(actor, "PUT", "/sharing", grant, id)).status, 200);
      assert.equal((await request(actor, "POST", "", sample(), id)).status, 200);
    }
    const changed = Promise.all([once(viewer, "journey:changed"), once(technician, "journey:changed")]);
    const results = await Promise.all([
      bookingApi(provider, id, "/arrival", {}),
      bookingApi(provider, id, "/arrival", {}),
      request(customer, "POST", "", sample(), id),
    ]);
    assert.deepEqual(await changed, [[{ bookingId: id }], [{ bookingId: id }]]);
    assert.deepEqual(results.slice(0, 2).map(result => result.status), [200, 200]);
    assert.deepEqual(results.slice(0, 2).map(result => result.data.replayed).sort(), [false, true]);
    const arrival = results[0].data.booking;
    assert.equal(arrival.arrivedAt, results[1].data.booking.arrivedAt);
    assert(Date.parse(arrival.arrivedAt) >= +confirmedAt);
    assert.equal(arrival.journeyStage, "ARRIVED");
    assert.equal(arrival.status, "CONFIRMED");
    assert.equal(arrival.request.status, "CONFIRMED");
    assert.equal(arrival.startedAt, null);
    assert.equal(await prisma.bookingLiveLocation.count({ where: { jobId: id } }), 0);
    assert.deepEqual((await request(customer, "GET", "", undefined, id)).data, { eligible: false, participants: [] });
    assert.equal((await request(customer, "POST", "", sample(), id)).status, 409);
    assert.equal((await request(provider, "PUT", "/sharing", grant, id)).status, 409);
    assert.equal((await request(customer, "GET", "/route", undefined, id)).status, 409);
    assert.equal((await bookingApi(provider, id, "/start", {})).status, 409);

    const detail = (await bookingApi(customer, id)).data.booking;
    assert.equal(detail.arrivedAt, arrival.arrivedAt);
    assert.deepEqual(detail.provider, {
      id: provider.id, fullName: provider.fullName, profilePhotoUrl: null, administrativelyVerified: false,
      rating: { average: null, count: 0 },
    });
    await prisma.providerProfile.update({ where: { userId: provider.id }, data: { isVerified: true } });
    await prisma.user.update({ where: { id: provider.id }, data: { profilePhotoUrl: "https://example.invalid/photo" } });
    const approved = (await bookingApi(customer, id)).data.booking.provider;
    assert.equal(approved.administrativelyVerified, true);
    assert.equal(approved.profilePhotoUrl, "https://example.invalid/photo");

    const decision = { decision: "CONFIRMED" };
    assert.equal((await bookingApi(provider, id, "/identity", decision, "customer")).status, 403);
    assert.equal((await bookingApi(stranger, id, "/identity", decision)).status, 404);
    const identityChanged = once(technician, "journey:changed");
    const confirmed = await bookingApi(customer, id, "/identity", decision);
    assert.deepEqual(await identityChanged, [{ bookingId: id }]);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.booking.identityDecision, "CONFIRMED");
    assert.equal(confirmed.data.booking.startedAt, null);
    assert.equal(confirmed.data.booking.request.status, "CONFIRMED");
    const replay = await bookingApi(customer, id, "/identity", decision);
    assert.equal(replay.data.replayed, true);
    assert.equal(replay.data.booking.identityDecidedAt, confirmed.data.booking.identityDecidedAt);
    const started = await bookingApi(provider, id, "/start", {});
    assert.equal(started.status, 409);
    assert.match(started.data.message, /before-repair/);
    assert.equal((await bookingApi(provider, id)).data.booking.status, "CONFIRMED");
  });

  await t.test("a route already waiting on OSRM is rejected if arrival commits first", async () => {
    const { id } = await createJob("ON_THE_WAY");
    const started = Promise.withResolvers();
    const finish = Promise.withResolvers();
    const osrm = createServer(async (_req, res) => {
      started.resolve();
      await finish.promise;
      res.end(JSON.stringify({ code: "Ok", routes: [{
        distance: 2500, duration: 480,
        geometry: { type: "LineString", coordinates: [[73.05, 33.7], [73.08, 33.72]] },
      }] }));
    });
    osrm.listen(0, "127.0.0.1");
    await once(osrm, "listening");
    const previousUrl = process.env.BOOKING_OSRM_URL;
    process.env.BOOKING_OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;
    try {
      assert.equal((await request(provider, "PUT", "/sharing", grant, id)).status, 200);
      assert.equal((await request(provider, "POST", "", sample(), id)).status, 200);
      const route = request(customer, "GET", "/route", undefined, id);
      await started.promise;
      assert.equal((await bookingApi(provider, id, "/arrival")).status, 200);
      finish.resolve();
      assert.equal((await route).status, 409);
    } finally {
      finish.resolve();
      await new Promise(resolve => osrm.close(resolve));
      if (previousUrl === undefined) delete process.env.BOOKING_OSRM_URL;
      else process.env.BOOKING_OSRM_URL = previousUrl;
    }
  });

  await t.test("mismatch is immutable, private and blocks repair start", async () => {
    const { id } = await createJob("ON_THE_WAY");
    assert.equal((await bookingApi(provider, id, "/arrival")).status, 200);
    assert.equal((await bookingApi(customer, id, "/identity", { decision: "MISMATCH", reason: " " })).status, 400);
    const mismatch = { decision: "MISMATCH", reason: "Different person", description: "Private observation" };
    const results = await Promise.all([
      bookingApi(customer, id, "/identity", mismatch),
      bookingApi(customer, id, "/identity", mismatch),
    ]);
    assert.deepEqual(results.map(result => result.status), [200, 200]);
    assert.deepEqual(results.map(result => result.data.replayed).sort(), [false, true]);
    const report = await prisma.dispute.findUniqueOrThrow({
      where: { jobId_kind: { jobId: id, kind: "PROVIDER_IDENTITY_MISMATCH" } },
    });
    assert.equal(report.raisedById, customer.id);
    assert.equal(report.status, "OPEN");
    assert.equal(report.reason, mismatch.reason);
    assert.equal(report.description, mismatch.description);
    assert.equal(report.createdAt.toISOString(), results[0].data.booking.identityDecidedAt);
    assert.equal((await bookingApi(customer, id, "/identity", { ...mismatch, reason: "Changed" })).status, 409);
    assert.equal((await bookingApi(customer, id, "/identity", { decision: "CONFIRMED" })).status, 409);
    assert.equal((await bookingApi(provider, id, "/start", {})).status, 409);
    const detail = (await bookingApi(provider, id)).data.booking;
    assert.equal(detail.identityDecision, "MISMATCH");
    assert.equal(detail.status, "CONFIRMED");
    assert.equal(detail.request.status, "CONFIRMED");
    assert(!JSON.stringify(detail).includes(mismatch.description));
    assert(!JSON.stringify(detail).includes(mismatch.reason));

    const contested = await createJob("ON_THE_WAY");
    await bookingApi(provider, contested.id, "/arrival");
    const concurrent = await Promise.all([
      bookingApi(customer, contested.id, "/identity", mismatch),
      bookingApi(customer, contested.id, "/identity", { decision: "CONFIRMED" }),
    ]);
    assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
    assert.equal(await prisma.dispute.count({ where: { jobId: contested.id } }), Number(concurrent[0].status === 200));
  });

  await t.test("stop revokes before publication, delayed writes cannot revive, and expired coordinates are removed", async () => {
    assert.equal((await request(provider, "PUT", "/sharing", { enabled: false, lease })).status, 200);
    assert.equal(person(await request(customer), "PROVIDER").position, null);
    assert.equal((await request(provider, "POST", "", sample())).status, 409);
    assert.equal((await request(provider, "PUT", "/sharing", grant)).status, 409);
    assert.equal((await request(provider, "PUT", "/sharing", { ...grant, lease: randomUUID() })).status, 409);
    const replacement = randomUUID();
    const revision = person(await request(provider), "PROVIDER").sharingRevision;
    const simultaneous = await Promise.all([
      request(provider, "PUT", "/sharing", { enabled: true, lease: replacement, revision }),
      request(provider, "PUT", "/sharing", { enabled: true, lease: randomUUID(), revision }),
    ]);
    assert.deepEqual(simultaneous.map(operation => operation.status).sort(), [200, 409]);
    const delayedOldStop = await request(provider, "PUT", "/sharing", { enabled: false, lease });
    assert.equal(delayedOldStop.data.changed, false);
    assert.equal(person(await request(customer), "PROVIDER").sharing, true);
    assert.equal((await request(provider, "PUT", "/sharing", { enabled: false, lease: null })).status, 200);
    assert.equal(person(await request(customer), "PROVIDER").sharing, false);
    await prisma.$executeRaw`UPDATE "BookingLiveLocation" SET "receivedAt" = ${new Date(Date.now() - 65_000)},
      position = jsonb_set(position, '{capturedAt}', to_jsonb(${Date.now() - 65_000}::bigint))
      WHERE "jobId" = ${job.id} AND role = 'CUSTOMER'`;
    assert.equal(person(await request(provider), "CUSTOMER").position, null);
    await cleanBookingLocations();
    const [row] = await prisma.$queryRaw`SELECT position FROM "BookingLiveLocation" WHERE "jobId" = ${job.id} AND role = 'CUSTOMER'`;
    assert.equal(row.position, null);
    await prisma.user.update({ where: { id: customer.id }, data: { customerSuspended: true } });
    assert.equal((await request(customer)).status, 401);
    assert.equal((await request(provider)).data.eligible, false);
    await prisma.user.update({ where: { id: customer.id }, data: { customerSuspended: false, tokenVersion: { increment: 1 } } });
    assert.equal((await request(customer)).status, 401);
    await prisma.job.update({ where: { id: job.id }, data: { status: "DISPUTED" } });
    assert.deepEqual((await request(provider)).data, { eligible: false, participants: [] });
  });
});
