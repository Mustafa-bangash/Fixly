import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

const url = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;
test('warranty claims on real disposable PostgreSQL', { skip: !url, timeout: 60000 }, async t => {
  assert.match(new URL(url).pathname, /^\/fixly_booking_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = url;
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = 'true';
  process.env.JOB_JOURNEY_PREVIEW_ENABLED = 'false';
  const { prisma } = await import('../src/config/prisma.js');
  const { submitProviderBid } = await import('../src/services/providerBidService.js');
  const { acceptCustomerBid } = await import('../src/services/customerBidAcceptanceService.js');
  const { cashPayment } = await import('../src/services/cashPaymentService.js');
  const { confirmCompletion } = await import('../src/services/serviceCompletionService.js');
  const { submitClaim, changeClaim, claimHistory, listWarranties } = await import('../src/services/warrantyClaimService.js');
  t.after(() => prisma.$disconnect());
  const user = role => prisma.user.create({ data: { role, email: `${randomUUID()}@example.invalid`, phone: randomUUID(),
    fullName: 'Warranty fixture', passwordHash: 'fixture', isVerified: true,
    ...(role === 'PROVIDER' && { providerProfile: { create: { isVerified: true } } }) } });
  const customer = await user('CUSTOMER'), provider = await user('PROVIDER'), outsider = await user('CUSTOMER');
  const category = await prisma.serviceCategory.create({ data: { name: randomUUID() } });
  await prisma.providerSkill.create({ data: { providerId: provider.id, categoryId: category.id, verificationStatus: 'APPROVED' } });
  const session = { tokenVersion: 0 };
  process.env.JWT_SECRET = randomUUID();
  const { createApp } = await import('../src/createApp.js');
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function http(actor, path, method = 'GET', input) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method,
      headers: { 'Content-Type': 'application/json', ...(actor && { Authorization: `Bearer ${jwt.sign({ id: actor.id, role: actor.role, tokenVersion: 0 }, process.env.JWT_SECRET)}` }) },
      ...(input !== undefined && { body: JSON.stringify(input) }) });
    return { status: response.status, body: await response.json() };
  }
  async function fixture(days = 7, outcome = 'RESOLVED') {
    const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
      description: 'Repair fixture', detailedAddress: 'Private', serviceArea: 'Islamabad', status: 'OPEN',
      biddingDeadline: new Date(Date.now() + 3600000) } });
    const args = { userId: provider.id, requestId: request.id, tokenVersion: 0, input: { price: '1000', note: 'Repair proposal', warrantyDays: days } };
    const bid = await submitProviderBid(args);
    const revised = await submitProviderBid({ ...args, bidId: bid.id, input: { ...args.input, warrantyDays: days === 7 ? 15 : days } });
    const accepted = await acceptCustomerBid({ userId: customer.id, requestId: request.id, bidId: bid.id, input: {} });
    const jobId = accepted.job.id;
    const job = await prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    assert.equal(job.warrantyDays, revised.warrantyDays);
    await assert.rejects(submitProviderBid({ ...args, bidId: bid.id }), { status: 409 });
    await assert.rejects(prisma.job.update({ where: { id: jobId }, data: { warrantyDays: revised.warrantyDays === 90 ? 60 : 90 } }));
    const happened = new Date(Date.now());
    await prisma.job.update({ where: { id: jobId }, data: { status: 'IN_PROGRESS', journeyStage: null, startedAt: happened, serviceOutcome: outcome, outcomeReportedAt: happened } });
    await prisma.repairRequest.update({ where: { id: request.id }, data: { status: 'IN_PROGRESS' } });
    await prisma.repairEvidence.create({ data: { jobId, stage: 'AFTER', state: 'FINALIZED', submissionKey: randomUUID(),
      payloadHash: 'a'.repeat(64), createdAt: happened, description: 'Repaired', formats: ['jpg'], finalizedAt: happened } });
    return { jobId, bid, request, args, days: revised.warrantyDays };
  }
  const pay = (f, actor, version, action, extra = {}) => cashPayment({ bookingId: f.jobId, userId: actor.id, role: actor.role,
    tokenVersion: 0, input: { version, action, ...extra } }, true);
  const complete = f => confirmCompletion({ userId: customer.id, bookingId: f.jobId, input: {}, session });

  const claimArgs = f => ({ userId: customer.id, role: 'CUSTOMER', bookingId: f.jobId, session, submissionKey: randomUUID() });
  async function activated() {
    const f = await fixture(30);
    await complete(f);
    await pay(f, customer, 0, 'confirm', { amount: '1000' });
    await pay(f, provider, 1, 'confirm', { amount: '1000' });
    return f;
  }
  const body = { description: 'Leak has returned' };
  const providerArgs = (a, id) => ({ ...a, userId: provider.id, role: 'PROVIDER', claimId: id });
  await t.test('eligibility, scoped reads and REST roles', async () => {
    const f = await fixture(0);
    await assert.rejects(submitClaim(claimArgs(f), body), { status: 409 });
    const a = claimArgs(await activated());
    const pending = await fixture();
    const path = '/provider/warranty-claims?view=summary';
    const summary = await http(provider, path);
    assert.equal(summary.status, 200);
    const rows = summary.body.warranties;
    assert.ok(!rows.some(row => row.bookingId === f.jobId));
    assert.equal(rows.find(row => row.bookingId === pending.jobId).warranty.status, 'AWAITING_COMPLETION');
    const active = rows.find(row => row.bookingId === a.bookingId);
    assert.equal(active.serviceName, category.name);
    assert.equal(active.customerName, customer.fullName);
    assert.equal(active.warranty.status, 'ACTIVE');
    assert.deepEqual(active.claims, []);
    assert.equal((await http(customer, path)).status, 403);
    assert.equal((await http(customer, '/customer/warranties?view=summary')).status, 400);
    assert.deepEqual((await http(await user('PROVIDER'), path)).body.warranties, []);
    assert.deepEqual((await http(provider, '/provider/warranty-claims')).body.warranties, []);
    await assert.rejects(submitClaim(a, { description: '  ' }), { status: 400 });
    await assert.rejects(submitClaim({ ...a, userId: outsider.id }, body), { status: 404 });
    assert.equal((await http(outsider, `/customer/warranties/${a.bookingId}/claims`)).status, 404);
    assert.equal((await http(provider, '/customer/warranties')).status, 403);
    assert.equal((await http(null, '/customer/warranties')).status, 401);
    const listing = await http(customer, '/customer/warranties?page=1');
    assert.equal(listing.status, 200);
    assert.equal(listing.body.warranties.find(row => row.bookingId === a.bookingId)?.serviceName, category.name);
  });
  await t.test('concurrent submissions, replay, reject, acknowledge, subsequent claim and withdraw', async () => {
    const a = claimArgs(await activated());
    const results = await Promise.allSettled([submitClaim(a, body), submitClaim({ ...a, submissionKey: randomUUID() }, body)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const c = results.find(r => r.status === 'fulfilled').value.claim;
    const listed = await listWarranties({ role: 'PROVIDER', userId: provider.id, query: { view: 'summary' } });
    const summary = listed.warranties.find(row => row.bookingId === a.bookingId).claims[0];
    assert.equal(summary.status, 'SUBMITTED');
    assert.ok(!('photos' in summary) && !('description' in summary));
    const saved = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: c.id } });
    const original = { ...a, submissionKey: saved.submissionKey };
    assert.equal((await submitClaim(original, body)).replayed, true);
    await assert.rejects(submitClaim(original, { description: 'Different' }), { status: 409 });
    const p = providerArgs(a, c.id);
    await assert.rejects(changeClaim(p, { action: 'reject' }), { status: 400 });
    await assert.rejects(changeClaim({ ...p, userId: outsider.id }, { action: 'accept' }), { status: 404 });
    assert.equal((await changeClaim(p, { action: 'reject', reason: 'Outside coverage' })).claim.active, true);
    await assert.rejects(submitClaim({ ...a, submissionKey: randomUUID() }, body), { status: 409 });
    assert.equal((await changeClaim({ ...a, claimId: c.id }, { action: 'acknowledge' })).claim.status, 'CLOSED');
    assert.equal((await changeClaim({ ...a, claimId: c.id }, { action: 'acknowledge' })).replayed, true);
    const second = await submitClaim({ ...a, submissionKey: randomUUID() }, body);
    assert.equal((await changeClaim(providerArgs(a, second.claim.id), { action: 'accept' })).claim.status, 'ACCEPTED');
    assert.equal((await changeClaim({ ...a, claimId: second.claim.id }, { action: 'withdraw' })).claim.status, 'WITHDRAWN');
    await assert.rejects(changeClaim(providerArgs(a, second.claim.id), { action: 'accept' }), { status: 409 });
    assert.equal((await claimHistory({ ...a, query: { limit: '1', page: '2' } })).claims.length, 1);
    assert.equal(await prisma.warranty.count({ where: { jobId: a.bookingId } }), 1);
  });
  await t.test('same-key races, database uniqueness, withdrawal race and deferred-state guards', async () => {
    const a = claimArgs(await activated());
    const same = await Promise.all([submitClaim(a, body), submitClaim(a, body)]);
    assert.equal(same[0].claim.id, same[1].claim.id);
    assert.equal(same.filter(r => !r.replayed).length, 1);
    const saved = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: same[0].claim.id } });
    const duplicate = { ...saved }; delete duplicate.id;
    await assert.rejects(prisma.warrantyClaim.create({ data: { ...duplicate, submissionKey: randomUUID() } }));
    const c = same[0].claim;
    await Promise.allSettled([changeClaim(providerArgs(a, c.id), { action: 'accept' }), changeClaim({ ...a, claimId: c.id }, { action: 'withdraw' })]);
    assert.equal((await claimHistory(a)).claims[0].status, 'WITHDRAWN');
    const next = (await submitClaim({ ...a, submissionKey: randomUUID() }, body)).claim;
    for (const status of ['REPAIR_STARTED', 'ESCALATED']) {
      await prisma.warrantyClaim.update({ where: { id: next.id }, data: { workflowStatus: status } });
      await assert.rejects(changeClaim(providerArgs(a, next.id), { action: 'accept' }), { status: 409 });
      await assert.rejects(changeClaim({ ...a, claimId: next.id }, { action: 'withdraw' }), { status: 409 });
    }
  });
  await t.test('private photo validation, finalized evidence and failed-upload cleanup reservation', async () => {
    const { default: cloudinary } = await import('../src/config/cloudinary.js');
    const { default: sharp } = await import('sharp');
    const { Writable } = await import('node:stream');
    const original = cloudinary.uploader.upload_stream;
    cloudinary.config({ cloud_name: 'test', api_key: 'test', api_secret: 'test' });
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
    const a = claimArgs(await activated());
    await assert.rejects(submitClaim(a, body, [{ buffer: Buffer.from('invalid') }]), { status: 400 });
    cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_chunk, _encoding, done) { done(); }, final(done) { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); } });
    try {
      const c = await submitClaim(a, body, [{ buffer: png }]);
      assert.equal((await claimHistory(a)).claims[0].photos.length, 1);
      assert.equal((await submitClaim(a, body, [{ buffer: png }])).replayed, true);
      const p = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: c.claim.id }, include: { evidence: true } });
      assert.equal(p.evidence.state, 'FINALIZED');
      const b = claimArgs(await activated());
      cloudinary.uploader.upload_stream = (_options, cb) => new Writable({ write(_chunk, _encoding, done) { done(); }, final(done) { cb(new Error('offline')); done(); } });
      await assert.rejects(submitClaim(b, body, [{ buffer: png }]));
      const evidence = await prisma.repairEvidence.findFirst({ where: { jobId: b.bookingId, stage: 'CLAIM' } });
      assert.equal(evidence.state, 'CLEANUP');
      assert.equal(await prisma.warrantyClaim.count({ where: { warranty: { jobId: b.bookingId } } }), 0);
    } finally { cloudinary.uploader.upload_stream = original; }
  });
  await t.test('late response, accepted retry, expiry actionability, immutable original business records', async () => {
    const a = claimArgs(await activated());
    const before = await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId }, include: { payment: true, rating: true, acceptedBid: true } });
    const c = (await submitClaim(a, body)).claim;
    // Move only disposable claim timestamps to exercise the server-derived deadline.
    const createdAt = new Date(Date.now() - 172800000);
    await prisma.warrantyClaim.update({ where: { id: c.id }, data: { createdAt, responseDueAt: new Date(+createdAt + 86400000) } });
    assert.equal((await claimHistory(a)).claims[0].overdue, true);
    assert.equal((await changeClaim(providerArgs(a, c.id), { action: 'accept' })).claim.status, 'ACCEPTED');
    assert.equal((await changeClaim(providerArgs(a, c.id), { action: 'accept' })).replayed, true);
    assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId }, include: { payment: true, rating: true, acceptedBid: true } }), before);
    const expired = await fixture(30);
    const expiry = new Date(Date.now() - 1), activation = new Date(+expiry - expired.days * 86400000);
    await prisma.job.update({ where: { id: expired.jobId }, data: { status: 'COMPLETED', completedAt: new Date(), warrantyActivatedAt: activation, warrantyExpiresAt: expiry } });
    await prisma.repairRequest.update({ where: { id: expired.request.id }, data: { status: 'COMPLETED' } });
    await assert.rejects(submitClaim(claimArgs(expired), body), { status: 409 });
    const w = await prisma.warranty.create({ data: { jobId: expired.jobId, issuedAt: activation, expiresAt: expiry } });
    const historical = await prisma.warrantyClaim.create({ data: { warrantyId: w.id, customerId: customer.id, description: 'Legacy', status: 'REJECTED' } });
    assert.equal((await claimHistory(claimArgs(expired))).claims[0].historical, true);
    await assert.rejects(changeClaim({ ...claimArgs(expired), claimId: historical.id }, { action: 'withdraw' }), { status: 409 });
    // A claim filed before expiry stays actionable after expiry.
    const actionable = await prisma.warrantyClaim.create({ data: { warrantyId: w.id, customerId: customer.id, description: 'Filed before expiry', workflowStatus: 'SUBMITTED', submissionKey: randomUUID(), payloadHash: 'test', createdAt: activation, responseDueAt: new Date(+activation + 86400000) } });
    assert.equal((await changeClaim(providerArgs(claimArgs(expired), actionable.id), { action: 'reject', reason: 'Coverage decision' })).claim.status, 'REJECTED');
    assert.equal((await changeClaim({ ...claimArgs(expired), claimId: actionable.id }, { action: 'acknowledge' })).claim.status, 'CLOSED');
    assert.ok((await listWarranties({ userId: provider.id, role: 'PROVIDER' })).warranties.length > 0);
  });
});
