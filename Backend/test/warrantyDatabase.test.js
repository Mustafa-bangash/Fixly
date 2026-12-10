import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';

const url = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;
test('warranty lifecycle on real disposable PostgreSQL', { skip: !url, timeout: 60000 }, async t => {
  assert.match(new URL(url).pathname, /^\/fixly_booking_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = url;
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = 'true';
  process.env.JOB_JOURNEY_PREVIEW_ENABLED = 'false';
  const { prisma } = await import('../src/config/prisma.js');
  const { submitProviderBid } = await import('../src/services/providerBidService.js');
  const { acceptCustomerBid } = await import('../src/services/customerBidAcceptanceService.js');
  const { cashPayment } = await import('../src/services/cashPaymentService.js');
  const { confirmCompletion } = await import('../src/services/serviceCompletionService.js');
  const { getBooking } = await import('../src/services/bookingService.js');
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
  const read = f => prisma.job.findUniqueOrThrow({ where: { id: f.jobId } });
  async function paid(f) {
    await pay(f, customer, 0, 'confirm', { amount: '1000' });
    return pay(f, provider, 1, 'confirm', { amount: '1000' });
  }
  await t.test('payment first, concurrent completion retries activate exactly once and later concerns preserve it', async () => {
    const f = await fixture();
    await assert.rejects(cashPayment({ bookingId: f.jobId, userId: outsider.id, role: 'CUSTOMER', tokenVersion: 0 }), { status: 404 });
    await assert.rejects(confirmCompletion({ userId: outsider.id, bookingId: f.jobId, input: {}, session }), { status: 404 });
    assert.equal((await paid(f)).warranty.status, 'AWAITING_COMPLETION');
    const responses = await Promise.all([complete(f), complete(f), complete(f)]);
    assert.equal(responses.filter(r => !r.replayed).length, 1);
    assert.equal(new Set(responses.map(r => r.booking.warranty.activatedAt.toISOString())).size, 1);
    const before = await read(f);
    assert.equal(+before.warrantyExpiresAt - +before.warrantyActivatedAt, f.days * 86400000);
    await pay(f, customer, 2, 'dispute', { reason: 'Later disagreement' });
    assert.equal(+(await read(f)).warrantyActivatedAt, +before.warrantyActivatedAt);
    await assert.rejects(prisma.job.update({ where: { id: f.jobId }, data: { warrantyActivatedAt: null, warrantyExpiresAt: null } }));
    await assert.rejects(prisma.bid.update({ where: { id: f.bid.id }, data: { warrantyDays: 90 } }));
    const detail = await getBooking({ userId: customer.id, role: 'CUSTOMER', bookingId: f.jobId });
    assert.equal(detail.booking.warranty.status, 'ACTIVE');
  });
  await t.test('completion first and duplicate final confirmations', async () => {
    const f = await fixture(30);
    assert.equal((await complete(f)).booking.warranty.status, 'AWAITING_PAYMENT');
    await pay(f, customer, 0, 'confirm', { amount: '1000' });
    const results = await Promise.all([pay(f, provider, 1, 'confirm', { amount: '1000' }), pay(f, provider, 1, 'confirm', { amount: '1000' })]);
    assert.ok(results.every(r => r.warranty.status === 'ACTIVE'));
    assert.equal(new Set(results.map(r => r.warranty.activatedAt.toISOString())).size, 1);
  });
  await t.test('zero settlement qualifies and simultaneous completion/final payment converge', async () => {
    const f = await fixture(60);
    await pay(f, provider, 0, 'propose', { amount: '0', reason: 'Waived' });
    await pay(f, customer, 1, 'accept');
    await pay(f, customer, 2, 'confirm', { amount: '0' });
    await Promise.all([complete(f), pay(f, provider, 3, 'confirm', { amount: '0' })]);
    assert.ok((await read(f)).warrantyActivatedAt);
  });
  await t.test('open and under-review payment concerns prevent activation in either event order', async () => {
    for (const order of ['payment', 'completion']) {
      const f = await fixture(90);
      await pay(f, provider, 0, 'dispute', { reason: 'Amount disagreement' });
      await prisma.dispute.updateMany({ where: { jobId: f.jobId }, data: { status: 'UNDER_REVIEW' } });
      if (order === 'completion') await complete(f);
      await pay(f, customer, 1, 'confirm', { amount: '1000' });
      await pay(f, provider, 2, 'confirm', { amount: '1000' });
      if (order === 'payment') await complete(f);
      assert.equal((await read(f)).warrantyActivatedAt, null);
    }
  });
  await t.test('unresolved outcomes and historical zero terms never activate', async () => {
    for (const [days, outcome] of [[7, 'UNRESOLVED'], [7, 'PARTIALLY_RESOLVED'], [0, 'RESOLVED']]) {
      const f = await fixture(days, outcome);
      await complete(f); await paid(f);
      assert.equal((await read(f)).warrantyActivatedAt, null);
    }
  });
  await t.test('revision ownership and deadline guards', async () => {
    const f = await fixture();
    await assert.rejects(submitProviderBid({ ...f.args, userId: outsider.id, bidId: f.bid.id }), { status: 403 });
    const pending = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
      description: 'Fixture', detailedAddress: 'Private', serviceArea: 'Islamabad', status: 'OPEN', biddingDeadline: new Date(Date.now() + 60000) } });
    const args = { ...f.args, requestId: pending.id };
    const bid = await submitProviderBid(args);
    await prisma.repairRequest.update({ where: { id: pending.id }, data: { biddingDeadline: new Date(Date.now() - 1000) } });
    await assert.rejects(submitProviderBid({ ...args, bidId: bid.id }), { status: 409 });
  });
  await t.test('REST revision authorization, comparison, and accepted booking terms', async () => {
    const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
      description: 'Fixture', detailedAddress: 'Private', serviceArea: 'Islamabad', status: 'OPEN', biddingDeadline: new Date(Date.now() + 60000) } });
    const input = { price: '1000', note: 'Repair proposal', warrantyDays: 7 };
    const path = `/provider/requests/${request.id}/bids`;
    assert.equal((await http(null, path, 'POST', input)).status, 401);
    assert.equal((await http(customer, path, 'POST', input)).status, 403);
    const response = await http(provider, path, 'POST', input);
    assert.equal(response.status, 201);
    const bid = response.body.bid;
    const revision = `${path}/${bid.id}`;
    assert.equal((await http(provider, revision, 'PUT', { ...input, warrantyDays: 10 })).status, 400);
    assert.equal((await http(provider, revision, 'PUT', { ...input, warrantyDays: 30 })).body.bid.warrantyDays, 30);
    const offers = await http(customer, `/repair-requests/${request.id}/offers`);
    assert.equal(offers.body.offers[0].warrantyDays, 30);
    const accepted = await acceptCustomerBid({ userId: customer.id, requestId: request.id, bidId: bid.id, input: {} });
    assert.equal((await http(provider, revision, 'PUT', input)).status, 409);
    for (const actor of [customer, provider]) {
      const detail = await http(actor, `/${actor.role.toLowerCase()}/bookings/${accepted.job.id}`);
      assert.equal(detail.body.booking.warranty.durationDays, 30);
      assert.equal(detail.body.booking.warranty.status, 'AWAITING_COMPLETION');
    }
  });
  await t.test('activation and final payment roll back together on database failure', async () => {
    const f = await fixture(30);
    await complete(f);
    await pay(f, customer, 0, 'confirm', { amount: '1000' });
    await prisma.$executeRawUnsafe(`CREATE FUNCTION warranty_fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.id = '${f.jobId}' AND NEW."warrantyActivatedAt" IS NOT NULL THEN RAISE EXCEPTION 'fixture failure'; END IF;
      RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe('CREATE TRIGGER warranty_fixture_failure BEFORE UPDATE ON "Job" FOR EACH ROW EXECUTE FUNCTION warranty_fixture_failure()');
    try {
      await assert.rejects(pay(f, provider, 1, 'confirm', { amount: '1000' }));
      const payment = await prisma.payment.findUniqueOrThrow({ where: { jobId: f.jobId }, include: { actions: true } });
      assert.equal(payment.status, 'PENDING');
      assert.equal(payment.actions.length, 1);
      assert.equal((await read(f)).warrantyActivatedAt, null);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER warranty_fixture_failure ON "Job"');
      await prisma.$executeRawUnsafe('DROP FUNCTION warranty_fixture_failure()');
    }
    assert.equal((await pay(f, provider, 1, 'confirm', { amount: '1000' })).warranty.status, 'ACTIVE');
  });

  await t.test('revision racing acceptance snapshots exactly the winning terms', async () => {
    const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
      description: 'Fixture', detailedAddress: 'Private', serviceArea: 'Islamabad', status: 'OPEN', biddingDeadline: new Date(Date.now() + 60000) } });
    const args = { userId: provider.id, requestId: request.id, tokenVersion: 0, input: { price: '1000', note: 'Repair proposal', warrantyDays: 7 } };
    const bid = await submitProviderBid(args);
    const results = await Promise.allSettled([
      submitProviderBid({ ...args, bidId: bid.id, input: { ...args.input, warrantyDays: 60 } }),
      acceptCustomerBid({ userId: customer.id, requestId: request.id, bidId: bid.id, input: {} }),
    ]);
    assert.equal(results[1].status, 'fulfilled');
    const job = await prisma.job.findUniqueOrThrow({ where: { id: results[1].value.job.id } });
    assert.equal(job.warrantyDays, results[0].status === 'fulfilled' ? 60 : 7);
    assert.equal(job.warrantyDays, (await prisma.bid.findUniqueOrThrow({ where: { id: bid.id } })).warrantyDays);
  });

});
