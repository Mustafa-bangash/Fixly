import { Server } from 'socket.io';
import { io as socketClient } from '../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
const url = process.env.FIXLY_COMPLAINT_TEST_DATABASE_URL;
test('complaints on disposable PostgreSQL', { skip: !url, timeout: 90000 }, async t => {
  assert.match(new URL(url).pathname, /^\/fixly_complaint_test_[a-z0-9]+$/);
  process.env.DATABASE_URL = url; process.env.JWT_SECRET = randomUUID();
  const { prisma: db } = await import('../src/config/prisma.js');
  t.after(() => db.$disconnect());
  const service = await import('../src/services/complaintService.js');
  const { createApp } = await import('../src/createApp.js');
  const { default: cloudinary } = await import('../src/config/cloudinary.js');
  const user = role => db.user.create({ data: { role, email: `${randomUUID()}@example.invalid`, phone: randomUUID(), fullName: 'Complaint fixture', passwordHash: 'test', isVerified: true, ...(role === 'PROVIDER' && { providerProfile: { create: { isVerified: true } } }) } });
  const customer = await user('CUSTOMER'), provider = await user('PROVIDER'), outsider = await user('CUSTOMER'), admin = await user('ADMIN');
  const category = await db.serviceCategory.create({ data: { name: randomUUID() } });
  const request = await db.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id, description: 'Original request', detailedAddress: 'Private', serviceArea: 'Islamabad', latitude: 33.72, longitude: 73.08, locationSource: 'MAP_PIN', status: 'OPEN', biddingDeadline: new Date('2001-01-01') } });
  const bid = await db.bid.create({ data: { requestId: request.id, providerId: provider.id, price: 1000, status: 'WITHDRAWN', createdAt: new Date('2000-01-01') } });
  const conversation = await db.conversation.create({ data: { requestId: request.id, customerId: customer.id, providerId: provider.id } });
  const job = await db.$transaction(async tx => {
    await tx.bid.update({ where: { id: bid.id }, data: { status: 'ACCEPTED' } });
    await tx.repairRequest.update({ where: { id: request.id }, data: { status: 'CONFIRMED' } });
    return tx.job.create({ data: { requestId: request.id, acceptedBidId: bid.id, customerId: customer.id, providerId: provider.id } });
  });
  await db.job.update({ where: { id: job.id }, data: { status: 'COMPLETED', completedAt: new Date('2001-01-01') } });
  await db.repairRequest.update({ where: { id: request.id }, data: { status: 'COMPLETED' } });
  const payment = await db.payment.create({ data: { jobId: job.id, amount: 1000, method: 'CASH', status: 'PAID', paidAt: new Date('2001-01-01') } });
  await db.commission.create({ data: { paymentId: payment.id, commissionRate: 10, commissionAmount: 100, providerPayoutAmount: 900 } });
  await db.rating.create({ data: { jobId: job.id, customerId: customer.id, providerId: provider.id, stars: 5, writtenReview: 'Original review' } });
  await db.dispute.create({ data: { jobId: job.id, raisedById: customer.id, reason: 'Original concern' } });
  for (const kind of ['PROVIDER_IDENTITY_MISMATCH', 'SERVICE_COMPLETION_CONCERN', 'CUSTOMER_PAYMENT_CONCERN', 'PROVIDER_PAYMENT_CONCERN']) await db.dispute.create({ data: { jobId: job.id, raisedById: kind === 'PROVIDER_PAYMENT_CONCERN' ? provider.id : customer.id, reason: 'Original structured concern', description: 'Submitted participant details', kind } });
  const warranty = await db.warranty.create({ data: { jobId: job.id, issuedAt: new Date('2000-01-01'), expiresAt: new Date('2000-01-08') } });
  const claim = await db.warrantyClaim.create({ data: { warrantyId: warranty.id, customerId: customer.id, description: 'Legacy claim', status: 'SUBMITTED', createdAt: new Date('2000-01-02') } });
  const warrantyKey = randomUUID();
  const warrantyPhotos = await db.warrantyDisputeEvidence.create({ data: { claimId: claim.id, state: 'FINALIZED', submissionKey: warrantyKey, payloadHash: 'a'.repeat(64), description: 'Original warranty dispute', formats: ['png'], createdAt: new Date('2000-01-02'), finalizedAt: new Date('2000-01-02') } });
  await db.warrantyDispute.create({ data: { evidenceId: warrantyPhotos.id, resolutionSummary: 'INTERNAL WARRANTY NOTE', claimId: claim.id, raisedById: customer.id, providerId: provider.id, reason: 'PROVIDER_REJECTION', description: 'Original warranty dispute', submissionKey: warrantyKey, payloadHash: 'a'.repeat(64), snapshot: { version: 1 } } });
  const actor = (u = customer) => ({ userId: u.id, role: u.role, session: { tokenVersion: 0 }, submissionKey: randomUUID() });
  const input = { category: 'SERVICE_CONDUCT', description: 'Please review this interaction.', context: { type: 'BID', id: bid.id } };
  const platform = { category: 'OTHER', description: 'Platform issue', context: { type: 'PLATFORM' } };
  const app = createApp();
  let published = 0;
  app.locals.publishWarrantyUpdate = app.locals.publishConversationUpdate = app.locals.publishBookingUpdate = () => { published++; };
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const io = new Server(server), clients = [];
  const { registerCaseNotificationSocket } = await import('../src/services/caseNotificationSocket.js');
  const publishNotice = registerCaseNotificationSocket(io);
  t.after(async () => { clients.forEach(c => c.disconnect()); await new Promise(r => io.close(r)); await db.$disconnect(); });
  const base = `http://127.0.0.1:${server.address().port}/api/complaints`;
  const http = async (u, path = '', method = 'GET', body, key = randomUUID()) => {
    const response = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${jwt.sign({ id: u.id, role: u.role, tokenVersion: 0 }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json', 'Idempotency-Key': key }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const originalTables = ['Job', 'RepairRequest', 'Bid', 'Payment', 'Commission', 'Rating', 'Warranty', 'WarrantyClaim', 'WarrantyDispute', 'Dispute', 'User', 'ProviderProfile', 'Notification'];
  async function snapshot() { const result = {}; for (const table of originalTables) result[table] = await db.$queryRawUnsafe(`SELECT to_jsonb(t) row FROM "${table}" t ${table === 'Notification' ? `WHERE t.type::text <> 'CASE_UPDATE'` : ''} ORDER BY to_jsonb(t)::text`); return result; }
  const rateActor = await user('CUSTOMER');
  const legacyNotice = await db.notification.create({ data: { userId: customer.id, type: 'REMINDER', payload: { privateLegacyPayload: 'Do not expose' } } });
  const before = await snapshot();
  await t.test('case notifications persist atomically, deduplicate and maintain recipient-only read state', async () => {
    const notices = await import('../src/services/caseNotificationService.js');
    const a = actor(), result = await service.submitComplaint(a, platform);
    await service.submitComplaint(a, platform);
    const deliveries = await db.caseNotificationDelivery.findMany({ where: { caseId: result.complaint.id }, include: { notification: true } });
    assert.equal(deliveries.length, 1); const delivery = deliveries[0];
    assert.equal(delivery.userId, customer.id); assert.equal(delivery.notification.payload, null); assert.equal(delivery.notification.isRead, false);
    await Promise.all(Array.from({ length: 3 }, () => db.$queryRaw`SELECT fixly_case_notice(${customer.id},'COMPLAINT',${result.complaint.id},'COMPLAINT_SUBMITTED',${delivery.eventKey})::text`));
    assert.equal(await db.caseNotificationDelivery.count({ where: { caseId: result.complaint.id } }), 1);
    await assert.rejects(db.$queryRaw`SELECT fixly_case_notice(${provider.id},'COMPLAINT',${result.complaint.id},'COMPLAINT_SUBMITTED','bad-private-recipient')::text`);
    assert.ok((await notices.listCaseNotifications(actor())).notifications.some(n => n.id === delivery.notificationId));
    assert.ok(!(await notices.listCaseNotifications(actor(provider))).notifications.some(n => n.caseId === result.complaint.id));
    assert.equal((await notices.listCaseNotifications(actor(outsider))).unreadCount, 0);
    assert.ok(!(await notices.listCaseNotifications(actor())).notifications.some(n => n.id === legacyNotice.id));
    await assert.rejects(notices.readCaseNotification(actor(provider), delivery.notificationId), { status: 404 });
    await Promise.all([notices.readCaseNotification(actor(), delivery.notificationId), notices.readCaseNotification(actor(), delivery.notificationId)]);
    assert.equal((await db.notification.findUnique({ where: { id: delivery.notificationId } })).isRead, true);
    assert.equal((await db.caseNotificationDelivery.findUnique({ where: { notificationId: delivery.notificationId } })).revision, 1);
    await db.$queryRaw`SELECT fixly_case_notice(${customer.id},'COMPLAINT',${result.complaint.id},'COMPLAINT_SUBMITTED',${delivery.eventKey})::text`;
    assert.equal((await db.notification.findUnique({ where: { id: delivery.notificationId } })).isRead, true);
    await assert.rejects(db.notification.update({ where: { id: delivery.notificationId }, data: { payload: { privateDescription: 'must not persist' } } }));
    await assert.rejects(notices.readCaseNotification(actor(), legacyNotice.id), { status: 404 });
    await assert.rejects(notices.readCaseNotification(actor(), delivery.notificationId, { isRead: false }), { status: 400 });
    assert.ok((await notices.listCaseNotifications(actor(), { state: 'READ' })).notifications.some(n => n.id === delivery.notificationId));
    const beforeRollback = await db.notification.count();
    await assert.rejects(db.$transaction(async tx => {
      await tx.complaint.create({ data: { complainantId: customer.id, contextType: 'PLATFORM', category: 'OTHER', description: 'Rollback', snapshot: { version: 1 }, submissionKey: randomUUID(), payloadHash: 'a'.repeat(64), events: { create: { kind: 'CREATED', actorUserId: customer.id, submissionKey: randomUUID(), payloadHash: 'a'.repeat(64), metadata: {} } } } });
      throw new Error('Rollback fixture');
    }));
    assert.equal(await db.notification.count(), beforeRollback);
    await service.withdrawComplaint(actor(), result.complaint.id); await service.withdrawComplaint(actor(), result.complaint.id);
    assert.equal(await db.caseNotificationDelivery.count({ where: { caseId: result.complaint.id } }), 2);
    assert.equal(await db.caseNotificationDelivery.count({ where: { caseId: result.complaint.id, userId: provider.id } }), 0);
    const structured = await db.dispute.findMany({ where: { jobId: job.id, kind: { not: null } } });
    for (const d of structured) assert.deepEqual((await db.caseNotificationDelivery.findMany({ where: { caseId: d.id }, orderBy: { userId: 'asc' } })).map(x => x.userId), [customer.id, provider.id].sort());
    const warrantyRow = await db.warrantyDispute.findFirst({ where: { claimId: claim.id } });
    assert.equal(await db.caseNotificationDelivery.count({ where: { caseId: warrantyRow.id } }), 2);
    const page1 = await notices.listCaseNotifications(actor(), { limit: 1, page: 1 }), page2 = await notices.listCaseNotifications(actor(), { limit: 1, page: 2 });
    assert.notEqual(page1.notifications[0].id, page2.notifications[0].id);
    for (const query of [{ userId: provider.id }, { state: 'BAD' }, { page: 0 }]) await assert.rejects(notices.listCaseNotifications(actor(), query), { status: 400 });
    const token = u => jwt.sign({ id: u.id, role: u.role, tokenVersion: 0 }, process.env.JWT_SECRET);
    const path = base.replace('/complaints', '/case-notifications');
    assert.equal((await fetch(path)).status, 401);
    assert.equal((await fetch(path, { headers: { Authorization: `Bearer ${token(admin)}` } })).status, 403);
    const listResponse = await fetch(path, { headers: { Authorization: `Bearer ${token(customer)}` } });
    assert.equal(listResponse.headers.get('cache-control'), 'private, no-store');
    const serialized = JSON.stringify(await listResponse.json());
    for (const secret of ['description','evidence','snapshot','privateLegacyPayload','payload','eventKey']) assert.ok(!serialized.includes(secret));
    const denied = await fetch(`${path}/${delivery.notificationId}/read`, { method: 'POST', headers: { Authorization: `Bearer ${token(provider)}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 404);
  });
  await t.test('authenticated case sockets are private and recover through persistent REST after reconnect', async () => {
    const { dispatchCaseNotifications, listCaseNotifications, readCaseNotification } = await import('../src/services/caseNotificationService.js');
    // Offline delivery is durable; clear initial invalidations before connecting recipients.
    await dispatchCaseNotifications(publishNotice);
    const connect = async u => {
      const s = socketClient(`http://127.0.0.1:${server.address().port}/case-updates`, { transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false, auth: { token: jwt.sign({ id: u.id, role: u.role, tokenVersion: 0 }, process.env.JWT_SECRET) } });
      clients.push(s); const ready = once(s, 'cases:ready'); s.connect(); await ready; return s;
    };
    const c = await connect(customer), p = await connect(provider), o = await connect(outsider);
    const events = { customer: [], provider: [], outsider: [] };
    c.on('cases:changed', x => events.customer.push(x)); p.on('cases:changed', x => events.provider.push(x)); o.on('cases:changed', x => events.outsider.push(x));
    const privateCase = await service.submitComplaint(actor(), platform);
    assert.equal(events.customer.length, 0);
    await Promise.all([dispatchCaseNotifications(publishNotice), dispatchCaseNotifications(publishNotice)]);
    await new Promise(r => setTimeout(r, 50));
    assert.deepEqual(events.customer, [{}]); assert.deepEqual(events.provider, []); assert.deepEqual(events.outsider, []);
    const socket = [...io.of('/case-updates').sockets.values()].find(s => s.data.user.id === customer.id);
    c.emit('case:join', provider.id); await new Promise(r => setTimeout(r, 10));
    assert.ok(!socket.rooms.has(`case-user:${provider.id}`));
    for (const auth of [{}, { token: jwt.sign({ id: admin.id, role: 'ADMIN', tokenVersion: 0 }, process.env.JWT_SECRET) }]) {
      const rejected = socketClient(`http://127.0.0.1:${server.address().port}/case-updates`, { transports: ['websocket'], forceNew: true, autoConnect: false, reconnection: false, auth }); clients.push(rejected);
      const denied = once(rejected, 'connect_error'); rejected.connect(); await denied;
    }
    c.disconnect(); const offline = await service.submitComplaint(actor(), platform); await dispatchCaseNotifications(publishNotice);
    const ready = once(c, 'cases:ready'); c.connect(); await ready;
    assert.ok((await listCaseNotifications(actor())).notifications.some(n => n.caseId === offline.complaint.id));
    const ownDelivery = await db.caseNotificationDelivery.findFirst({ where: { caseId: privateCase.complaint.id } });
    assert.ok(ownDelivery.dispatchedAt);
    await db.caseNotificationDelivery.update({ where: { notificationId: ownDelivery.notificationId }, data: { dispatchedAt: null, availableAt: new Date(0) } });
    await dispatchCaseNotifications(async row => { if (row.notificationId === ownDelivery.notificationId) await readCaseNotification(actor(), row.notificationId); });
    assert.equal((await db.caseNotificationDelivery.findUnique({ where: { notificationId: ownDelivery.notificationId } })).dispatchedAt, null);
    await dispatchCaseNotifications(publishNotice);
    const failed = await service.submitComplaint(actor(), platform);
    await dispatchCaseNotifications(async () => { throw new Error('transport down'); });
    const pending = await db.caseNotificationDelivery.findFirst({ where: { caseId: failed.complaint.id } }); assert.equal(pending.dispatchedAt, null);
    await db.caseNotificationDelivery.update({ where: { notificationId: pending.notificationId }, data: { availableAt: new Date(0) } });
    await dispatchCaseNotifications(publishNotice);
    assert.ok((await db.caseNotificationDelivery.findUnique({ where: { notificationId: pending.notificationId } })).dispatchedAt);
    await db.user.update({ where: { id: customer.id }, data: { tokenVersion: 1 } });
    const disconnected = once(c, 'disconnect');
    await service.submitComplaint({ ...actor(), session: { tokenVersion: 1 } }, platform);
    await dispatchCaseNotifications(publishNotice); await disconnected;
    await db.user.update({ where: { id: customer.id }, data: { tokenVersion: 0, updatedAt: customer.updatedAt } });
    c.disconnect(); p.disconnect(); o.disconnect();
  });
  await t.test('historical bid eligibility, replay, immutable payload and private reads', async () => {
    const a = actor(), result = await service.submitComplaint(a, input);
    assert.equal(result.replayed, false);
    assert.equal((await service.submitComplaint(a, input)).complaint.id, result.complaint.id);
    await assert.rejects(service.submitComplaint(a, { ...input, description: 'Changed' }), { status: 409 });
    await assert.rejects(service.readComplaint(actor(provider), result.complaint.id), { status: 404 });
    await assert.rejects(service.readComplaint(actor(outsider), result.complaint.id), { status: 404 });
    assert.equal((await service.listComplaints(actor(provider))).total, 0);
    assert.equal((await http(provider, `/${result.complaint.id}`)).status, 404);
    assert.equal((await http(customer, `/${result.complaint.id}`)).headers.get('cache-control'), 'private, no-store');
    const dto = JSON.stringify(await service.readComplaint(actor(), result.complaint.id));
    for (const secret of ['payloadHash', 'snapshot', 'submissionKey', 'metadata', 'interactionKey']) assert.ok(!dto.includes(secret));
    await assert.rejects(db.complaint.update({ where: { id: result.complaint.id }, data: { description: 'tampered' } }));
    await assert.rejects(db.complaintEvent.updateMany({ where: { complaintId: result.complaint.id }, data: { kind: 'EDITED' } }));
    const row = await db.complaint.findUnique({ where: { id: result.complaint.id } });
    await assert.rejects(db.complaint.create({ data: { ...row, id: randomUUID(), submissionKey: randomUUID() } }), { code: 'P2002' });
    await service.withdrawComplaint(actor(), result.complaint.id);
    assert.equal((await service.withdrawComplaint(actor(), result.complaint.id)).replayed, true);
    assert.equal(await db.complaintEvent.count({ where: { complaintId: result.complaint.id } }), 2);
    assert.equal((await service.submitComplaint(a, input)).complaint.status, 'WITHDRAWN');
  });
  await t.test('equivalent references and concurrent submissions', async () => {
    const results = await Promise.allSettled([service.submitComplaint(actor(), { ...input, context: { type: 'BOOKING', id: job.id } }), service.submitComplaint(actor(), { ...input, reportedUserId: provider.id, context: { type: 'CONVERSATION', id: conversation.id } }), service.submitComplaint(actor(), input)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
    await service.withdrawComplaint(actor(), results.find(r => r.status === 'fulfilled').value.complaint.id);
    const a = actor();
    const same = await Promise.all([service.submitComplaint(a, input), service.submitComplaint(a, input)]);
    assert.equal(same[0].complaint.id, same[1].complaint.id);
    await service.withdrawComplaint(actor(), same[0].complaint.id);
  });
  await t.test('read-only interaction picker verifies ownership, aliases, privacy and pagination', async () => {
    for (const [type, id] of [['BOOKING', job.id], ['BID', bid.id], ['CONVERSATION', conversation.id]]) {
      for (const u of [customer, provider]) {
        const result = await http(u, `/interactions?type=${type}&id=${id}`);
        assert.equal(result.status, 200);
        assert.equal(result.body.interactions.length, 1);
        assert.equal(result.body.interactions[0].id, id);
        assert.equal(result.body.interactions[0].serviceName, u === provider ? category.name : undefined);
        for (const secret of ['snapshot', 'complaintId', 'message', 'latitude', 'detailedAddress', 'evidence']) assert.ok(!JSON.stringify(result.body).includes(secret));
      }
      assert.deepEqual((await http(outsider, `/interactions?type=${type}&id=${id}`)).body.interactions, []);
    }
    const paged = await http(customer, '/interactions?type=BOOKING&limit=1');
    assert.equal(paged.body.interactions.length, 1); assert.equal(typeof paged.body.hasMore, 'boolean');
    for (const filters of ['type=PLATFORM', 'type=BID&limit=51', 'type=BID&page=0', 'type=BID&id=bad', `type=BID&userId=${customer.id}`]) assert.equal((await http(customer, `/interactions?${filters}`)).status, 400);
  });
  await t.test('targets, roles, platform independence and filters', async () => {
    await assert.rejects(service.submitComplaint(actor(outsider), input), { status: 404 });
    await assert.rejects(service.submitComplaint(actor(), { ...input, reportedUserId: outsider.id }), { status: 400 });
    await assert.rejects(service.submitComplaint(actor(), { ...input, reportedUserId: customer.id }), { status: 400 });
    const providerCase = await service.submitComplaint(actor(provider), input);
    assert.equal(providerCase.complaint.reportedUserId, customer.id);
    const cases = await Promise.all([service.submitComplaint(actor(), platform), service.submitComplaint(actor(), platform)]);
    assert.notEqual(cases[0].complaint.id, cases[1].complaint.id);
    const listed = await service.listComplaints(actor(), { page: '1', limit: '1' }); assert.equal(listed.complaints.length, 1); assert.ok(listed.total > 1);
    await assert.rejects(service.listComplaints(actor(), { reportedUserId: provider.id }), { status: 400 });
  });
  await t.test('review cutoff and withdrawal race', async () => {
    const c = (await service.submitComplaint(actor(), { ...input, category: 'SAFETY_CONCERN' })).complaint;
    await db.complaint.update({ where: { id: c.id }, data: { status: 'UNDER_REVIEW', reviewStartedAt: new Date() } });
    assert.equal(await db.caseNotificationDelivery.count({ where: { caseId: c.id, userId: customer.id, eventKind: 'REVIEW_STARTED' } }), 1);
    await assert.rejects(service.withdrawComplaint(actor(), c.id), { status: 409 });
    const race = (await service.submitComplaint(actor(), { ...input, category: 'HARASSMENT_ABUSE' })).complaint;
    const results = await Promise.allSettled([service.withdrawComplaint(actor(), race.id), db.complaint.update({ where: { id: race.id }, data: { status: 'UNDER_REVIEW', reviewStartedAt: new Date() } })]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  });
  await t.test('private evidence validation, storage, cleanup and replay', async () => {
    const oldUpload = cloudinary.uploader.upload_stream, oldDestroy = cloudinary.uploader.destroy;
    cloudinary.config({ cloud_name: 'fixture', api_key: 'fixture', api_secret: 'fixture' });
    let uploads = 0, deletes = 0;
    const uploadedChunks = [];
    cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(chunk, _e, done) { uploadedChunks.push(chunk); done(); }, final(done) { uploads++; assert.equal(options.type, 'authenticated'); assert.match(options.public_id, /^fixly\/complaint-evidence\//); cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); } });
    cloudinary.uploader.destroy = async () => { deletes++; return { result: 'ok' }; };
    try {
      const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().withMetadata().toBuffer();
      const files = [{ buffer: png }], a = actor();
      const c = await service.submitComplaint(a, platform, files);
      const { readCase } = await import('../src/services/caseDashboardService.js');
      const privateCase = await readCase(actor(), 'COMPLAINT', c.complaint.id);
      assert.equal(privateCase.evidence.photos.length, 1);
      await assert.rejects(readCase(actor(provider), 'COMPLAINT', c.complaint.id), { status: 404 });
      assert.equal(c.complaint.evidence.photos.length, 1); assert.ok(c.complaint.evidence.photos[0].url.includes('authenticated'));
      await service.submitComplaint(a, platform, files); assert.equal(uploads, 1);
      assert.equal((await sharp(Buffer.concat(uploadedChunks)).metadata()).exif, undefined);
      await assert.rejects(service.readComplaint(actor(provider), c.complaint.id), { status: 404 });
      await assert.rejects(service.submitComplaint(actor(), platform, [{ buffer: Buffer.from('fake png') }]), { status: 400 });
      await assert.rejects(service.submitComplaint(actor(), platform, Array(6).fill(files[0])), { status: 400 });
      await assert.rejects(service.submitComplaint(actor(), platform, [{ buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }]), { status: 413 });
      const batch = await db.complaintEvidence.findUnique({ where: { id: (await db.complaint.findUnique({ where: { id: c.complaint.id } })).evidenceId } });
      await assert.rejects(db.complaintEvidence.update({ where: { id: batch.id }, data: { formats: [] } }));
      const cleanupBatch = await db.complaintEvidence.create({ data: { complainantId: customer.id, category: 'OTHER', reservationKey: randomUUID(), submissionKey: randomUUID(), payloadHash: 'test', description: 'failed', formats: ['png'], state: 'CLEANUP', cleanupAt: new Date(0) } });
      await service.cleanComplaintEvidence(); assert.ok(deletes >= 1);
      assert.equal(await db.complaintEvidence.findUnique({ where: { id: cleanupBatch.id } }), null);
      cloudinary.uploader.upload_stream = () => new Writable({ write(_b, _e, cb) { cb(new Error('failed')); } });
      await assert.rejects(service.submitComplaint(actor(), platform, files), { status: 503 });
      assert.equal(await db.complaintEvidence.count({ where: { state: 'CLEANUP', complainantId: customer.id } }), 1);
      cloudinary.uploader.upload_stream = (options, cb) => new Writable({ write(_b, _e, done) { done(); }, final(done) { cb(null, { public_id: options.public_id, type: 'authenticated', resource_type: 'image', format: 'png' }); done(); } });
      const counts = [await db.complaint.count(), await db.complaintEvent.count()];
      await db.$executeRawUnsafe(`CREATE FUNCTION fixly_test_complaint_rollback() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Simulated finalization failure'; END $$`);
      await db.$executeRawUnsafe(`CREATE TRIGGER "zz_test_rollback" BEFORE INSERT ON "Complaint" FOR EACH ROW EXECUTE FUNCTION fixly_test_complaint_rollback()`);
      try {
        await assert.rejects(service.submitComplaint(actor(), platform, files));
        assert.deepEqual([await db.complaint.count(), await db.complaintEvent.count()], counts);
        assert.equal(await db.complaintEvidence.count({ where: { state: 'UPLOADING', complainantId: customer.id } }), 0);
        assert.equal(await db.complaintEvidence.count({ where: { state: 'CLEANUP', complainantId: customer.id } }), 2);
      } finally {
        await db.$executeRawUnsafe('DROP TRIGGER "zz_test_rollback" ON "Complaint"');
        await db.$executeRawUnsafe('DROP FUNCTION fixly_test_complaint_rollback()');
      }

    } finally { cloudinary.uploader.upload_stream = oldUpload; cloudinary.uploader.destroy = oldDestroy; }
  });
  await t.test('HTTP contracts, privacy and write rate limiting', async () => {
    assert.equal((await http(customer, '/categories')).status, 200);
    assert.equal((await http(admin)).status, 403);
    assert.equal((await fetch(base)).status, 401);
    const a = randomUUID(); const first = await http(outsider, '', 'POST', platform, a); assert.equal(first.status, 201);
    assert.equal((await http(outsider, '', 'POST', platform, a)).status, 200);
    assert.equal((await http(outsider, '', 'POST', platform, 'invalid')).status, 400);
    assert.equal((await http(outsider, '', 'POST', { ...platform, status: 'CLOSED' })).status, 400);
    for (let i = 0; i < 10; i++) assert.equal((await http(rateActor, '', 'POST', platform)).status, 201);
    assert.equal((await http(rateActor, '', 'POST', platform)).status, 429);
  });
  await t.test('bounded multipart parsing validates MIME and decoded content', async () => {
    const headers = { Authorization: `Bearer ${jwt.sign({ id: outsider.id, role: outsider.role, tokenVersion: 0 }, process.env.JWT_SECRET)}`, 'Idempotency-Key': randomUUID() };
    for (const [mime, bytes, expected] of [['image/png', Buffer.from('forged'), 400], ['text/plain', Buffer.from('text'), 400], ['image/png', Buffer.alloc(5 * 1024 * 1024 + 1), 413]]) {
      const form = new FormData();
      for (const [key, value] of Object.entries(platform)) form.append(key, typeof value === 'object' ? JSON.stringify(value) : value);
      form.append('photos', new Blob([bytes], { type: mime }), 'photo.png');
      const response = await fetch(base, { method: 'POST', headers: { ...headers, 'Idempotency-Key': randomUUID() }, body: form });
      assert.equal(response.status, expected);
    }
  });
  await t.test('account restrictions, session rechecks and reported-user sanctions', async () => {
    await db.user.update({ where: { id: customer.id }, data: { customerRestricted: true } });
    assert.ok((await service.submitComplaint(actor(), platform)).complaint.id);
    await db.user.update({ where: { id: customer.id }, data: { customerRestricted: false, customerSuspended: true } });
    await assert.rejects(service.submitComplaint(actor(), platform), { status: 401 });
    assert.equal((await http(customer)).status, 401);
    await db.user.update({ where: { id: customer.id }, data: { customerSuspended: false } });
    await assert.rejects(service.submitComplaint({ ...actor(), session: { tokenVersion: 1 } }, platform), { status: 401 });
    await assert.rejects(service.submitComplaint({ ...actor(), session: { tokenVersion: 0, expiresAt: 1 } }, platform), { status: 401 });
    await db.user.update({ where: { id: provider.id }, data: { providerModerationState: 'SUSPENDED' } });
    assert.ok((await service.submitComplaint(actor(), { ...input, category: 'FRAUD_IMPERSONATION' })).complaint.id);
    await assert.rejects(service.submitComplaint(actor(provider), platform), { status: 401 });
    await db.user.update({ where: { id: provider.id }, data: { providerModerationState: 'RESTRICTED' } });
    assert.ok((await service.submitComplaint(actor(provider), platform)).complaint.id);
    await db.user.update({ where: { id: provider.id }, data: { providerModerationState: 'ACTIVE' } });
    // updatedAt reflects fixture edits, so compare original business fields after restoring it.
    for (const u of [customer, provider]) await db.user.update({ where: { id: u.id }, data: { updatedAt: u.updatedAt } });
  });
  await t.test('empty conversations cannot manufacture reports; counterparty messages qualify', async () => {
    const other = await user('PROVIDER');
    const thread = await db.conversation.create({ data: { requestId: request.id, customerId: customer.id, providerId: other.id } });
    const body = { ...input, context: { type: 'CONVERSATION', id: thread.id } };
    await assert.rejects(service.submitComplaint(actor(), body), { status: 404 });
    assert.deepEqual((await service.listComplaintInteractions(actor(), { type: 'CONVERSATION', id: thread.id })).interactions, []);
    await db.message.create({ data: { conversationId: thread.id, senderId: customer.id, content: 'One-sided' } });
    await assert.rejects(service.submitComplaint(actor(), body), { status: 404 });
    await db.message.create({ data: { conversationId: thread.id, senderId: other.id, content: 'Response' } });
    assert.ok((await service.submitComplaint(actor(), body)).complaint.id);
    assert.equal((await service.listComplaintInteractions(actor(), { type: 'CONVERSATION', id: thread.id })).interactions.length, 1);
    // The new provider is a fixture, not an application mutation.
    before.User = await db.$queryRawUnsafe('SELECT to_jsonb(t) row FROM "User" t ORDER BY to_jsonb(t)::text');
    before.ProviderProfile = await db.$queryRawUnsafe('SELECT to_jsonb(t) row FROM "ProviderProfile" t ORDER BY to_jsonb(t)::text');
  });
  await t.test('unified cases preserve owner privacy and participant visibility across all disputes', async () => {
    const cases = await import('../src/services/caseDashboardService.js');
    const mine = (await service.submitComplaint(actor(), platform)).complaint;
    await db.complaintEvent.create({ data: { complaintId: mine.id, kind: 'MESSAGE_ADDED', actorUserId: customer.id, submissionKey: randomUUID(), payloadHash: 'a'.repeat(64), metadata: { internalNote: 'DO NOT DISCLOSE THIS NOTE' } } });
    const others = (await service.submitComplaint(actor(provider), platform)).complaint;
    const list = await cases.listCases(actor(), { limit: '100' });
    assert.ok(list.cases.some(c => c.source === 'COMPLAINT' && c.id === mine.id));
    assert.ok(!list.cases.some(c => c.id === others.id));
    const shared = list.cases.filter(c => c.source !== 'COMPLAINT');
    for (const kind of ['PROVIDER_IDENTITY_MISMATCH', 'SERVICE_COMPLETION_CONCERN', 'CUSTOMER_PAYMENT_CONCERN', 'PROVIDER_PAYMENT_CONCERN', 'LEGACY_BOOKING_DISPUTE', 'PROVIDER_REJECTION']) assert.ok(shared.some(c => c.category === kind));
    const providerCases = await cases.listCases(actor(provider), { limit: '100' });
    assert.ok(!providerCases.cases.some(c => c.id === mine.id));
    assert.equal(providerCases.cases.find(c => c.id === others.id).serviceName, null);
    for (const item of providerCases.cases) {
      if (item.source !== 'COMPLAINT') assert.equal(item.serviceName, category.name);
      for (const field of ['description', 'evidence', 'reportedUserId', 'customerId', 'requestId']) {
        assert.ok(!Object.hasOwn(item, field));
      }
    }
    assert.ok(list.cases.every(item => !Object.hasOwn(item, 'serviceName')));
    assert.equal(providerCases.cases.filter(c => c.source !== 'COMPLAINT').length, shared.length);
    for (const c of shared) {
      for (const who of [customer, provider]) {
        const detail = await cases.readCase(actor(who), c.source, c.id);
        if (c.source === 'WARRANTY_DISPUTE') {
          const { getWarrantyDisputes } = await import('../src/services/warrantyDisputeService.js');
          const original = await getWarrantyDisputes({ ...actor(who), bookingId: job.id, claimId: claim.id });
          assert.ok(original.disputes.some(d => d.id === c.id));
          assert.equal(detail.evidence.photos.length, 1); assert.ok(detail.evidence.photos[0].url.includes('warranty-dispute-evidence')); }
        else assert.equal(detail.evidence, null);
        assert.ok(!JSON.stringify(detail).includes('INTERNAL WARRANTY NOTE'));
        assert.equal(detail.bookingId, job.id); assert.equal(detail.canWithdraw, false); assert.equal(detail.communication.enabled, false);
        for (const secret of ['snapshot', 'resolvedBy', 'reviewedBy', 'resolutionSummary', 'payloadHash', 'submissionKey']) assert.ok(!JSON.stringify(detail).includes(secret));
      }
      await assert.rejects(cases.readCase(actor(outsider), c.source, c.id), { status: 404 });
    }
    await assert.rejects(cases.readCase(actor(provider), 'COMPLAINT', mine.id), { status: 404 });
    await assert.rejects(cases.readCase(actor(outsider), 'COMPLAINT', mine.id), { status: 404 });
    assert.equal((await cases.listCases(actor(outsider), { source: 'BOOKING_DISPUTE' })).pagination.total, 0);
    const first = await cases.listCases(actor(), { source: 'BOOKING_DISPUTE', limit: '1', page: '1' });
    const second = await cases.listCases(actor(), { source: 'BOOKING_DISPUTE', limit: '1', page: '2' });
    assert.notEqual(first.cases[0].id, second.cases[0].id); assert.equal(first.pagination.total, shared.filter(c => c.source === 'BOOKING_DISPUTE').length);
    const beyond = await cases.listCases(actor(), { source: 'BOOKING_DISPUTE', page: '1000' }); assert.equal(beyond.cases.length, 0); assert.equal(beyond.pagination.total, first.pagination.total);
    const beforeRead = await snapshot();
    await cases.readCase(actor(), 'COMPLAINT', mine.id); assert.deepEqual(await snapshot(), beforeRead);
    // Reuse the existing lifecycle endpoint, then inspect its projection and public history.
    const withdrawal = await http(customer, `/${mine.id}/withdraw`, 'POST', {});
    assert.equal(withdrawal.status, 200);
    const withdrawn = await cases.readCase(actor(), 'COMPLAINT', mine.id);
    assert.ok(!JSON.stringify(withdrawn).includes('MESSAGE_ADDED'));
    assert.ok(!JSON.stringify(withdrawn).includes('DO NOT DISCLOSE THIS NOTE'));
    assert.equal(withdrawn.canWithdraw, false); assert.equal(withdrawn.status, 'WITHDRAWN');
    assert.deepEqual(withdrawn.timeline.map(e => e.kind), ['CREATED', 'WITHDRAWN']);
    assert.ok((await cases.listCases(actor(), { source: 'COMPLAINT', status: 'WITHDRAWN' })).cases.some(c => c.id === mine.id));
    assert.ok(!(await cases.listCases(actor(), { status: 'ACTIVE', limit: '100' })).cases.some(c => c.id === mine.id));
    for (const query of [{ source: 'bad' }, { status: 'bad' }, { page: 0 }, { limit: 101 }, { userId: outsider.id }]) await assert.rejects(cases.listCases(actor(), query), { status: 400 });
    const token = jwt.sign({ id: customer.id, role: customer.role, tokenVersion: 0 }, process.env.JWT_SECRET);
    const response = await fetch(base.replace('/complaints', '/cases'), { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const apiCases = base.replace('/complaints', '/cases');
    for (const c of shared) {
      const allowed = await fetch(`${apiCases}/${c.source}/${c.id}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(allowed.status, 200);
      const denied = await fetch(`${apiCases}/${c.source}/${c.id}`, { headers: { Authorization: `Bearer ${jwt.sign({ id: outsider.id, role: outsider.role, tokenVersion: 0 }, process.env.JWT_SECRET)}` } });
      assert.equal(denied.status, 404);
    }
    assert.equal((await fetch(apiCases)).status, 401);
    assert.equal((await fetch(apiCases, { headers: { Authorization: `Bearer ${jwt.sign({ id: admin.id, role: admin.role, tokenVersion: 0 }, process.env.JWT_SECRET)}` } })).status, 403);
    assert.equal((await fetch(`${apiCases}/COMPLAINT/${mine.id}?include=internalNotes`, { headers: { Authorization: `Bearer ${token}` } })).status, 400);

  });
  await t.test('all original marketplace business data remains unchanged', async () => { assert.deepEqual(await snapshot(), before); assert.equal(published, 0); });
});
