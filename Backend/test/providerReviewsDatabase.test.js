import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { Writable } from "node:stream";
import test from "node:test";
import jwt from "jsonwebtoken";
import sharp from "sharp";

const databaseUrl = process.env.FIXLY_REVIEWS_TEST_DATABASE_URL;

test("Provider reviews over HTTP and real PostgreSQL", {
  skip: !databaseUrl && "Requires a migrated disposable fixly_reviews_test database",
  timeout: 30_000,
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_reviews_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import("../src/config/prisma.js");
  const { createApp } = await import("../src/createApp.js");
  const { default: cloudinary } = await import("../src/config/cloudinary.js");
  const { cleanReviewUploads } = await import("../src/services/reviewService.js");
  cloudinary.config({ cloud_name: "reviews-test", api_key: "fixture-key", api_secret: "fixture-secret" });

  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await prisma.$disconnect();
  });

  const remote = new Map();
  let failUpload = false;
  let failDelete = false;
  let pause;
  t.mock.method(cloudinary.uploader, "upload_stream", (options, callback) => new Writable({
    write(buffer, _encoding, done) {
      const { type, resource_type, public_id } = options;
      assert.equal(type, "authenticated");
      assert.equal(resource_type, "image");
      assert.match(public_id, /^fixly\/provider-reviews\//);
      remote.set(public_id, Buffer.from(buffer));
      const finish = () => {
        callback(failUpload && public_id.endsWith("/2") ? new Error("Uncertain upload result") : null,
          { type, resource_type, public_id, format: "jpg" });
        done();
      };
      if (pause) {
        const pending = pause;
        pause = null;
        pending.entered.resolve();
        void pending.release.promise.then(finish);
      } else finish();
    },
  }));
  t.mock.method(cloudinary.uploader, "destroy", async (id, options) => {
    assert.match(id, /^fixly\/provider-reviews\//);
    assert.equal(options.type, "authenticated");
    if (failDelete) throw new Error("Deletion unavailable");
    return { result: remote.delete(id) ? "ok" : "not found" };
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
    // The deferred commitment check requires the accepted bid and its job at the same commit.
    return prisma.$transaction(async tx => {
      const request = await tx.repairRequest.create({ data: {
        status, customerId: owner.id, categoryId: category.id, description: "Private repair description",
        detailedAddress: "Private exact address", serviceArea: "Islamabad", biddingDeadline: new Date(),
      } });
      const bid = await tx.bid.create({ data: {
        requestId: request.id, providerId: assigned.id, price: "1000", status: "ACCEPTED",
      } });
      const job = await tx.job.create({ data: {
        requestId: request.id, customerId: owner.id, providerId: assigned.id, acceptedBidId: bid.id,
        status, confirmedAt: happened, completedAt: status === "COMPLETED" ? happened : null,
        ...(status === "IN_PROGRESS" && { startedAt: happened }),
        ...(outcome && { serviceOutcome: outcome, outcomeReportedAt: happened }),
      } });

      assert.equal(bid.status, "ACCEPTED");
      assert.equal(job.acceptedBidId, bid.id);
      assert.equal(job.requestId, request.id);
      assert.equal(bid.requestId, job.requestId);
      assert.equal(job.providerId, bid.providerId);
      assert.equal(job.customerId, request.customerId);
      return job;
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
  const bookingPath = job => `/customer/bookings/${job.id}`;
  const reviewPath = job => `${bookingPath(job)}/review`;
  const providerPath = `/providers/${provider.id}/reviews`;
  const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const photo = new Blob([jpeg], { type: "application/octet-stream" });
  const valid = { stars: 3, writtenReview: "Good repair", tags: ["ON_TIME"] };
  function form(photos, fields = {}) {
    const data = new FormData();
    Object.entries({ stars: "5", writtenReview: "Good repair", tags: JSON.stringify(valid.tags), ...fields }).forEach(([key, value]) => data.append(key, value));
    photos.forEach(file => data.append("photos", file));
    return data;
  }

  await t.test("only the owner can review after completion, which works with no review", async () => {
    const job = await booking({ status: "IN_PROGRESS", outcome: "RESOLVED" });
    const path = reviewPath(job);
    assert.equal((await api(path, null, { stars: 5 })).status, 401);
    assert.equal((await api(path, provider, { stars: 5 })).status, 403);
    assert.equal((await api(path, outsider)).status, 404);
    assert.equal((await api(path, outsider, { stars: 5 })).status, 404);
    assert.deepEqual((await api(path, customer)).body, { eligible: false, review: null });
    assert.equal((await api(path, customer, { stars: 5 })).status, 409);
    await prisma.repairEvidence.create({ data: {
      jobId: job.id, stage: "AFTER", state: "FINALIZED", submissionKey: randomUUID(), payloadHash: "a".repeat(64),
      description: "Private repair evidence", formats: ["jpg"], createdAt: happened, finalizedAt: happened,
    } });
    assert.equal((await api(`${bookingPath(job)}/confirm-completion`, customer, {})).status, 200);
    assert.deepEqual((await api(path, customer)).body, { eligible: true, review: null });
    assert.equal(await prisma.rating.count({ where: { jobId: job.id } }), 0);
    assert.equal((await api(`${providerPath}?limit=0`, customer)).status, 400);
    assert.deepEqual((await api(providerPath, customer)).body.rating, { average: null, count: 0 });
  });

  await t.test("invalid review content fails before upload or publication", async () => {
    const owner = await user("CUSTOMER");
    const job = await booking({ owner });
    const path = reviewPath(job);
    for (const body of [{}, { stars: 0 }, { stars: 6 }, { stars: 4.5 }, { stars: "5" },
      { stars: 5, writtenReview: "x".repeat(1001) }, { stars: 5, tags: ["OTHER"] },
      { stars: 5, tags: ["ON_TIME", "ON_TIME"] }, { stars: 5, providerId: provider.id }]) {
      assert.equal((await api(path, owner, { ...valid, ...body, stars: body.stars })).status, 400, JSON.stringify(body).slice(0, 80));
    }
    assert.equal((await api(path, owner, valid, null)).status, 400);
    const photoOwner = await user("CUSTOMER");
    const photoJob = await booking({ owner: photoOwner });
    assert.equal((await api(reviewPath(photoJob), photoOwner, form([new Blob(["spoof"], { type: "image/jpeg" })]))).status, 400);
    assert.equal((await api(reviewPath(photoJob), photoOwner, form(Array(6).fill(photo)))).status, 400);
    assert.equal((await api(reviewPath(photoJob), photoOwner, form([new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)])]))).status, 413);
    assert.equal((await api(reviewPath(photoJob), photoOwner, form([], { tags: "not JSON" }))).status, 400);
    assert.equal(remote.size, 0);
    assert.equal(await prisma.rating.count({ where: { jobId: { in: [job.id, photoJob.id] } } }), 0);
  });

  await t.test("JSON and multipart reviews require feedback and at least one tag", async () => {
    const owner = await user("CUSTOMER");
    const job = await booking({ owner });
    for (const body of [
      { stars: 3, tags: valid.tags }, { ...valid, writtenReview: "" }, { ...valid, writtenReview: " \n\t " },
      { stars: 3, writtenReview: valid.writtenReview }, { ...valid, tags: [] },
      { ...valid, writtenReview: "  123456789  " }, form([photo], { writtenReview: "  123456789  " }),
      form([photo], { writtenReview: "  " }), form([photo], { tags: "[]" }),
    ]) {
      assert.equal((await api(reviewPath(job), owner, body)).status, 400);
    }
    assert.equal(remote.size, 0);
    assert.equal(await prisma.rating.count({ where: { jobId: job.id } }), 0);
  });

  let withoutPhotos;
  let withPhotos;
  await t.test("historical completion, duplicate/concurrent submissions and database constraints", async () => {
    const owner = await user("CUSTOMER");
    const job = await booking({ owner });
    const path = reviewPath(job);
    const key = randomUUID();
    const outcomes = await Promise.all([1, 2].map(() => api(path, owner, valid, key)));
    assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 201]);
    assert.equal(outcomes[0].body.review.id, outcomes[1].body.review.id);
    withoutPhotos = outcomes[0].body.review;
    assert.equal(withoutPhotos.writtenReview, valid.writtenReview);
    assert.deepEqual(withoutPhotos.tags, valid.tags);
    assert.deepEqual(withoutPhotos.photos, []);
    assert.equal((await api(path, owner, { ...valid, stars: 4 }, key)).status, 409);
    assert.equal((await api(path, owner, valid)).status, 409);
    assert.equal(await prisma.rating.count({ where: { jobId: job.id } }), 1);
    const values = { jobId: job.id, customerId: owner.id, providerId: provider.id, stars: 3 };
    await assert.rejects(prisma.rating.create({ data: values }), { code: "P2002" });

    const unpublishedJob = await booking();
    await prisma.rating.create({ data: { ...values, jobId: unpublishedJob.id, customerId: customer.id,
      stars: 1, writtenReview: "Unpublished legacy review" } });
    assert.equal((await api(reviewPath(unpublishedJob), customer)).body.review.writtenReview, "Unpublished legacy review");
    const unfinished = await booking({ status: "IN_PROGRESS" });
    const publication = { publishedAt: new Date(), submissionKey: randomUUID(), payloadHash: "a".repeat(64) };
    await assert.rejects(prisma.rating.create({ data: { ...values, ...publication,
      jobId: unfinished.id, customerId: customer.id } }), /completed booking/);
    const aligned = await booking();
    await assert.rejects(prisma.rating.create({ data: { ...values, ...publication, jobId: aligned.id } }), /assigned participants/);
    await assert.rejects(prisma.rating.create({ data: { ...values, ...publication, jobId: aligned.id,
      customerId: customer.id, stars: 9 } }), /Rating_published_content_check/);
  });

  await t.test("failed photos stay private, can retry concurrently and are cleaned safely", async () => {
    const owner = await user("CUSTOMER");
    const job = await booking({ owner });
    const path = reviewPath(job);
    const key = randomUUID();
    const payload = () => form([photo, photo], { writtenReview: " Very well done ", tags: '["ON_TIME","CLEAR_COMMUNICATION"]' });
    failUpload = true;
    assert.equal((await api(path, owner, payload(), key)).status, 503);
    failUpload = false;
    assert.equal((await api(path, owner)).body.review, null);
    assert.equal((await api(providerPath, customer)).body.rating.count, 1);
    assert.equal(remote.size, 2);
    const gate = { entered: Promise.withResolvers(), release: Promise.withResolvers() };
    pause = gate;
    const sending = api(path, owner, payload(), key);
    try {
      await gate.entered.promise;
      assert.equal((await api(path, owner, { ...valid, stars: 1 })).status, 409);
      assert.equal((await api(providerPath, customer)).body.rating.count, 1);
    } finally {
      gate.release.resolve();
    }
    const result = await sending;
    assert.equal(result.status, 201);
    withPhotos = result.body.review;
    assert.equal(withPhotos.writtenReview, "Very well done");
    assert.deepEqual(withPhotos.tags, ["CLEAR_COMMUNICATION", "ON_TIME"]);
    assert.equal(withPhotos.photos.length, 2);
    for (const { url } of withPhotos.photos) {
      assert.match(decodeURIComponent(url), /fixly\/provider-reviews\//);
      assert.match(url, /(?:\?|&)expires_at=/);
    }
    const [uploaded] = [...remote.values()].slice(2);
    assert.equal((await sharp(uploaded).metadata()).exif, undefined);
    assert.equal((await api(path, owner, payload(), key)).status, 200);
    const expire = () => prisma.reviewUpload.updateMany({ where: { jobId: job.id }, data: { cleanupAt: happened } });
    await expire();
    failDelete = true;
    await cleanReviewUploads();
    assert.equal(await prisma.reviewUpload.count({ where: { jobId: job.id } }), 1);
    failDelete = false;
    await expire();
    await Promise.all([cleanReviewUploads(), cleanReviewUploads()]);
    assert.equal(await prisma.reviewUpload.count({ where: { jobId: job.id } }), 0);
    assert.equal(remote.size, 2);
    assert.ok([...remote.keys()].every(id => id.includes(withPhotos.id)));
  });

  await t.test("pagination, averages and projection agree on provider, booking and offer views", async () => {
    const first = await api(`${providerPath}?limit=1`, outsider);
    const second = await api(`${providerPath}?page=2&limit=1`, outsider);
    assert.equal(first.cache, "private, no-store");
    assert.deepEqual(first.body.rating, { average: 4, count: 2 });
    assert.deepEqual(first.body.pagination, { page: 1, limit: 1, total: 2, totalPages: 2 });
    assert.equal(first.body.reviews[0].id, withPhotos.id);
    assert.equal(second.body.reviews[0].id, withoutPhotos.id);
    assert.ok(first.body.reviews[0].verifiedBooking);
    assert.deepEqual(Object.keys(first.body.reviews[0]).sort(),
      ["id", "stars", "writtenReview", "tags", "photos", "createdAt", "verifiedBooking"].sort());
    assert.doesNotMatch(JSON.stringify(first.body), /private|repair-evidence|example\.invalid|legacy/i);
    const received = await api("/provider/reviews", provider);
    assert.deepEqual(received.body.rating, first.body.rating);
    assert.equal(received.body.reviews[0].serviceName, category.name);
    assert.ok(!JSON.stringify(received.body).includes('Private fixture name'));
    assert.ok(!JSON.stringify(received.body).includes('Private repair description'));
    assert.ok(!Object.hasOwn(first.body, 'distribution'));
    assert.equal((await api(providerPath + '?stars=5', customer)).status, 400);
    for (const stars of ['0', '6', '1.5', 'bad']) {
      assert.equal((await api('/provider/reviews?stars=' + stars, provider)).status, 400);
    }
    assert.deepEqual((await api("/provider/reviews", otherProvider)).body.rating, { average: null, count: 0 });
    assert.equal((await api(providerPath, otherProvider)).status, 403);
    assert.equal((await api("/provider/reviews", customer)).status, 403);
    const job = await booking();
    const detail = await api(bookingPath(job), customer);
    assert.deepEqual(detail.body.booking.provider.rating, first.body.rating);
    const offers = await api(`/repair-requests/${job.requestId}/offers`, customer);
    assert.equal(offers.status, 200);
    assert.deepEqual(offers.body.offers[0].provider.rating, first.body.rating);
  });

  await t.test("all five ratings can be saved without photos and earlier star-only reviews remain readable", async () => {
    const owner = await user("CUSTOMER");
    for (let stars = 1; stars <= 5; stars++) {
      const job = await booking({ owner });
      const response = await api(reviewPath(job), owner, { ...valid, stars, writtenReview: "x".repeat(stars === 5 ? 1000 : 10) });
      assert.equal(response.status, 201);
      assert.equal(response.body.review.stars, stars);
      assert.deepEqual(response.body.review.photos, []);
    }
    const legacy = await booking({ owner });
    await prisma.rating.create({ data: { jobId: legacy.id, customerId: owner.id, providerId: provider.id, stars: 4 } });
    const { body } = await api(reviewPath(legacy), owner);
    assert.equal(body.review.stars, 4);
    assert.equal(body.review.writtenReview, null);
    assert.deepEqual(body.review.tags, []);
  });

  await t.test('provider distribution and filtered pages use exactly the published customer dataset', async () => {
    const all = (await api(providerPath + '?limit=50', customer)).body;
    const counts = [1, 2, 3, 4, 5].map(stars => all.reviews.filter(r => r.stars === stars).length);
    assert.ok(counts.every(n => n > 0));
    for (const stars of [1, 2, 3, 4, 5]) {
      const { body } = await api('/provider/reviews?limit=1&stars=' + stars, provider);
      assert.deepEqual(body.rating, all.rating);
      assert.deepEqual(body.distribution, counts);
      assert.equal(body.pagination.total, counts[stars - 1]);
      assert.equal(body.reviews[0].stars, stars);
      assert.deepEqual(Object.keys(body.reviews[0]).sort(), [...Object.keys(all.reviews[0]), 'serviceName'].sort());
    }
    const empty = (await api('/provider/reviews', otherProvider)).body;
    assert.deepEqual(empty.distribution, [0, 0, 0, 0, 0]);
    assert.deepEqual(empty.reviews, []);
  });
});
