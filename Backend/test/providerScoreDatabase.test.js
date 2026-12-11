import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import jwt from "jsonwebtoken";
import { providerScoreAggregates } from "../src/services/providerScoreService.js";

const url = process.env.FIXLY_SCORE_TEST_DATABASE_URL;
test("provider scores on migrated real PostgreSQL and authorized HTTP", {
  skip: !url && "Requires disposable fixly_score_test database", timeout: 30000,
}, async t => {
  assert.match(new URL(url).pathname, /^\/fixly_score_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import("../src/config/prisma.js");
  const { createApp } = await import("../src/createApp.js");
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await prisma.$disconnect(); });
  const user = role => prisma.user.create({ data: { role, email: `${randomUUID()}@example.invalid`,
    fullName: "Score fixture", phone: randomUUID(), passwordHash: "fixture", isVerified: true,
    ...(role === "PROVIDER" && { providerProfile: { create: {} } }) } });
  const customer = await user("CUSTOMER"), provider = await user("PROVIDER"), other = await user("PROVIDER");
  const category = await prisma.serviceCategory.create({ data: { name: randomUUID() } });
  const now = new Date();
  async function booking(outcome, status = "COMPLETED", reported = true) {
    return prisma.$transaction(async tx => {
    const request = await tx.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
      description: "Score fixture", detailedAddress: "Fixture address", serviceArea: "Islamabad", status: status === "DISPUTED" ? "IN_PROGRESS" : status,
      biddingDeadline: now } });
    const bid = await tx.bid.create({ data: { requestId: request.id, providerId: provider.id, status: "ACCEPTED", price: 1000 } });
    return tx.job.create({ data: { requestId: request.id, acceptedBidId: bid.id, customerId: customer.id,
      providerId: provider.id, status, completedAt: status === "COMPLETED" ? now : null,
      startedAt: outcome ? now : null,
      serviceOutcome: outcome, outcomeReportedAt: outcome && reported ? now : null } });
    });
  }
  const jobs = [];
  for (const outcome of ["RESOLVED", "RESOLVED", "PARTIALLY_RESOLVED", "PARTIALLY_RESOLVED"]) jobs.push(await booking(outcome));
  for (const job of jobs.slice(0, 3)) await prisma.rating.create({ data: { jobId: job.id, customerId: customer.id,
    providerId: provider.id, stars: 4, publishedAt: now, submissionKey: randomUUID(), payloadHash: "a".repeat(64) } });
  const score = async () => (await providerScoreAggregates(prisma, [provider.id, other.id])).get(provider.id);
  assert.equal((await score()).score, null);
  await booking(null); // Historical completion counts publicly, but has no outcome credit.
  await booking("RESOLVED", "IN_PROGRESS"); // Provider report alone is not confirmation.
  await assert.rejects(booking("RESOLVED", "COMPLETED", false)); // DB rejects unrecorded outcomes.
  const disputed = await booking(null, "DISPUTED");
  await prisma.dispute.create({ data: { jobId: disputed.id, raisedById: customer.id, reason: "Unresolved concern" } });
  assert.equal((await score()).eligibility.completedJobsWithOutcomes.current, 4);
  const warranty = await prisma.warranty.create({ data: { jobId: jobs[0].id, issuedAt: now,
    expiresAt: new Date(+now + 86400000) } });
  const claim = await prisma.warrantyClaim.create({ data: { warrantyId: warranty.id,
    customerId: customer.id, description: "Revisit fixture", status: "APPROVED" } });
  const appointment = await prisma.warrantyRevisitProposal.create({ data: { claimId: claim.id,
    proposerId: customer.id, proposerRole: "CUSTOMER", appointmentAt: new Date(+now + 3600000),
    status: "CONFIRMED", createdAt: now, respondedAt: now, responderId: provider.id } });
  await prisma.warrantyRepairJourney.create({ data: { claimId: claim.id, appointmentId: appointment.id,
    stage: "COMPLETED", journeyStartedAt: now, arrivedAt: now, identityDecidedAt: now, startedAt: now,
    serviceOutcome: "RESOLVED", outcomeReportedAt: now, completedAt: now } });
  // A completed warranty revisit cannot make a four-job provider eligible.
  assert.equal((await score()).score, null);
  assert.equal((await score()).metrics.outcomeJobCount, 4);
  const fifth = await booking("UNRESOLVED");
  assert.equal((await score()).score, 72.5);
  assert.equal((await score()).completedJobCount, 6);
  // Unpublished ratings never change the average or threshold.
  await prisma.rating.create({ data: { jobId: fifth.id, customerId: customer.id, providerId: provider.id, stars: 1 } });
  assert.equal((await score()).rating.count, 3);
  // Cancellation and unverified complaint data carry no inferred provider fault.
  await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
    description: "Customer cancelled", detailedAddress: "Fixture", serviceArea: "Islamabad",
    biddingDeadline: now, status: "CANCELLED" } });
  await prisma.complaint.create({ data: { complainantId: customer.id, reportedUserId: provider.id,
    requestId: fifth.requestId, providerId: provider.id, interactionKey: `REQUEST_PROVIDER:${fifth.requestId}:${provider.id}`,
    contextType: "BOOKING", sourceId: fifth.id, category: "OTHER", description: "Unverified fixture",
    snapshot: {}, submissionKey: randomUUID(), payloadHash: "a".repeat(64) } });
  assert.equal((await score()).score, 72.5);
  const api = async (path, actor) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { headers: actor ? {
      Authorization: `Bearer ${jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET)}`,
    } : {} });
    return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
  };
  const path = `/providers/${provider.id}/score`;
  assert.equal((await api(path)).status, 401);
  assert.equal((await api(path, provider)).status, 403);
  assert.equal((await api("/provider/score", customer)).status, 403);
  assert.equal((await api("/providers/invalid/score", customer)).status, 400);
  assert.equal((await api(`/providers/${randomUUID()}/score`, customer)).status, 404);
  assert.equal((await api(path + "?providerId=spoof", customer)).status, 400);
  const publicRead = await api(path, customer);
  assert.equal(publicRead.status, 200);
  assert.equal(publicRead.cache, "private, no-store");
  assert.equal(publicRead.body.score, 72.5);
  for (const field of ["metrics", "weights", "eligibility"]) assert.equal(Object.hasOwn(publicRead.body, field), false);
  assert.equal((await api("/provider/score", provider)).body.metrics.outcomePercent, 60);
  assert.equal((await api("/provider/score", other)).body.score, null);
  await prisma.rating.update({ where: { jobId: jobs[0].id }, data: { stars: 5 } });
  assert.equal((await api(path, customer)).body.score, 76.67);
  await booking("RESOLVED");
  assert.equal((await api(path, customer)).body.score, 79.17);
  let queries = 0;
  const counted = Object.fromEntries(["job", "rating"].map(model => [model, { groupBy: async args => {
    queries++;
    return prisma[model].groupBy(args);
  } }]));
  const batch = await providerScoreAggregates(counted, [provider.id, other.id, provider.id]);
  assert.equal(queries, 3);
  assert.equal(batch.size, 2);
  assert.equal(batch.get(provider.id).score, 79.17);
  assert.equal(batch.get(other.id).rating.count, 0);
  const offersRead = await api(`/repair-requests/${fifth.requestId}/offers`, customer);
  assert.equal(offersRead.status, 200);
  assert.equal(offersRead.body.offers[0].provider.performance.score, 79.17);
  assert.deepEqual(offersRead.body.offers[0].provider.performance, (await api(path, customer)).body);
  assert.equal(offersRead.body.offers[0].provider.completedJobsCount, batch.get(provider.id).completedJobCount);
  const privateRead = await api('/provider/score', provider);
  assert.equal(privateRead.status, 200);
  assert.equal(privateRead.cache, 'private, no-store');
  const publicFields = ['status', 'label', 'score', 'rating', 'completedJobCount'];
  const projection = Object.fromEntries(publicFields.map(key => [key, privateRead.body[key]]));
  assert.deepEqual(projection, offersRead.body.offers[0].provider.performance);
  assert.deepEqual(projection, (await api(path, customer)).body);
  assert.deepEqual(privateRead.body.weights, { ratings: 0.625, outcomes: 0.375, completionRate: 0 });
  assert.equal(privateRead.body.metrics.completionRate, null);
  assert.equal(privateRead.body.eligibility.completedJobsWithOutcomes.current, 6);
  assert.equal(privateRead.body.eligibility.completedJobsWithOutcomes.required, 5);
  assert.equal(privateRead.body.eligibility.validRatings.current, 3);
  assert.equal(privateRead.body.eligibility.validRatings.required, 3);
  assert.equal((await api('/provider/score')).status, 401);
  assert.equal((await api(`/provider/score?providerId=${other.id}`, provider)).status, 400);
  const otherRead = await api('/provider/score', other);
  assert.equal(otherRead.body.status, 'NEW_PROVIDER');
  assert.equal(otherRead.body.score, null);
  assert.equal(otherRead.body.completedJobCount, 0);
  assert.equal(otherRead.body.metrics.outcomePercent, null);
  assert.equal(otherRead.body.eligibility.completedJobsWithOutcomes.current, 0);
  for (const key of ['metrics', 'weights', 'eligibility']) {
    assert.equal(Object.hasOwn(offersRead.body.offers[0].provider.performance, key), false);
  }
  await prisma.user.update({ where: { id: provider.id }, data: { isVerified: false } });
  assert.equal((await api("/provider/score", provider)).status, 401);
});
