import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as connectSocket } from '../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js';

const url = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;
test('separate warranty repair tracking on real PostgreSQL', { skip: !url, timeout: 90000 }, async t => {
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
  const { submitClaim, changeClaim } = await import('../src/services/warrantyClaimService.js');
  const { changeRevisitSchedule: change, getRevisitSchedule: read } = await import('../src/services/warrantyRevisitService.js');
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
  const future = (hours = 48) => new Date(Date.now() + hours * 3600000).toISOString();
  const asProvider = a => ({ ...a, userId: provider.id, role: 'PROVIDER' });
  const keyed = a => ({ ...a, submissionKey: randomUUID() });
  async function fixture({ accept = true, expired = false, legacy = false } = {}) {
    const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id, description: 'Repair', detailedAddress: 'Private', serviceArea: 'Islamabad', latitude: 33.72, longitude: 73.08, locationSource: 'MAP_PIN', status: 'OPEN', biddingDeadline: new Date(Date.now() + 3600000) } });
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

  const { changeWarrantyRepair: move, getWarrantyRepair: track, submitWarrantyRepairEvidence: evidence, cleanWarrantyEvidence } = await import('../src/services/warrantyRepairService.js');
  const { getWarrantyLocation: location, setWarrantySharing: sharing, recordWarrantyLocation: position, getWarrantyRoadRoute: route, cleanWarrantyLocations } = await import('../src/services/warrantyRepairLocationService.js');
  const { default: cloudinary } = await import('../src/config/cloudinary.js');
  const { default: sharp } = await import('sharp');
  const { Writable } = await import('node:stream');
  const originalUpload = cloudinary.uploader.upload_stream, originalDestroy = cloudinary.uploader.destroy;
  cloudinary.config({ cloud_name: 'fixture', api_key: 'fixture', api_secret: 'fixture' });
  cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); } });
  cloudinary.uploader.destroy = async () => ({ result: 'ok' });
  t.after(() => { cloudinary.uploader.upload_stream = originalUpload; cloudinary.uploader.destroy = originalDestroy; });
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
  const photos = [{ buffer: png }];
  const actor = (a, role = 'PROVIDER') => ({ id: role === 'PROVIDER' ? provider.id : customer.id, role, tokenVersion: 0 });
  const action = (a, input, providerAction = false) => move(keyed(providerAction ? asProvider(a) : a), input);
  const upload = (a, after = false, outcome = 'RESOLVED') => evidence(keyed(asProvider(a)), { description: after ? 'Warranty repair outcome' : 'Recurring defect before repair', ...(after && { outcome }) }, photos, after ? 'AFTER' : 'BEFORE');
  async function appointment(options) {
    const a = await fixture(options);
    const p = await propose(a);
    await respond(asProvider(a), p.proposalId, 'accept');
    a.appointmentId = p.proposalId;
    return a;
  }
  async function travel(a) {
    const r = await action(a, { action: 'start-journey', appointmentId: a.appointmentId }, true);
    a.journeyId = r.journey.id;
    return r;
  }
  async function ready(a) {
    await travel(a);
    await action(a, { action: 'arrival' }, true);
    return action(a, { action: 'identity', decision: 'CONFIRMED' });
  }
  async function trackingHttp(who, a, method = 'GET', input, suffix = '', key = randomUUID()) {
    const endpoint = who?.role === 'PROVIDER' ? 'provider/warranty-claims' : 'customer/warranties';
    const res = await fetch(`${base}/api/${endpoint}/${a.bookingId}/claims/${a.claimId}/tracking${suffix}`, { method,
      headers: { ...(who && { Authorization: `Bearer ${token(who)}` }), 'Idempotency-Key': key,
        ...(!(input instanceof FormData) && { 'Content-Type': 'application/json' }) },
      ...(input !== undefined && { body: input instanceof FormData ? input : JSON.stringify(input) }) });
    return { status: res.status, body: await res.json() };
  }
  await t.test('eligibility, participants, sessions and historical claims', async () => {
    const a = await fixture();
    await assert.rejects(action(a, { action: 'start-journey', appointmentId: randomUUID() }, true), { status: 409 });
    assert.equal((await trackingHttp(outsider, a)).status, 404);
    assert.equal((await trackingHttp(otherProvider, a, 'POST', { action: 'arrival' })).status, 404);
    assert.equal((await trackingHttp(null, a)).status, 401);
    assert.equal((await trackingHttp(customer, a, 'POST', { action: 'arrival' })).status, 403);
    assert.equal((await trackingHttp(provider, a, 'POST', { action: 'arrival', extra: true })).status, 400);
    await assert.rejects(move({ ...asProvider(a), session: { tokenVersion: 999 }, submissionKey: randomUUID() }, { action: 'arrival' }), { status: 403 });
    const legacy = await fixture({ expired: true, legacy: true });
    assert.equal((await track(legacy)).journey, null);
    await assert.rejects(action(legacy, { action: 'start-journey', appointmentId: randomUUID() }, true), { status: 409 });
    const unaccepted = await fixture({ accept: false });
    await assert.rejects(action(unaccepted, { action: 'start-journey', appointmentId: randomUUID() }, true), { status: 409 });
  });
  await t.test('complete resolved lifecycle preserves original booking, review, payment, earnings and completed-job statistics', async () => {
    const a = await appointment();
    await prisma.rating.create({ data: { jobId: a.bookingId, customerId: customer.id, providerId: provider.id, stars: 5, writtenReview: 'Original review', publishedAt: new Date(), submissionKey: randomUUID(), payloadHash: 'a'.repeat(64) } });
    const snapshot = async () => ({ job: await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId }, include: { request: true, acceptedBid: true, payment: { include: { actions: true } }, rating: true, warranty: true, repairEvidence: true } }), profile: await prisma.providerProfile.findUniqueOrThrow({ where: { userId: provider.id } }),
      completed: await prisma.job.count({ where: { providerId: provider.id, status: 'COMPLETED' } }) });
    const { providerEarnings } = await import('../src/services/providerEarningsService.js');
    const before = await snapshot(), earnings = await providerEarnings({ userId: provider.id, query: {} });
    const startArgs = keyed(asProvider(a)), startBody = { action: 'start-journey', appointmentId: a.appointmentId };
    const started = await move(startArgs, startBody); a.journeyId = started.journey.id;
    assert.equal((await move(startArgs, startBody)).replayed, true);
    assert.equal(started.journey.stage, 'ON_THE_WAY');
    await assert.rejects(upload(a), { status: 409 });
    await action(a, { action: 'arrival' }, true);
    await action(a, { action: 'identity', decision: 'CONFIRMED' });
    const beforeKey = keyed(asProvider(a));
    const beforeInput = { description: 'Initial warranty defect' };
    const begun = await evidence(beforeKey, beforeInput, photos, 'BEFORE');
    assert.equal(begun.journey.stage, 'REPAIR_STARTED');
    assert.equal(begun.claimStatus, 'REPAIR_STARTED');
    assert.equal((await evidence(beforeKey, beforeInput, photos, 'BEFORE')).replayed, true);
    await assert.rejects(changeClaim(a, { action: 'withdraw' }), { status: 409 });
    await assert.rejects(action(a, { action: 'confirm-completion' }), { status: 409 });
    const outcome = await upload(a, true);
    assert.equal(outcome.journey.stage, 'SERVICE_OUTCOME');
    assert.equal(outcome.journey.successfullyResolved, false);
    assert.equal(outcome.journey.evidence.length, 2);
    assert.ok(outcome.journey.evidence.every(e => e.photos[0].url.includes('signature=')));
    const confirmArgs = keyed(a);
    const done = await move(confirmArgs, { action: 'confirm-completion' });
    assert.equal(done.claimStatus, 'CLOSED');
    assert.equal(done.journey.successfullyResolved, true);
    assert.equal((await move(confirmArgs, { action: 'confirm-completion' })).replayed, true);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await providerEarnings({ userId: provider.id, query: {} }), earnings);
    await assert.rejects(action(a, { action: 'concern', reason: 'Too late' }), { status: 409 });
  });
  await t.test('identity mismatch is immutable, blocks repair start and remains available after withdrawal', async () => {
    const a = await appointment(); await travel(a); await action(a, { action: 'arrival' }, true);
    const reportArgs = keyed(a), report = { action: 'identity', decision: 'MISMATCH', reason: 'Different person', description: 'Does not match the assigned profile.' };
    const mismatch = await move(reportArgs, report);
    assert.equal(mismatch.journey.stage, 'IDENTITY_MISMATCH');
    assert.equal(mismatch.journey.escalationPending, true);
    assert.equal((await move(reportArgs, report)).replayed, true);
    await assert.rejects(action(a, { action: 'identity', decision: 'CONFIRMED' }), { status: 409 });
    await assert.rejects(upload(a), { status: 409 });
    await changeClaim(a, { action: 'withdraw' });
    const j = (await track(a)).journey;
    assert.equal(j.stage, 'WITHDRAWN'); assert.equal(j.identityMismatchReason, report.reason); assert.equal(j.startedAt, null);
  });
  await t.test('partial and unresolved outcomes cannot close, and resolved outcomes with concerns remain open', async () => {
    for (const outcome of ['PARTIALLY_RESOLVED', 'UNRESOLVED', 'RESOLVED']) {
      const a = await appointment(); await ready(a); await upload(a); await upload(a, true, outcome);
      if (outcome === 'RESOLVED') await action(a, { action: 'concern', reason: 'Problem returned immediately', description: 'Still leaking.' });
      await assert.rejects(action(a, { action: 'confirm-completion' }), { status: 409 });
      const view = await track(a);
      assert.equal(view.claimStatus, 'REPAIR_STARTED'); assert.equal(view.journey.stage, 'SERVICE_OUTCOME');
      assert.equal(view.journey.escalationPending, true); assert.equal(view.journey.completedAt, null);
      await assert.rejects(upload(a, true, 'RESOLVED'), { status: 409 });
    }
  });
  await t.test('workmanship is free and additional parts require an explicit separate customer agreement', async () => {
    const a = await appointment(); await ready(a);
    await assert.rejects(action(a, { action: 'propose-parts', description: 'labour', amount: '1' }), { status: 403 });
    const proposed = await action(a, { action: 'propose-parts', description: 'Replacement valve only', amount: '1250.00' }, true);
    assert.equal(proposed.journey.parts[0].status, 'PENDING');
    await assert.rejects(action(a, { action: 'propose-parts', description: 'Other part', amount: '50' }, true), { status: 409 });
    await upload(a);
    await assert.rejects(upload(a, true), { status: 409 });
    const accepted = await action(a, { action: 'accept-parts', agreementId: proposed.journey.parts[0].id });
    assert.equal(accepted.journey.parts[0].amount, '1250.00'); assert.equal(accepted.journey.parts[0].status, 'ACCEPTED');
    await assert.rejects(prisma.warrantyPartsAgreement.update({ where: { id: proposed.journey.parts[0].id }, data: { amount: '9999' } }));
    const p2 = await action(a, { action: 'propose-parts', description: 'Optional second component', amount: '10' }, true);
    await action(a, { action: 'reject-parts', agreementId: p2.journey.parts[1].id });
    await upload(a, true);
    assert.equal(await prisma.payment.count({ where: { jobId: a.bookingId } }), 1);
    assert.equal((await prisma.payment.findUniqueOrThrow({ where: { jobId: a.bookingId } })).amount.toFixed(2), '1000.00');
  });
  await t.test('withdrawal during travel, arrival and identity confirmation cancels appointments and stops location', async () => {
    for (const stage of ['ON_THE_WAY', 'ARRIVED', 'IDENTITY_CONFIRMED']) {
      const a = await appointment(); await travel(a);
      const lease = randomUUID(); await sharing(actor(a), a.journeyId, { enabled: true, lease, revision: null });
      await position(actor(a), a.journeyId, { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() });
      if (stage !== 'ON_THE_WAY') await action(a, { action: 'arrival' }, true);
      if (stage === 'IDENTITY_CONFIRMED') await action(a, { action: 'identity', decision: 'CONFIRMED' });
      await changeClaim(a, { action: 'withdraw' });
      assert.equal((await track(a)).journey.stage, 'WITHDRAWN');
      assert.deepEqual((await location(actor(a), a.journeyId)).participants, []);
      assert.equal(await prisma.warrantyRepairLocation.count({ where: { journeyId: a.journeyId } }), 0);
      assert.equal((await read(a)).schedule.confirmed, null);
      await assert.rejects(upload(a), { status: 409 });
      await assert.rejects(position(actor(a), a.journeyId, { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() }), { status: 409 });
    }
  });
  await t.test('location consent, fresh versus last-known positions, expiry, ownership and cleanup', async () => {
    const a = await appointment(); await travel(a);
    const p = actor(a), c = actor(a, 'CUSTOMER');
    assert.ok((await location(p, a.journeyId)).participants.every(person => !person.sharing && person.position === null));
    await assert.rejects(location({ ...p, id: otherProvider.id }, a.journeyId), { status: 404 });
    await assert.rejects(position(p, a.journeyId, { lease: randomUUID(), latitude: 33.7, longitude: 73, accuracy: 10, capturedAt: Date.now() }), { status: 409 });
    const lease = randomUUID();
    const grant = await sharing(p, a.journeyId, { enabled: true, lease, revision: null });
    assert.equal((await sharing(p, a.journeyId, { enabled: true, lease, revision: null })).changed, false);
    const sample = { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() };
    await position(p, a.journeyId, sample);
    const visible = (await location(c, a.journeyId)).participants.find(person => person.role === 'PROVIDER');
    assert.equal(visible.sharing, true); assert.equal(visible.position.latitude, 33.7);
    assert.equal((await position(p, a.journeyId, sample)).accepted, false);
    assert.equal((await sharing(p, a.journeyId, { enabled: false, lease: randomUUID() })).changed, false);
    await sharing(c, a.journeyId, { enabled: false, lease: null });
    assert.equal((await location(c, a.journeyId)).participants.find(person => person.role === 'PROVIDER').sharing, true);
    await prisma.warrantyRepairLocation.update({ where: { journeyId_role: { journeyId: a.journeyId, role: 'PROVIDER' } }, data: { position: { ...sample, capturedAt: Date.now() - 35000 } } });
    const stale = (await location(c, a.journeyId)).participants.find(person => person.role === 'PROVIDER').position;
    assert.ok(stale.freshUntil <= Date.now()); assert.ok(stale.visibleUntil > Date.now());
    await prisma.warrantyRepairLocation.update({ where: { journeyId_role: { journeyId: a.journeyId, role: 'PROVIDER' } }, data: { expiresAt: new Date(Date.now() - 1) } });
    assert.equal((await location(c, a.journeyId)).participants.find(person => person.role === 'PROVIDER').position, null);
    await assert.rejects(sharing(p, a.journeyId, { enabled: true, lease, revision: grant.revision }), { status: 409 });
    await cleanWarrantyLocations();
    assert.equal((await prisma.warrantyRepairLocation.findUniqueOrThrow({ where: { journeyId_role: { journeyId: a.journeyId, role: 'PROVIDER' } } })).position, null);
  });
  await t.test('OSRM route and ETA require fresh consented provider locations and vanish on revocation', async () => {
    const a = await appointment(); await travel(a);
    const p = actor(a), lease = randomUUID();
    const previous = process.env.BOOKING_OSRM_URL;
    const osrm = createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 5000, duration: 600, geometry: { type: 'LineString', coordinates: [[73.05, 33.7], [73.08, 33.72]] } }] })); });
    osrm.listen(0, '127.0.0.1'); await once(osrm, 'listening');
    process.env.BOOKING_OSRM_URL = `http://127.0.0.1:${osrm.address().port}`;
    try {
      assert.equal((await route(p, a.journeyId)).route, null);
      await sharing(p, a.journeyId, { enabled: true, lease, revision: null });
      const sample = { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() };
      await position(p, a.journeyId, sample);
      assert.equal((await route(p, a.journeyId)).route.durationSeconds, 600);
      await sharing(p, a.journeyId, { enabled: false, lease });
      assert.equal((await route(p, a.journeyId)).route, null);
      await action(a, { action: 'arrival' }, true);
      await assert.rejects(route(p, a.journeyId), { status: 409 });
    } finally { await new Promise(resolve => osrm.close(resolve)); if (previous === undefined) delete process.env.BOOKING_OSRM_URL; else process.env.BOOKING_OSRM_URL = previous; }
  });
  await t.test('secure evidence validation, multipart HTTP, upload failures and retry cleanup', async () => {
    const a = await appointment(); await ready(a);
    await assert.rejects(evidence(keyed(asProvider(a)), { description: 'Invalid' }, [{ buffer: Buffer.from('not a photo') }], 'BEFORE'), { status: 400 });
    await assert.rejects(evidence(keyed(asProvider(a)), { description: 'No photos' }, [], 'BEFORE'), { status: 400 });
    cloudinary.uploader.upload_stream = (_options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { cb(new Error('offline')); done(); } });
    await assert.rejects(upload(a), { status: 503 });
    const batch = await prisma.warrantyRepairEvidence.findFirstOrThrow({ where: { journeyId: a.journeyId, stage: 'BEFORE' } });
    assert.equal(batch.state, 'CLEANUP'); assert.equal((await track(a)).journey.startedAt, null);
    await prisma.warrantyRepairEvidence.update({ where: { id: batch.id }, data: { cleanupAt: new Date(Date.now() - 1) } });
    await cleanWarrantyEvidence(); assert.equal(await prisma.warrantyRepairEvidence.count({ where: { id: batch.id } }), 0);
    cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); } });
    const form = new FormData(); form.append('description', 'Multipart before repair'); form.append('photos', new Blob([png], { type: 'image/png' }), 'photo.png');
    const uploaded = await trackingHttp(provider, a, 'POST', form, '/before');
    assert.equal(uploaded.status, 200); assert.equal(uploaded.body.journey.stage, 'REPAIR_STARTED');
    assert.equal((await trackingHttp(outsider, a)).status, 404);
  });
  await t.test('concurrent transitions, scheduling freeze, and withdrawal versus upload finalization', async () => {
    const a = await appointment();
    const input = { action: 'start-journey', appointmentId: a.appointmentId }, args = keyed(asProvider(a));
    const starts = await Promise.all([move(args, input), move(args, input)]);
    a.journeyId = starts[0].journey.id; assert.equal(starts.filter(r => !r.replayed).length, 1);
    await assert.rejects(propose(a), { status: 409 });
    assert.equal((await read(a)).schedule.eligible, false);
    const identity = await Promise.allSettled([action(a, { action: 'arrival' }, true), changeClaim(a, { action: 'withdraw' })]);
    assert.ok(identity.some(r => r.status === 'fulfilled'));
    assert.equal((await track(a)).journey.stage, 'WITHDRAWN');
    const b = await appointment(); await ready(b);
    let release, uploaded;
    const waiting = new Promise(resolve => { uploaded = resolve; });
    const original = cloudinary.uploader.upload_stream;
    cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { release = () => { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); }; uploaded(); } });
    const pending = upload(b); await waiting; await changeClaim(b, { action: 'withdraw' }); release();
    await assert.rejects(pending, { status: 409 }); cloudinary.uploader.upload_stream = original;
    assert.equal((await track(b)).journey.stage, 'WITHDRAWN');
    assert.equal((await prisma.warrantyRepairEvidence.findFirstOrThrow({ where: { journeyId: b.journeyId } })).state, 'CLEANUP');
  });
  await t.test('conflicting identity decisions, scheduling versus travel, and completion versus concern serialize', async () => {
    const a = await appointment();
    const race = await Promise.allSettled([travel(a), propose(a)]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    const b = await appointment(); await travel(b); await action(b, { action: 'arrival' }, true);
    const identities = await Promise.allSettled([action(b, { action: 'identity', decision: 'CONFIRMED' }), action(b, { action: 'identity', decision: 'MISMATCH', reason: 'Different person' })]);
    assert.equal(identities.filter(r => r.status === 'fulfilled').length, 1);
    const c = await appointment(); await ready(c);
    const starts = await Promise.allSettled([upload(c), upload(c)]);
    assert.ok(starts.some(r => r.status === 'fulfilled'));
    assert.equal(await prisma.warrantyRepairEvidence.count({ where: { journeyId: c.journeyId, stage: 'BEFORE', state: 'FINALIZED' } }), 1);
    await upload(c, true);
    const completion = await Promise.allSettled([action(c, { action: 'confirm-completion' }), action(c, { action: 'concern', reason: 'Repair still leaks' })]);
    assert.equal(completion.filter(r => r.status === 'fulfilled').length, 1);
    const current = (await track(c)).journey;
    assert.ok(!(current.concernAt && current.successfullyResolved));
  });
  await t.test('database failure rolls back completion and evidence finalization, and finalized reports cannot be edited', async () => {
    const a = await appointment(); await ready(a);
    await prisma.$executeRawUnsafe(`CREATE FUNCTION repair_test_fail_start() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.stage = 'REPAIR_STARTED' THEN RAISE EXCEPTION 'forced start failure'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER repair_test_start_failure BEFORE UPDATE ON "WarrantyRepairJourney" FOR EACH ROW EXECUTE FUNCTION repair_test_fail_start()`);
    try {
      await assert.rejects(upload(a));
      assert.equal((await track(a)).journey.stage, 'IDENTITY_CONFIRMED');
      assert.equal(await prisma.warrantyRepairEvidence.count({ where: { journeyId: a.journeyId, state: 'FINALIZED' } }), 0);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER repair_test_start_failure ON "WarrantyRepairJourney"');
      await prisma.$executeRawUnsafe('DROP FUNCTION repair_test_fail_start()');
    }
    await upload(a); await upload(a, true);
    const saved = await prisma.warrantyRepairEvidence.findFirstOrThrow({ where: { journeyId: a.journeyId, state: 'FINALIZED' } });
    await assert.rejects(prisma.warrantyRepairEvidence.update({ where: { id: saved.id }, data: { description: 'Changed history' } }));
    await prisma.$executeRawUnsafe(`CREATE FUNCTION repair_test_fail_close() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."workflowStatus" = 'CLOSED' THEN RAISE EXCEPTION 'forced close failure'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER repair_test_close_failure BEFORE UPDATE ON "WarrantyClaim" FOR EACH ROW EXECUTE FUNCTION repair_test_fail_close()`);
    try {
      await assert.rejects(action(a, { action: 'confirm-completion' }));
      const view = await track(a);
      assert.equal(view.journey.stage, 'SERVICE_OUTCOME'); assert.equal(view.journey.completedAt, null); assert.equal(view.claimStatus, 'REPAIR_STARTED');
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER repair_test_close_failure ON "WarrantyClaim"');
      await prisma.$executeRawUnsafe('DROP FUNCTION repair_test_fail_close()');
    }
    await action(a, { action: 'confirm-completion' });
  });
  await t.test('accepted timely claims remain repairable after the original warranty expires', async () => {
    const a = await appointment({ expired: true });
    const original = await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId } });
    await ready(a); await upload(a); await upload(a, true); await action(a, { action: 'confirm-completion' });
    assert.equal((await track(a)).journey.successfullyResolved, true);
    assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId } }), original);
  });
  await t.test('normal booking evidence upload, cleanup and completion still work with shared infrastructure', async () => {
    const previousEnv = process.env.NODE_ENV, previousPreview = process.env.JOB_JOURNEY_PREVIEW_ENABLED;
    process.env.NODE_ENV = 'development'; process.env.JOB_JOURNEY_PREVIEW_ENABLED = 'true';
    const { startJourney, markArrival, decideIdentity } = await import('../src/services/bookingService.js');
    const { submitBeforeRepairEvidence, submitAfterRepairEvidence, cleanRepairEvidence } = await import('../src/services/repairEvidenceService.js');
    try {
      const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id, description: 'Normal service regression', detailedAddress: 'Private', serviceArea: 'Islamabad', status: 'OPEN', biddingDeadline: new Date(Date.now() + 3600000) } });
      const bid = await submitProviderBid({ userId: provider.id, requestId: request.id, tokenVersion: 0, input: { price: '1000', note: 'Normal repair proposal' } });
      const { job } = await acceptCustomerBid({ userId: customer.id, requestId: request.id, bidId: bid.id, input: {} });
      const args = { userId: provider.id, role: 'PROVIDER', bookingId: job.id, tokenVersion: 0, session, input: {} };
      await startJourney(args); await markArrival(args);
      await decideIdentity({ ...args, userId: customer.id, role: 'CUSTOMER', input: { decision: 'CONFIRMED' } });
      const original = cloudinary.uploader.upload_stream;
      cloudinary.uploader.upload_stream = (_options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { cb(new Error('normal upload offline')); done(); } });
      try { await assert.rejects(submitBeforeRepairEvidence({ ...args, submissionKey: randomUUID() }, { description: 'Before normal repair' }, photos), { status: 503 }); }
      finally { cloudinary.uploader.upload_stream = original; }
      const failed = await prisma.repairEvidence.findFirstOrThrow({ where: { jobId: job.id, state: 'CLEANUP' } });
      await prisma.repairEvidence.update({ where: { id: failed.id }, data: { cleanupAt: new Date(Date.now() - 1) } });
      await cleanRepairEvidence();
      assert.equal(await prisma.repairEvidence.count({ where: { id: failed.id } }), 0);
      const before = await submitBeforeRepairEvidence({ ...args, submissionKey: randomUUID() }, { description: 'Before normal repair' }, photos);
      assert.equal(before.booking.status, 'IN_PROGRESS');
      await submitAfterRepairEvidence({ ...args, submissionKey: randomUUID() }, { description: 'Normal repair completed', outcome: 'RESOLVED' }, photos);
      const done = await confirmCompletion({ userId: customer.id, bookingId: job.id, input: {}, session });
      assert.equal(done.booking.status, 'COMPLETED');
      assert.equal(await prisma.repairEvidence.count({ where: { jobId: job.id, state: 'FINALIZED' } }), 2);
    } finally {
      if (previousEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousEnv;
      if (previousPreview === undefined) delete process.env.JOB_JOURNEY_PREVIEW_ENABLED; else process.env.JOB_JOURNEY_PREVIEW_ENABLED = previousPreview;
    }
  });
  await t.test('authenticated warranty sockets deliver only invalidations to authorized participants', async () => {
    const a = await appointment(); await travel(a);
    const clients = [customer, provider, outsider].map(who => connectSocket(`${base}/booking-location`, { auth: { token: token(who) }, transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false }));
    socketClients.push(...clients);
    await Promise.all(clients.map(s => { const wait = once(s, 'connect'); s.connect(); return wait; }));
    const subscribe = (socket, channel) => new Promise(resolve => socket.emit(`${channel}:subscribe`, a.journeyId, resolve));
    assert.equal((await subscribe(clients[0], 'warranty-journey')).ok, true);
    assert.equal((await subscribe(clients[1], 'warranty-journey')).ok, true);
    assert.equal((await subscribe(clients[2], 'warranty-journey')).status, 404);
    assert.equal((await subscribe(clients[0], 'warranty-location')).ok, true);
    const changes = clients.slice(0, 2).map(s => once(s, 'warranty-journey:changed', { signal: AbortSignal.timeout(5000) }));
    const ended = once(clients[0], 'warranty-location:changed', { signal: AbortSignal.timeout(5000) });
    const response = await trackingHttp(provider, a, 'POST', { action: 'arrival' });
    assert.equal(response.status, 200);
    for (const [event] of await Promise.all(changes)) assert.deepEqual(event, { bookingId: a.journeyId });
    assert.deepEqual((await ended)[0], { bookingId: a.journeyId });
    assert.equal((await location(actor(a), a.journeyId)).eligible, false);
  });
});
