import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;

test("Cash payments over HTTP and real PostgreSQL", {
  skip: !databaseUrl && "Requires a migrated disposable fixly_booking_test database",
  timeout: 30_000,
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_booking_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import("../src/config/prisma.js");
  const { createApp } = await import("../src/createApp.js");
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  });

  const user = role => prisma.user.create({ data: {
    role, email: `${randomUUID()}@example.invalid`, fullName: "Private fixture name", phone: randomUUID(),
    passwordHash: "fixture", isVerified: true,
    ...(role === "PROVIDER" && { providerProfile: { create: {} } }),
  } });
  const [customer, outsider, provider, otherProvider, category] = await Promise.all([
    user("CUSTOMER"), user("CUSTOMER"), user("PROVIDER"), user("PROVIDER"),
    prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  const happened = new Date(Date.now() - 60_000);
  async function booking({ status = "COMPLETED", owner = customer, assigned = provider, outcome } = {}) {
    const request = await prisma.repairRequest.create({ data: {
      status, customerId: owner.id, categoryId: category.id, description: "Private repair description",
      detailedAddress: "Private exact address", serviceArea: "Islamabad", biddingDeadline: new Date(),
    } });
    return prisma.$transaction(async tx => {
      const bid = await tx.bid.create({ data: {
        requestId: request.id, providerId: assigned.id, price: "1000", status: "ACCEPTED",
      } });
      return tx.job.create({ data: {
        requestId: request.id, customerId: owner.id, providerId: assigned.id, acceptedBidId: bid.id,
        status, confirmedAt: happened, completedAt: status === "COMPLETED" ? happened : null,
        ...(status === "IN_PROGRESS" && { startedAt: happened }),
        ...(outcome && { serviceOutcome: outcome, outcomeReportedAt: happened }),
      } });
    });
  }
  async function api(path, actor, body, key = randomUUID()) {
    const headers = actor ? { Authorization: `Bearer ${jwt.sign(
      { id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET)}` } : {};
    if (body !== undefined) {
      if (!(body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(body);
      }
      if (key) headers["Idempotency-Key"] = key;
    }
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`,
      { method: body === undefined ? "GET" : "POST", headers, body });
    return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
  }
  const job = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
  const path = actor => `/${actor.role.toLowerCase()}/bookings/${job.id}/payment`;
  const change = (actor, version, action, fields = {}) => api(path(actor), actor, { version, action, ...fields });
  const premature = await booking({ status: "IN_PROGRESS" });
  assert.equal((await api(`/customer/bookings/${premature.id}/payment`, customer)).status, 409);
  assert.equal((await api(path(customer), null)).status, 401);
  assert.equal((await api(path(customer), provider)).status, 403);
  for (const actor of [outsider, otherProvider]) {
    assert.equal((await api(path(actor), actor)).status, 404);
    assert.equal((await change(actor, 0, "confirm", { amount: "1000" })).status, 404);
  }
  const initial = (await api(path(customer), customer)).body.payment;
  assert.equal(initial.amount, "1000");
  assert.equal(initial.status, "Not Paid");
  for (const amount of [-1, "1.234", "-1", "1e2"]) {
    assert.equal((await change(customer, 0, "propose", { reason: "Invalid", amount })).status, 400);
  }
  assert.equal((await change(customer, 0, "confirm", { amount: "999" })).status, 409);
  const proposal = { amount: "999.99", reason: "Discount" };
  assert.equal((await change(customer, 0, "propose", proposal)).status, 200);
  assert.equal((await change(customer, 0, "propose", proposal)).body.replayed, true);
  assert.equal((await change(provider, 1, "propose", proposal)).status, 409);
  assert.equal((await change(customer, 1, "accept")).status, 409);
  assert.equal((await change(provider, 1, "confirm", { amount: "1000" })).status, 409);
  assert.equal((await change(provider, 1, "reject")).body.payment.amount, "1000");
  assert.equal((await change(provider, 2, "propose", { amount: "1000.01", reason: "Part cost" })).status, 200);
  const decisions = await Promise.all(["accept", "reject"].map(action => change(customer, 3, action)));
  assert.deepEqual(decisions.map(x => x.status).sort(), [200, 409]);
  assert.equal(decisions.find(x => x.status === 200).body.payment.amount, decisions[0].status === 200 ? "1000.01" : "1000");
  assert.equal((await change(provider, 4, "propose", { amount: "0.00", reason: "Waived charge" })).status, 200);
  assert.equal((await change(customer, 5, "accept")).body.payment.amount, "0");
  assert.equal((await change(provider, 6, "dispute", { reason: "Please investigate" })).status, 200);
  assert.equal(await prisma.dispute.count({ where: { jobId: job.id, raisedById: provider.id, kind: "PROVIDER_PAYMENT_CONCERN" } }), 1);
  const disagreements = await api("/case-notifications", customer);
  assert.equal(disagreements.body.notifications.filter(n => n.paymentConcern && n.eventKind === "DISPUTE_OPENED").length, 1);
  assert.equal((await api("/customer/alerts/read-all", customer, {})).status, 200);
  assert.equal((await api("/case-notifications", customer)).body.unreadCount, 0);
  assert.equal((await api("/case-notifications", provider)).body.unreadCount, 1);
  const confirmation = await change(customer, 7, "confirm", { amount: "0" });
  assert.equal(confirmation.body.payment.status, "Not Paid");
  assert.equal((await change(provider, 8, "propose", proposal)).status, 409);
  await prisma.repairEvidence.create({ data: {
    jobId: job.id, stage: "AFTER", state: "FINALIZED", submissionKey: randomUUID(), payloadHash: "a".repeat(64),
    description: "Fixture", formats: ["jpg"], createdAt: happened, finalizedAt: happened,
  } });
  const customerPath = `/customer/bookings/${job.id}`;
  assert.equal((await api(customerPath + "/confirm-completion", customer, {})).status, 200);
  assert.equal((await api(customerPath + "/review", customer)).body.eligible, true);
  const settled = await change(provider, 8, "confirm", { amount: "0.00" });
  assert.equal(settled.body.payment.status, "Paid");
  assert.equal(settled.body.paymentConcernOpen, true);
  assert.equal(settled.body.paymentSettled, false);
  assert.equal((await change(provider, 8, "confirm", { amount: "0" })).body.replayed, true);
  assert.equal((await change(provider, 9, "propose", proposal)).status, 409);
  const persisted = (await api(path(customer), customer)).body.payment;
  assert.deepEqual(persisted, settled.body.payment);
  assert.deepEqual(persisted.confirmations, ["CUSTOMER", "PROVIDER"]);
  assert.equal(persisted.originalAmount, "1000");
  assert.equal(await prisma.commission.count({ where: { payment: { jobId: job.id } } }), 0);
  const full = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
  for (const [version, actor] of [provider, customer].entries()) {
    const response = await api(`/${actor.role.toLowerCase()}/bookings/${full.id}/payment`, actor,
      { version, action: "confirm", amount: "1000.00" });
    assert.equal(response.body.payment.status, version ? "Paid" : "Not Paid");
  }
  assert.equal((await api(`/provider/bookings/${full.id}/payment`, provider)).body.paymentSettled, true);
  const historical = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
  const legacy = await prisma.payment.create({ data: {
    jobId: historical.id, amount: "750.80", method: "CASH", status: "PAID", paidAt: happened,
  } });
  const historicalPath = `/customer/bookings/${historical.id}/payment`;
  const historicalRead = (await api(historicalPath, customer)).body.payment;
  assert.equal(historicalRead.managed, false);
  assert.equal(historicalRead.status, "Paid");
  assert.deepEqual(historicalRead.confirmations, []);
  assert.equal((await api(historicalPath, customer, { version: 0, action: "propose", ...proposal })).status, 409);
  assert.deepEqual(await prisma.payment.findUnique({ where: { id: legacy.id } }), legacy);
  await t.test("provider earnings scope, exact totals, revisions, filters and pagination", async () => {
    const endpoint = "/provider/bookings/earnings";
    assert.equal((await api(endpoint, null)).status, 401);
    assert.equal((await api(endpoint, customer)).status, 403);
    assert.equal((await api(endpoint, otherProvider)).body.total, 0);
    let response = await api(endpoint, provider);
    assert.equal(response.status, 200);
    assert.equal(response.body.summary.total, "1000.00");
    assert.equal(response.body.summary.monthly, "1000.00");
    assert.equal(response.body.payments.find(row => row.bookingId === job.id).status, "disputed");
    assert.equal(response.body.payments.find(row => row.bookingId === historical.id).status, "historical");
    const revised = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
    const revise = (actor, version, action, fields = {}) => api(
      `/${actor.role.toLowerCase()}/bookings/${revised.id}/payment`, actor, { version, action, ...fields });
    await revise(provider, 0, "propose", { amount: "1234.56", reason: "Parts" });
    response = await api(endpoint + "?status=pending", provider);
    assert.equal(response.body.summary.pending, "1000.00");
    assert.equal(response.body.payments[0].amount, "1000.00");
    await revise(customer, 1, "accept");
    await revise(provider, 2, "confirm", { amount: "1234.56" });
    assert.equal((await api(endpoint, provider)).body.summary.total, "1000.00");
    await revise(customer, 3, "confirm", { amount: "1234.56" });
    assert.equal((await api(endpoint, provider)).body.summary.total, "2234.56");
    const zero = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
    await prisma.payment.create({ data: { jobId: zero.id, amount: "0", method: "CASH", cashManaged: true,
      status: "PAID", paidAt: happened, actions: { create: [
        { version: 0, role: "CUSTOMER", action: "confirm", amount: "0" },
        { version: 1, role: "PROVIDER", action: "confirm", amount: "0" },
      ] } } });
    assert.equal((await api(endpoint + "?status=confirmed", provider)).body.total, 3);
    assert.equal((await api(endpoint + "?from=2000-01-01&to=2000-01-02", provider)).body.total, 0);
    for (const query of ["page=0", "status=paid", "from=invalid", "from=2026-02-30", "from=2026-12-10&to=2026-01-01", "providerId=other"]) {
      assert.equal((await api(endpoint + "?" + query, provider)).status, 400);
    }
    const boundaryBookings = [];
    for (const instant of ["2026-11-30T18:59:59.999Z", "2026-11-30T19:00:00.000Z",
      "2026-12-01T18:59:59.999Z", "2026-12-01T19:00:00.000Z"]) {
      const boundary = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
      await prisma.job.update({ where: { id: boundary.id }, data: { confirmedAt: new Date(Date.parse(instant) - 120000), startedAt: new Date(Date.parse(instant) - 60000), outcomeReportedAt: new Date(instant) } });
      boundaryBookings.push(boundary.id);
    }
    const localDay = (await api(endpoint + "?from=2026-12-01&to=2026-12-01", provider)).body;
    assert.deepEqual(localDay.payments.map(row => row.bookingId).sort(), boundaryBookings.slice(1, 3).sort());
    for (let index = 0; index < 21; index++) await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
    const first = (await api(endpoint, provider)).body;
    const second = (await api(endpoint + "?page=2", provider)).body;
    assert.equal(first.payments.length, 20);
    assert.equal(second.payments.length, first.total - 20);
    assert.equal(new Set([...first.payments, ...second.payments].map(row => row.bookingId)).size, first.total);
    await revise(provider, 4, "dispute", { reason: "Concern after settlement" });
    assert.equal((await api(endpoint, provider)).body.summary.total, "1000.00");
  });

});
