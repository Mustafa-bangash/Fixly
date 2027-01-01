import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as connectSocket } from '../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js';

const url = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;
test('warranty revisit scheduling on disposable PostgreSQL', { skip: !url, timeout: 60000 }, async t => {
  assert.match(new URL(url).pathname, /^\/fixly_booking_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = url;
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = 'true';
  process.env.JOB_JOURNEY_PREVIEW_ENABLED = 'false';
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import('../src/config/prisma.js');
  const { submitProviderBid } = await import('../src/services/providerBidService.js');
  const { acceptCustomerBid } = await import('../src/services/customerBidAcceptanceService.js');
  const { cashPayment } = await import('../src/services/cashPaymentService.js');
  const { confirmCompletion } = await import('../src/services/serviceCompletionService.js');
  const { submitClaim, changeClaim, claimHistory } = await import('../src/services/warrantyClaimService.js');
  const { changeRevisitSchedule: change, getRevisitSchedule: read, revisitInstant } = await import('../src/services/warrantyRevisitService.js');
  const { createApp } = await import('../src/createApp.js');
  const { registerLiveLocationSocket } = await import('../src/services/liveLocationSocket.js');
  const user = role => prisma.user.create({ data: { role, email: `${randomUUID()}@example.invalid`, phone: randomUUID(), fullName: 'Revisit fixture', passwordHash: 'fixture', isVerified: true,
    ...(role === 'PROVIDER' && { providerProfile: { create: { isVerified: true } } }) } });
  const customer = await user('CUSTOMER'), provider = await user('PROVIDER'), outsider = await user('CUSTOMER'), otherProvider = await user('PROVIDER');
  const category = await prisma.serviceCategory.create({ data: { name: randomUUID() } });
  await prisma.providerSkill.create({ data: { providerId: provider.id, categoryId: category.id, verificationStatus: 'APPROVED' } });
  const session = { tokenVersion: 0 };
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  const io = new Server(server);
  Object.assign(app.locals, registerLiveLocationSocket(io));
  await once(server, 'listening');
  const socketClients = [];
  t.after(async () => { socketClients.forEach(s => s.disconnect()); await new Promise(resolve => io.close(resolve)); await prisma.$disconnect(); });
  const token = actor => jwt.sign({ id: actor.id, role: actor.role, tokenVersion: 0 }, process.env.JWT_SECRET);
  const base = `http://127.0.0.1:${server.address().port}`;
  async function http(actor, f, input, key = randomUUID(), suffix = '') {
    const role = actor?.role === 'PROVIDER' ? 'provider/warranty-claims' : 'customer/warranties';
    const response = await fetch(`${base}/api/${role}/${f.bookingId}/claims/${f.claimId}/revisit${suffix}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, ...(actor && { Authorization: `Bearer ${token(actor)}` }) },
      ...(input !== undefined && { body: JSON.stringify(input) }),
    });
    return { status: response.status, body: await response.json() };
  }
  const future = (hours = 48) => new Date(Date.now() + hours * 3600000).toISOString();
  const asProvider = a => ({ ...a, userId: provider.id, role: 'PROVIDER' });
  const keyed = a => ({ ...a, submissionKey: randomUUID() });
  async function fixture({ accept = true, expired = false, legacy = false } = {}) {
    const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id, description: 'Repair', detailedAddress: 'Private', serviceArea: 'Islamabad', status: 'OPEN', biddingDeadline: new Date(Date.now() + 3600000) } });
    const bid = await submitProviderBid({ userId: provider.id, requestId: request.id, tokenVersion: 0, input: { price: '1000', note: 'Repair proposal', warrantyDays: 7 } });
    const { job } = await acceptCustomerBid({ userId: customer.id, requestId: request.id, bidId: bid.id, input: {} });
    const now = new Date();
    await prisma.job.update({ where: { id: job.id }, data: { status: 'IN_PROGRESS', journeyStage: null, startedAt: now, serviceOutcome: 'RESOLVED', outcomeReportedAt: now } });
    await prisma.repairRequest.update({ where: { id: request.id }, data: { status: 'IN_PROGRESS' } });
    await prisma.repairEvidence.create({ data: { jobId: job.id, stage: 'AFTER', state: 'FINALIZED', submissionKey: randomUUID(), payloadHash: 'a'.repeat(64), description: 'Repaired', formats: ['jpg'], createdAt: now, finalizedAt: now } });
    if (expired) {
      // Seed an already expired original activation before the immutable timestamp is first set.
      const expiry = new Date(Date.now() - 1000), activation = new Date(+expiry - 7 * 86400000);
      await prisma.job.update({ where: { id: job.id }, data: { status: 'COMPLETED', completedAt: now, warrantyActivatedAt: activation, warrantyExpiresAt: expiry } });
      await prisma.repairRequest.update({ where: { id: request.id }, data: { status: 'COMPLETED' } });
      const w = await prisma.warranty.create({ data: { jobId: job.id, issuedAt: activation, expiresAt: expiry } });
      const c = await prisma.warrantyClaim.create({ data: { warrantyId: w.id, customerId: customer.id, description: 'Claim filed in period', status: 'APPROVED',
        ...(!legacy && { workflowStatus: 'ACCEPTED', submissionKey: randomUUID(), payloadHash: 'fixture', createdAt: activation, responseDueAt: new Date(+activation + 86400000), respondedAt: activation }) } });
      return { bookingId: job.id, claimId: c.id, userId: customer.id, role: 'CUSTOMER', session, submissionKey: randomUUID() };
    }
    await confirmCompletion({ userId: customer.id, bookingId: job.id, input: {}, session });
    for (const [actor, version] of [[customer, 0], [provider, 1]]) await cashPayment({ userId: actor.id, role: actor.role, bookingId: job.id, tokenVersion: 0, input: { action: 'confirm', amount: '1000', version } }, true);
    const a = { bookingId: job.id, userId: customer.id, role: 'CUSTOMER', session, submissionKey: randomUUID() };
    const { claim } = await submitClaim(a, { description: 'Recurring leak' });
    a.claimId = claim.id;
    if (accept) await changeClaim(asProvider(a), { action: 'accept' });
    return keyed(a);
  }
  const propose = (a, hours = 48) => change(keyed(a), { action: 'propose', appointmentAt: future(hours) });
  const respond = (a, id, action, time) => change(keyed(a), { action, proposalId: id, ...(time && { appointmentAt: time }) });

  await t.test('eligibility, strict inputs and participant-scoped REST authorization', async () => {
    const a = await fixture({ accept: false });
    await assert.rejects(propose(a), { status: 409 });
    assert.deepEqual((await read(a)).schedule.actions, []);
    await changeClaim(asProvider(a), { action: 'reject', reason: 'Not covered' });
    await assert.rejects(propose(a), { status: 409 });
    const f = await fixture();
    assert.equal((await http(null, f)).status, 401);
    assert.equal((await http(outsider, f)).status, 404);
    assert.equal((await http(otherProvider, f, { action: 'propose', appointmentAt: future() })).status, 404);
    assert.equal((await http(customer, f, { action: 'propose', appointmentAt: future() }, 'bad-key')).status, 400);
    assert.equal((await http(customer, f, { action: 'propose', appointmentAt: future(), unexpected: true })).status, 400);
    assert.equal((await http(customer, f, undefined, randomUUID(), '?page=0')).status, 400);
    assert.equal((await http(customer, f, undefined, randomUUID(), '?status=PENDING')).status, 400);
    await assert.rejects(propose({ ...f, session: { tokenVersion: 999 } }), { status: 401 });
    await assert.rejects(propose({ ...f, session: { tokenVersion: 0, expiresAt: Date.now() - 1 } }), { status: 401 });
    await assert.rejects(propose({ ...f, claimId: a.claimId }), { status: 404 });
    await assert.rejects(propose({ ...f, role: 'ADMIN' }), { status: 403 });
  });
  await t.test('future-only instants with calendar and timezone validation', async () => {
    const a = await fixture();
    for (const value of ['2026-02-30T12:00:00Z', '2027-01-01T25:00:00Z', '2027-01-01T12:00', '2027-01-01', 'invalid', '2027-01-01T00:00:00+14:30', null]) {
      await assert.rejects(change(keyed(a), { action: 'propose', appointmentAt: value }), { status: 400 });
    }
    for (const value of [new Date(Date.now() - 1).toISOString(), new Date().toISOString()]) await assert.rejects(change(keyed(a), { action: 'propose', appointmentAt: value }), { status: 400 });
    assert.equal(revisitInstant('2027-01-01T12:00:00+05:00').toISOString(), '2027-01-01T07:00:00.000Z');
    assert.equal(revisitInstant('2027-01-01T12:00:00.1Z').toISOString(), '2027-01-01T12:00:00.100Z');
  });
  await t.test('mutual confirmation, other-participant response and proposal rejection', async () => {
    const a = await fixture();
    const first = await propose(a);
    assert.equal(first.schedule.confirmed, null);
    assert.deepEqual(first.schedule.actions, []);
    assert.deepEqual((await read(asProvider(a))).schedule.actions, ['accept', 'reject', 'counter']);
    for (const action of ['accept', 'reject', 'counter']) await assert.rejects(respond(a, first.proposalId, action, action === 'counter' && future(72)), { status: 403 });
    await assert.rejects(propose(asProvider(a)), { status: 409 });
    await respond(asProvider(a), first.proposalId, 'reject');
    assert.equal((await read(a)).schedule.pending, null);
    assert.equal((await read(a)).schedule.confirmed, null);
    const second = await propose(asProvider(a));
    const accepted = await respond(a, second.proposalId, 'accept');
    assert.equal(accepted.schedule.confirmed.id, second.proposalId);
    assert.equal(accepted.schedule.pending, null);
    const { listLifecycle } = await import('../src/services/customerAlertService.js');
    const notices = (await listLifecycle(a, { limit: 100 })).notifications.filter(n => n.claimId === a.claimId);
    assert.deepEqual(notices.map(n => n.eventKind).sort(), ['CLAIM_ACCEPTED', 'REVISIT_PROPOSE', 'REVISIT_REJECT']);
    assert.equal((await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: a.claimId } })).workflowStatus, 'ACCEPTED');
  });
  await t.test('counter-proposals, pagination and preserved appointments during rescheduling', async () => {
    const a = await fixture();
    await prisma.rating.create({ data: { jobId: a.bookingId, customerId: customer.id, providerId: provider.id, stars: 5,
      writtenReview: 'Original completed service review', publishedAt: new Date(), submissionKey: randomUUID(), payloadHash: 'a'.repeat(64) } });
    const originalSnapshot = () => prisma.job.findUniqueOrThrow({ where: { id: a.bookingId }, include: { request: true, acceptedBid: true, payment: { include: { actions: true } }, rating: true, warranty: true } });
    const { providerEarnings } = await import('../src/services/providerEarningsService.js');
    const before = await originalSnapshot();
    const earningsBefore = await providerEarnings({ userId: provider.id, query: {} });
    const original = await propose(a);
    await respond(asProvider(a), original.proposalId, 'accept');
    const replacement = await propose(asProvider(a), 72);
    assert.equal(replacement.schedule.confirmed.id, original.proposalId);
    const counter = await respond(a, replacement.proposalId, 'counter', future(96));
    assert.equal(counter.schedule.confirmed.id, original.proposalId);
    assert.equal(counter.schedule.pending.proposerRole, 'CUSTOMER');
    assert.equal(counter.schedule.pending.previousProposalId, replacement.proposalId);
    await assert.rejects(respond(asProvider(a), replacement.proposalId, 'accept'), { status: 409 });
    await respond(asProvider(a), counter.proposalId, 'reject');
    assert.equal((await read(a)).schedule.confirmed.id, original.proposalId);
    const next = await propose(a, 120);
    await assert.rejects(respond(asProvider(a), next.proposalId, 'counter', next.schedule.pending.appointmentAt.toISOString()), { status: 400 });
    const confirmed = await respond(asProvider(a), next.proposalId, 'accept');
    assert.equal(confirmed.schedule.confirmed.id, next.proposalId);
    assert.equal((await prisma.warrantyRevisitProposal.findUniqueOrThrow({ where: { id: original.proposalId } })).status, 'REPLACED');
    const history = await read({ ...a, query: { page: '2', limit: '2' } });
    assert.equal(history.history.length, 2);
    assert.equal(history.pagination.total, 4);
    assert.deepEqual(await originalSnapshot(), before);
    assert.deepEqual(await providerEarnings({ userId: provider.id, query: {} }), earningsBefore);
  });
  await t.test('idempotency persists across later actions and withdrawn claims without resurrection', async () => {
    const a = await fixture();
    const input = { action: 'propose', appointmentAt: future() };
    const first = await change(a, input);
    assert.equal((await change(a, input)).replayed, true);
    await assert.rejects(change(a, { ...input, appointmentAt: future(72) }), { status: 409 });
    const responseArgs = keyed(asProvider(a));
    const accept = { action: 'accept', proposalId: first.proposalId };
    await change(responseArgs, accept);
    assert.equal((await change(responseArgs, accept)).replayed, true);
    await assert.rejects(change(keyed(asProvider(a)), accept), { status: 409 });
    await changeClaim(a, { action: 'withdraw' });
    const replay = await change(responseArgs, accept);
    assert.equal(replay.replayed, true);
    assert.equal(replay.schedule.confirmed, null);
    assert.deepEqual(replay.schedule.actions, []);
    await assert.rejects(propose(a), { status: 409 });
    assert.equal((await read(a)).history[0].status, 'CANCELLED');
  });
  await t.test('concurrent proposals, same-key replays and conflicting responses serialize', async () => {
    const a = await fixture();
    const input = { action: 'propose', appointmentAt: future() };
    const same = await Promise.all([change(a, input), change(a, input)]);
    assert.equal(same.filter(r => !r.replayed).length, 1);
    assert.equal(same[0].proposalId, same[1].proposalId);
    const responses = await Promise.allSettled([respond(asProvider(a), same[0].proposalId, 'accept'), respond(asProvider(a), same[0].proposalId, 'reject')]);
    assert.equal(responses.filter(r => r.status === 'fulfilled').length, 1);
    const b = await fixture();
    const proposals = await Promise.allSettled([propose(b), propose(asProvider(b), 72)]);
    assert.equal(proposals.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await prisma.warrantyRevisitProposal.count({ where: { claimId: b.claimId, status: 'PENDING' } }), 1);
  });
  await t.test('database uniqueness and retained immutable proposal history', async () => {
    const a = await fixture();
    const first = await propose(a);
    const row = await prisma.warrantyRevisitProposal.findUniqueOrThrow({ where: { id: first.proposalId } });
    const duplicate = { ...row }; delete duplicate.id;
    await assert.rejects(prisma.warrantyRevisitProposal.create({ data: duplicate }));
    await assert.rejects(prisma.warrantyRevisitProposal.update({ where: { id: row.id }, data: { appointmentAt: new Date(future(100)) } }));
    await assert.rejects(prisma.warrantyRevisitProposal.delete({ where: { id: row.id } }));
    await respond(asProvider(a), first.proposalId, 'accept');
    await assert.rejects(prisma.warrantyRevisitProposal.create({ data: { ...duplicate, status: 'CONFIRMED', responderId: provider.id, respondedAt: new Date() } }));
    const log = await prisma.warrantyRevisitAction.findFirstOrThrow({ where: { claimId: a.claimId } });
    await assert.rejects(prisma.warrantyRevisitAction.update({ where: { id: log.id }, data: { action: 'reject' } }));
  });
  await t.test('failed acceptance rolls back appointment replacement and withdrawal cancellation', async () => {
    const a = await fixture();
    const original = await propose(a);
    await respond(asProvider(a), original.proposalId, 'accept');
    const replacement = await propose(a, 72);
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fixly_test_revisit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced revisit failure'; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER revisit_test_failure BEFORE INSERT ON "WarrantyRevisitAction" FOR EACH ROW EXECUTE FUNCTION fixly_test_revisit_failure()`);
    try {
      await assert.rejects(respond(asProvider(a), replacement.proposalId, 'accept'));
      const schedule = (await read(a)).schedule;
      assert.equal(schedule.confirmed.id, original.proposalId);
      assert.equal(schedule.pending.id, replacement.proposalId);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER revisit_test_failure ON "WarrantyRevisitAction"');
      await prisma.$executeRawUnsafe('DROP FUNCTION fixly_test_revisit_failure()');
    }
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fixly_test_withdraw_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."workflowStatus" = 'WITHDRAWN' THEN RAISE EXCEPTION 'forced withdrawal failure'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER revisit_withdraw_test_failure BEFORE UPDATE ON "WarrantyClaim" FOR EACH ROW EXECUTE FUNCTION fixly_test_withdraw_failure()`);
    try {
      await assert.rejects(changeClaim(a, { action: 'withdraw' }));
      const schedule = (await read(a)).schedule;
      assert.equal(schedule.confirmed.id, original.proposalId);
      assert.equal(schedule.pending.id, replacement.proposalId);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER revisit_withdraw_test_failure ON "WarrantyClaim"');
      await prisma.$executeRawUnsafe('DROP FUNCTION fixly_test_withdraw_failure()');
    }
  });
  await t.test('withdrawal cancels pending and confirmed appointments, including concurrent acceptance', async () => {
    const a = await fixture();
    const confirmed = await propose(a);
    await respond(asProvider(a), confirmed.proposalId, 'accept');
    const pending = await propose(asProvider(a), 72);
    await changeClaim(a, { action: 'withdraw' });
    const view = await read(a);
    assert.equal(view.schedule.pending, null);
    assert.equal(view.schedule.confirmed, null);
    assert.ok(view.history.every(p => p.status === 'CANCELLED'));
    await assert.rejects(respond(a, pending.proposalId, 'accept'), { status: 409 });
    const b = await fixture();
    const proposal = await propose(b);
    await Promise.allSettled([respond(asProvider(b), proposal.proposalId, 'accept'), changeClaim(b, { action: 'withdraw' })]);
    assert.equal((await read(b)).schedule.confirmed, null);
    assert.equal((await read(b)).schedule.pending, null);
    assert.equal((await claimHistory(b)).claims[0].status, 'WITHDRAWN');
    const c = await fixture();
    await Promise.allSettled([propose(c), changeClaim(c, { action: 'withdraw' })]);
    assert.equal((await read(c)).schedule.pending, null);
  });
  await t.test('expired warranties remain schedulable, historical claims remain unchanged, original records stay intact', async () => {
    const a = await fixture({ expired: true });
    const snapshot = () => prisma.job.findUniqueOrThrow({ where: { id: a.bookingId }, include: { payment: true, rating: true, acceptedBid: true, warranty: { include: { claims: true } } } });
    const before = await snapshot();
    const proposal = await propose(a);
    await respond(asProvider(a), proposal.proposalId, 'accept');
    assert.deepEqual(await snapshot(), before);
    const historical = await fixture({ expired: true, legacy: true });
    const old = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: historical.claimId } });
    assert.equal((await read(historical)).schedule.eligible, false);
    await assert.rejects(propose(historical), { status: 409 });
    assert.deepEqual(await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: historical.claimId } }), old);
  });
  await t.test('stale appointment times cannot be accepted and deferred claim states block scheduling', async () => {
    const a = await fixture();
    // Insert a previously proposed time already in the past, with its original earlier creation instant.
    const row = await prisma.warrantyRevisitProposal.create({ data: { claimId: a.claimId, proposerId: customer.id, proposerRole: 'CUSTOMER', createdAt: new Date(Date.now() - 120000), appointmentAt: new Date(Date.now() - 60000) } });
    const view = await read(asProvider(a));
    assert.deepEqual(view.schedule.actions, ['reject', 'counter']);
    await assert.rejects(respond(asProvider(a), row.id, 'accept'), { status: 409 });
    await respond(asProvider(a), row.id, 'counter', future());
    for (const workflowStatus of ['REPAIR_STARTED', 'ESCALATED']) {
      await prisma.warrantyClaim.update({ where: { id: a.claimId }, data: { workflowStatus } });
      assert.deepEqual((await read(a)).schedule.actions, []);
      await assert.rejects(propose(a), { status: 409 });
    }
  });
  await t.test('REST writes publish participant-only real-time invalidations', async () => {
    const a = await fixture();
    const sockets = [customer, provider, outsider].map(actor => connectSocket(`${base}/booking-location`, { auth: { token: token(actor) }, transports: ['websocket'], forceNew: true, autoConnect: false }));
    socketClients.push(...sockets);
    await Promise.all(sockets.map(s => { const connected = once(s, 'connect'); s.connect(); return connected; }));
    const outsiderEvents = [];
    sockets[2].on('warranty:changed', e => outsiderEvents.push(e));
    const changes = sockets.slice(0, 2).map(s => once(s, 'warranty:changed', { signal: AbortSignal.timeout(5000) }));
    const result = await http(customer, a, { action: 'propose', appointmentAt: future() });
    assert.equal(result.status, 200);
    for (const [event] of await Promise.all(changes)) assert.equal(event.bookingId, a.bookingId);
    assert.equal(outsiderEvents.length, 0);
    const view = await http(provider, a);
    assert.equal(view.body.schedule.pending.id, result.body.proposalId);
    const acceptanceEvents = sockets.slice(0, 2).map(s => once(s, 'warranty:changed', { signal: AbortSignal.timeout(5000) }));
    const accepted = await http(provider, a, { action: 'accept', proposalId: result.body.proposalId });
    await Promise.all(acceptanceEvents);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.schedule.confirmed.id, result.body.proposalId);
  });
});
