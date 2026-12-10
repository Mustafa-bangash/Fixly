import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as connectSocket } from '../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js';

const url = process.env.FIXLY_BOOKING_TEST_DATABASE_URL;
test('warranty dispute escalation on real disposable PostgreSQL', { skip: !url, timeout: 90000 }, async t => {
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

  const { changeWarrantyRepair: move, getWarrantyRepair: track, submitWarrantyRepairEvidence: evidence } = await import('../src/services/warrantyRepairService.js');
  const { getWarrantyLocation: location, setWarrantySharing: sharing, recordWarrantyLocation: position, getWarrantyRoadRoute: route } = await import('../src/services/warrantyRepairLocationService.js');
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
  const { escalateWarrantyClaim: escalate, getWarrantyDisputes: disputes, disputeEligibility, cleanWarrantyDisputeEvidence } = await import('../src/services/warrantyDisputeService.js');
  const body = (reason = 'PROVIDER_REJECTION') => ({ reason, description: 'Please review this warranty issue and the saved service history.' });
  const submit = (a, reason = 'PROVIDER_REJECTION', files = []) => escalate(keyed(a), body(reason), files);
  async function rejected() { const a = await fixture({ accept: false }); await changeClaim(asProvider(a), { action: 'reject', reason: 'Outside workmanship coverage' }); return a; }
  async function overdue() {
    const a = await fixture({ expired: true });
    const createdAt = new Date(Date.now() - 25 * 3600000);
    await prisma.warrantyClaim.update({ where: { id: a.claimId }, data: { workflowStatus: 'SUBMITTED', status: 'SUBMITTED', respondedAt: null, createdAt, responseDueAt: new Date(+createdAt + 86400000) } });
    return a;
  }
  async function missed() {
    const a = await fixture({ expired: true });
    const p = await prisma.warrantyRevisitProposal.create({ data: { claimId: a.claimId, proposerId: customer.id, proposerRole: 'CUSTOMER', status: 'CONFIRMED', appointmentAt: new Date(Date.now() - 60000), createdAt: new Date(Date.now() - 3600000), respondedAt: new Date(Date.now() - 3500000), responderId: provider.id } });
    a.appointmentId = p.id; return a;
  }
  async function http(who, a, input, key = randomUUID(), query = '') {
    const endpoint = who?.role === 'PROVIDER' ? 'provider/warranty-claims' : 'customer/warranties';
    const res = await fetch(`${base}/api/${endpoint}/${a.bookingId}/claims/${a.claimId}/disputes${query}`, {
      method: input === undefined ? 'GET' : 'POST', headers: { ...(who && { Authorization: `Bearer ${token(who)}` }), 'Idempotency-Key': key, ...(!(input instanceof FormData) && { 'Content-Type': 'application/json' }) },
      ...(input !== undefined && { body: input instanceof FormData ? input : JSON.stringify(input) }) });
    return { status: res.status, body: await res.json() };
  }
  await t.test('each escalation reason is validated against persisted state', async () => {
    const r = await rejected(); assert.equal((await submit(r)).dispute.reason, 'PROVIDER_REJECTION');
    const o = await overdue(); assert.equal((await submit(o, 'NO_RESPONSE')).dispute.reason, 'NO_RESPONSE');
    const m = await missed(); assert.equal((await submit(m, 'MISSED_APPOINTMENT')).dispute.reason, 'MISSED_APPOINTMENT');
    const i = await appointment(); await travel(i); await action(i, { action: 'arrival' }, true); await action(i, { action: 'identity', decision: 'MISMATCH', reason: 'Different person' });
    assert.equal((await submit(i, 'IDENTITY_MISMATCH')).dispute.reason, 'IDENTITY_MISMATCH');
    for (const outcome of ['PARTIALLY_RESOLVED', 'UNRESOLVED']) {
      const a = await appointment(); await ready(a); await upload(a); await upload(a, true, outcome);
      const d = await submit(a, 'UNSUCCESSFUL_REPAIR'); assert.equal(d.dispute.snapshot.journey.serviceOutcome, outcome);
    }
    const c = await appointment(); await ready(c); await upload(c); await upload(c, true);
    await action(c, { action: 'concern', reason: 'Repair still leaks', description: 'Please inspect again.' });
    assert.equal((await submit(c, 'COMPLETION_CONCERN')).dispute.snapshot.journey.concernReason, 'Repair still leaks');
    const beforeVisit = await fixture();
    assert.equal((await submit(beforeVisit, 'UNJUSTIFIED_CHARGES')).dispute.snapshot.confirmedAppointment, null);
    const p = await appointment(); await ready(p);
    const quote = await action(p, { action: 'propose-parts', amount: '1500', description: 'Valve quote' }, true);
    const savedQuote = await prisma.warrantyPartsAgreement.findUniqueOrThrow({ where: { id: quote.journey.parts[0].id } });
    const d = await submit(p, 'UNJUSTIFIED_CHARGES');
    assert.equal(d.dispute.snapshot.journey.parts[0].status, 'PENDING');
    assert.deepEqual(await prisma.warrantyPartsAgreement.findUniqueOrThrow({ where: { id: savedQuote.id } }), savedQuote);
  });
  await t.test('deadline and appointment boundaries are inclusive at the server instant, not before', async () => {
    const a = await fixture({ accept: false });
    const job = await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId } });
    const c = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: a.claimId } });
    const at = +c.responseDueAt;
    assert.ok(!disputeEligibility(c, job, { journey: null, appointment: null }, new Date(at - 1)).includes('NO_RESPONSE'));
    assert.ok(disputeEligibility(c, job, { journey: null, appointment: null }, new Date(at)).includes('NO_RESPONSE'));
    await assert.rejects(submit(a, 'NO_RESPONSE'), { status: 409 });
    const b = await appointment();
    const readJob = await prisma.job.findUniqueOrThrow({ where: { id: b.bookingId } });
    const claim = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: b.claimId } });
    const ap = await prisma.warrantyRevisitProposal.findUniqueOrThrow({ where: { id: b.appointmentId } });
    assert.ok(!disputeEligibility(claim, readJob, { journey: null, appointment: ap }, new Date(+ap.appointmentAt - 1)).includes('MISSED_APPOINTMENT'));
    assert.ok(disputeEligibility(claim, readJob, { journey: null, appointment: ap }, ap.appointmentAt).includes('MISSED_APPOINTMENT'));
    await assert.rejects(submit(b, 'MISSED_APPOINTMENT'), { status: 409 });
    const arrived = await missed(); await travel(arrived); await action(arrived, { action: 'arrival' }, true);
    await assert.rejects(submit(arrived, 'MISSED_APPOINTMENT'), { status: 409 });
  });
  await t.test('client statuses, unsupported reasons, absent descriptions and unauthorized participants cannot escalate', async () => {
    const a = await rejected();
    assert.equal((await http(null, a)).status, 401);
    assert.equal((await http(outsider, a)).status, 404);
    assert.equal((await http(otherProvider, a)).status, 404);
    assert.equal((await http(provider, a, body())).status, 403);
    assert.equal((await http(customer, a, { ...body(), status: 'REJECTED' })).status, 400);
    assert.equal((await http(customer, a, { reason: 'REFUND', description: 'unsupported' })).status, 400);
    assert.equal((await http(customer, a, { reason: 'PROVIDER_REJECTION', description: '  ' })).status, 400);
    assert.equal((await http(customer, a, body(), 'invalid-key')).status, 400);
    assert.equal((await http(customer, a, undefined, randomUUID(), '?limit=0')).status, 400);
    await assert.rejects(escalate({ ...keyed(a), session: { tokenVersion: 999 } }, body()), { status: 401 });
    await assert.rejects(escalate({ ...keyed(a), session: { tokenVersion: 0, expiresAt: Date.now() - 1 } }, body()), { status: 401 });
    const fresh = await fixture({ accept: false });
    for (const reason of ['PROVIDER_REJECTION', 'IDENTITY_MISMATCH', 'UNSUCCESSFUL_REPAIR', 'COMPLETION_CONCERN', 'UNJUSTIFIED_CHARGES']) await assert.rejects(submit(fresh, reason), { status: 409 });
  });
  await t.test('same-key retries and concurrent distinct-key submissions create only one active dispute', async () => {
    const a = await rejected(), args = keyed(a);
    const same = await Promise.all([escalate(args, body()), escalate(args, body())]);
    assert.equal(same[0].dispute.id, same[1].dispute.id); assert.equal(same.filter(r => !r.replayed).length, 1);
    await assert.rejects(escalate(args, { ...body(), description: 'Changed content' }), { status: 409 });
    const b = await rejected();
    const race = await Promise.allSettled([submit(b), submit(b), submit(b)]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await prisma.warrantyDispute.count({ where: { claimId: b.claimId } }), 1);
    const d = await prisma.warrantyDispute.findFirstOrThrow({ where: { claimId: b.claimId } });
    const duplicate = { ...d, id: randomUUID(), submissionKey: randomUUID() };
    await assert.rejects(prisma.warrantyDispute.create({ data: duplicate }));
    await prisma.warrantyDispute.update({ where: { id: d.id }, data: { status: 'UNDER_REVIEW', reviewStartedAt: new Date(), reviewedBy: 'future-admin-fixture' } });
    await assert.rejects(prisma.warrantyDispute.create({ data: duplicate }));
    assert.equal((await disputes(b)).activeDispute.status, 'UNDER_REVIEW');
    await assert.rejects(prisma.warrantyDispute.update({ where: { id: d.id }, data: { description: 'Overwrite original allegation' } }));
    await assert.rejects(prisma.warrantyDispute.delete({ where: { id: d.id } }));
  });
  await t.test('dispute freezes claim response, withdrawal, scheduling, identity, evidence and parts actions', async () => {
    const a = await appointment(); await ready(a);
    const quote = await action(a, { action: 'propose-parts', description: 'Valve only', amount: '50' }, true);
    await submit(a, 'UNJUSTIFIED_CHARGES');
    for (const input of [{ action: 'withdraw' }, { action: 'acknowledge' }]) await assert.rejects(changeClaim(a, input), { status: 409 });
    await assert.rejects(changeClaim(asProvider(a), { action: 'accept' }), { status: 409 });
    await assert.rejects(propose(a), { status: 409 }); assert.equal((await read(a)).schedule.eligible, false);
    await assert.rejects(action(a, { action: 'identity', decision: 'CONFIRMED' }), { status: 409 });
    await assert.rejects(upload(a), { status: 409 });
    await assert.rejects(action(a, { action: 'accept-parts', agreementId: quote.journey.parts[0].id }), { status: 409 });
    assert.equal((await track(a)).claimStatus, 'ESCALATED');
    await assert.rejects(submitClaim(keyed(a), { description: 'Another warranty claim' }), { status: 409 });
  });
  await t.test('escalation deletes travel location and prevents sharing, samples and routes', async () => {
    const a = await appointment(); await travel(a);
    const p = actor(a), lease = randomUUID();
    await sharing(p, a.journeyId, { enabled: true, lease, revision: null });
    await position(p, a.journeyId, { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() });
    assert.equal((await location(p, a.journeyId)).eligible, true);
    const beforeJourney = await prisma.warrantyRepairJourney.findUniqueOrThrow({ where: { id: a.journeyId } });
    const beforeAppointment = await prisma.warrantyRevisitProposal.findUniqueOrThrow({ where: { id: a.appointmentId } });
    await submit(a, 'UNJUSTIFIED_CHARGES');
    assert.equal(await prisma.warrantyRepairLocation.count({ where: { journeyId: a.journeyId } }), 0);
    assert.deepEqual((await location(p, a.journeyId)).participants, []);
    await assert.rejects(sharing(p, a.journeyId, { enabled: true, lease, revision: null }), { status: 409 });
    await assert.rejects(position(p, a.journeyId, { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() }), { status: 409 });
    assert.equal((await route(p, a.journeyId)).route, null);
    assert.deepEqual(await prisma.warrantyRepairJourney.findUniqueOrThrow({ where: { id: a.journeyId } }), beforeJourney);
    assert.deepEqual(await prisma.warrantyRevisitProposal.findUniqueOrThrow({ where: { id: a.appointmentId } }), beforeAppointment);
  });
  await t.test('photos use private metadata-stripped evidence, scoped reads, retries and existing cleanup', async () => {
    const a = await rejected(), args = keyed(a);
    await assert.rejects(escalate(args, body(), [{ buffer: Buffer.from('invalid') }]), { status: 400 });
    const original = cloudinary.uploader.upload_stream;
    let captured;
    cloudinary.uploader.upload_stream = (options, cb) => { const chunks = []; return new Writable({ write(chunk, _e, done) { chunks.push(chunk); done(); }, final(done) { captured = Buffer.concat(chunks); cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); } }); };
    try {
      const image = await sharp(png).withMetadata().png().toBuffer();
      const d = await escalate(args, body(), [{ buffer: image }]);
      assert.equal((await sharp(captured).metadata()).exif, undefined);
      assert.equal((await escalate(args, body(), [{ buffer: image }])).replayed, true);
      assert.ok(d.dispute.evidence.photos[0].url.includes('signature='));
      assert.equal((await http(provider, a)).body.activeDispute.evidence.photos.length, 1);
      assert.equal((await http(outsider, a)).status, 404);
      const batch = await prisma.warrantyDisputeEvidence.findFirstOrThrow({ where: { claimId: a.claimId } });
      await assert.rejects(prisma.warrantyDisputeEvidence.update({ where: { id: batch.id }, data: { description: 'Changed photos' } }));
    } finally { cloudinary.uploader.upload_stream = original; }
    const b = await rejected();
    cloudinary.uploader.upload_stream = (_options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { cb(new Error('offline')); done(); } });
    try { await assert.rejects(submit(b, 'PROVIDER_REJECTION', photos), { status: 503 }); } finally { cloudinary.uploader.upload_stream = original; }
    const failed = await prisma.warrantyDisputeEvidence.findFirstOrThrow({ where: { claimId: b.claimId } });
    assert.equal(failed.state, 'CLEANUP'); assert.equal((await disputes(b)).activeDispute, null);
    await prisma.warrantyDisputeEvidence.update({ where: { id: failed.id }, data: { cleanupAt: new Date(Date.now() - 1) } });
    await cleanWarrantyDisputeEvidence(); assert.equal(await prisma.warrantyDisputeEvidence.count({ where: { id: failed.id } }), 0);
    const form = new FormData(); form.append('reason', 'PROVIDER_REJECTION'); form.append('description', 'Private multipart evidence'); form.append('photos', new Blob([png], { type: 'image/png' }), 'photo.png');
    assert.equal((await http(customer, b, form)).status, 200);
  });
  await t.test('eligibility is rechecked after uploads and competing lifecycle actions cannot both win', async () => {
    const a = await rejected();
    const original = cloudinary.uploader.upload_stream;
    let release, began;
    const waiting = new Promise(resolve => { began = resolve; });
    cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { release = () => { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); }; began(); } });
    try {
      const pending = submit(a, 'PROVIDER_REJECTION', photos); await waiting;
      await assert.rejects(submit(a, 'PROVIDER_REJECTION', photos), { status: 409 });
      await changeClaim(a, { action: 'acknowledge' }); release(); await assert.rejects(pending, { status: 409 });
    } finally { cloudinary.uploader.upload_stream = original; }
    assert.equal((await disputes(a)).activeDispute, null);
    assert.equal((await prisma.warrantyDisputeEvidence.findFirstOrThrow({ where: { claimId: a.claimId } })).state, 'CLEANUP');
    const b = await overdue();
    const race = await Promise.allSettled([submit(b, 'NO_RESPONSE'), changeClaim(asProvider(b), { action: 'accept' })]);
    assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
    const c = await rejected();
    const closeRace = await Promise.allSettled([submit(c), changeClaim(c, { action: 'acknowledge' })]);
    assert.equal(closeRace.filter(r => r.status === 'fulfilled').length, 1);
  });
  await t.test('an in-flight repair upload cannot mutate the journey after escalation', async () => {
    const a = await appointment(); await ready(a);
    const original = cloudinary.uploader.upload_stream;
    let release, began; const waiting = new Promise(resolve => { began = resolve; });
    cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { release = () => { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); }; began(); } });
    try { const pending = upload(a); await waiting; await submit(a, 'UNJUSTIFIED_CHARGES'); release(); await assert.rejects(pending, { status: 409 }); }
    finally { cloudinary.uploader.upload_stream = original; }
    assert.equal((await track(a)).journey.stage, 'IDENTITY_CONFIRMED');
    assert.equal((await prisma.warrantyRepairEvidence.findFirstOrThrow({ where: { journeyId: a.journeyId } })).state, 'CLEANUP');
  });
  await t.test('timely claims remain eligible after expiry, invalid-period and historical claims remain read-only', async () => {
    const a = await overdue(); const originalJob = await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId } });
    assert.ok(+originalJob.warrantyExpiresAt < Date.now()); await submit(a, 'NO_RESPONSE');
    assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId } }), originalJob);
    for (const boundary of ['at-expiry', 'before-activation']) {
      const b = await fixture({ expired: true }); const j = await prisma.job.findUniqueOrThrow({ where: { id: b.bookingId } });
      const createdAt = boundary === 'at-expiry' ? j.warrantyExpiresAt : new Date(+j.warrantyActivatedAt - 1);
      await prisma.warrantyClaim.update({ where: { id: b.claimId }, data: { createdAt, responseDueAt: new Date(+createdAt + 86400000), workflowStatus: 'REJECTED', rejectionReason: 'Not covered' } });
      await assert.rejects(submit(b), { status: 409 });
    }
    const afterExpiry = await appointment({ expired: true }); await ready(afterExpiry); await upload(afterExpiry); await upload(afterExpiry, true, 'UNRESOLVED');
    assert.equal((await submit(afterExpiry, 'UNSUCCESSFUL_REPAIR')).claimStatus, 'ESCALATED');
    const old = await fixture({ expired: true, legacy: true });
    const before = await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: old.claimId } });
    assert.deepEqual((await disputes(old)).eligibleReasons, []); await assert.rejects(submit(old), { status: 409 });
    assert.deepEqual(await prisma.warrantyClaim.findUniqueOrThrow({ where: { id: old.claimId } }), before);
    const withdrawn = await rejected(); await changeClaim(withdrawn, { action: 'withdraw' }); await assert.rejects(submit(withdrawn), { status: 409 });
  });
  await t.test('original records, outcome evidence and provider statistics are unchanged and normal disputes stay separate', async () => {
    const a = await appointment(); await ready(a); await upload(a); await upload(a, true, 'UNRESOLVED');
    await prisma.rating.create({ data: { jobId: a.bookingId, customerId: customer.id, providerId: provider.id, stars: 5, writtenReview: 'Original review', publishedAt: new Date(), submissionKey: randomUUID(), payloadHash: 'a'.repeat(64) } });
    const normal = await prisma.dispute.create({ data: { jobId: a.bookingId, raisedById: customer.id, kind: 'SERVICE_COMPLETION_CONCERN', reason: 'Existing original dispute', description: 'Unrelated normal record' } });
    const snapshot = async () => ({ job: await prisma.job.findUniqueOrThrow({ where: { id: a.bookingId }, include: { request: true, acceptedBid: true, warranty: true, payment: { include: { actions: true } }, rating: true, disputes: true, repairEvidence: true } }),
      journey: await prisma.warrantyRepairJourney.findUniqueOrThrow({ where: { claimId: a.claimId }, include: { evidence: true, parts: true } }),
      proposals: await prisma.warrantyRevisitProposal.findMany({ where: { claimId: a.claimId } }), profile: await prisma.providerProfile.findUniqueOrThrow({ where: { userId: provider.id } }),
      completedJobs: await prisma.job.count({ where: { providerId: provider.id, status: 'COMPLETED' } }) });
    const { providerEarnings } = await import('../src/services/providerEarningsService.js');
    const before = await snapshot(), earnings = await providerEarnings({ userId: provider.id, query: {} });
    const d = await submit(a, 'UNSUCCESSFUL_REPAIR');
    assert.equal(d.dispute.snapshot.journey.evidence.length, 2);
    assert.deepEqual(await snapshot(), before); assert.deepEqual(await providerEarnings({ userId: provider.id, query: {} }), earnings);
    assert.deepEqual(await prisma.dispute.findUniqueOrThrow({ where: { id: normal.id } }), normal);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: provider.id } })).providerModerationState, 'ACTIVE');
  });
  await t.test('failed escalation rolls back dispute creation, claim status and location shutdown together', async () => {
    const a = await appointment(); await travel(a);
    const p = actor(a), lease = randomUUID(); await sharing(p, a.journeyId, { enabled: true, lease, revision: null });
    await position(p, a.journeyId, { lease, latitude: 33.7, longitude: 73.05, accuracy: 10, capturedAt: Date.now() });
    await prisma.$executeRawUnsafe(`CREATE FUNCTION dispute_test_fail_escalation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."workflowStatus" = 'ESCALATED' THEN RAISE EXCEPTION 'forced escalation failure'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER dispute_test_failure BEFORE UPDATE ON "WarrantyClaim" FOR EACH ROW EXECUTE FUNCTION dispute_test_fail_escalation()`);
    try { await assert.rejects(submit(a, 'UNJUSTIFIED_CHARGES')); assert.equal((await disputes(a)).activeDispute, null); assert.equal((await track(a)).claimStatus, 'ACCEPTED'); assert.equal((await location(p, a.journeyId)).participants.find(person => person.role === 'PROVIDER').sharing, true); }
    finally { await prisma.$executeRawUnsafe('DROP TRIGGER dispute_test_failure ON "WarrantyClaim"'); await prisma.$executeRawUnsafe('DROP FUNCTION dispute_test_fail_escalation()'); }
  });
  await t.test('provider notification and location shutdown use authenticated participant-only sockets', async () => {
    const a = await appointment(); await travel(a);
    const clients = [customer, provider, outsider].map(who => connectSocket(`${base}/booking-location`, { auth: { token: token(who) }, transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false }));
    socketClients.push(...clients);
    await Promise.all(clients.map(s => { const wait = once(s, 'connect'); s.connect(); return wait; }));
    const unrelated = []; clients[2].on('warranty:changed', e => unrelated.push(e));
    await new Promise(resolve => clients[1].emit('warranty-location:subscribe', a.journeyId, resolve));
    const notices = clients.slice(0, 2).map(s => once(s, 'warranty:changed', { signal: AbortSignal.timeout(5000) }));
    const ended = once(clients[1], 'warranty-location:changed', { signal: AbortSignal.timeout(5000) });
    assert.equal((await http(customer, a, body('UNJUSTIFIED_CHARGES'))).status, 200);
    for (const [event] of await Promise.all(notices)) assert.deepEqual(event, { bookingId: a.bookingId });
    assert.deepEqual((await ended)[0], { bookingId: a.journeyId }); assert.equal(unrelated.length, 0);
    const providerView = await http(provider, a); assert.equal(providerView.body.claimStatus, 'ESCALATED'); assert.equal(providerView.body.activeDispute.status, 'OPEN');
  });
});
