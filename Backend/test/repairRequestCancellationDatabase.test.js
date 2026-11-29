import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const databaseUrl = process.env.FIXLY_CANCELLATION_TEST_DATABASE_URL;

test('cancellation serializes with bid, booking and messaging writes in PostgreSQL', {
  skip: !databaseUrl && 'Requires an opt-in disposable PostgreSQL database with migrations applied',
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_cancellation_test(?:_[a-z0-9]+)?$/, 'Use a disposable cancellation test database');
  process.env.DATABASE_URL = databaseUrl;
  const { prisma } = await import('../src/config/prisma.js');
  const { cancelRepairRequest, getMyRepairRequest } = await import('../src/services/repairRequestService.js');
  const { getProviderRepairRequest, listProviderRepairRequests } = await import('../src/services/providerRequestService.js');
  const { sendMessage, getConversationMessages } = await import('../src/services/messageService.js');
  t.after(() => prisma.$disconnect());

  const user = role => prisma.user.create({ data: {
    fullName: 'Cancellation fixture', email: `${randomUUID()}@example.invalid`, phone: randomUUID(),
    role, passwordHash: 'fixture', ...(role === 'PROVIDER' && { providerProfile: { create: {} } }),
  } });
  const [customer, provider, secondProvider, category] = await Promise.all([
    user('CUSTOMER'), user('PROVIDER'), user('PROVIDER'), prisma.serviceCategory.create({ data: { name: randomUUID() } }),
  ]);
  await prisma.providerSkill.create({ data: { providerId: provider.id, categoryId: category.id } });
  const newRequest = () => prisma.repairRequest.create({ data: {
    customerId: customer.id, categoryId: category.id, description: 'Leaking pipe', status: 'OPEN',
  } });
  const args = request => ({ userId: customer.id, requestId: request.id });
  const bidData = request => ({ requestId: request.id, providerId: provider.id, price: 100, etaMinutes: 30 });
  const bookingData = (request, bid) => ({
    requestId: request.id, customerId: customer.id, providerId: provider.id, acceptedBidId: bid.id,
  });
  const createConversation = request => prisma.conversation.create({ data: {
    requestId: request.id, customerId: customer.id, providerId: provider.id,
  } });
  const send = conversation => sendMessage({
    conversationId: conversation.id, userId: provider.id, role: 'PROVIDER', content: 'Can you describe the leak?',
  });
  async function waitForBlocked(pattern) {
    const deadline = Date.now() + 2500;
    do {
      const [row] = await prisma.$queryRaw`SELECT EXISTS (
        SELECT FROM pg_stat_activity WHERE datname = current_database()
        AND wait_event_type = 'Lock' AND query LIKE ${pattern}
      ) AS waiting`;
      if (row.waiting) return;
      await new Promise(resolve => setImmediate(resolve));
    } while (Date.now() < deadline);
    assert.fail(`Expected a blocked operation matching ${pattern}`);
  }
  const cancelledWrite = error => /Repair request is cancelled/.test(error.message);
  const settle = promise => promise.then(value => ({ value }), error => ({ error }));

  await t.test('duplicate cancellations preserve the request, pending bid and conversation history', async () => {
    const request = await newRequest();
    const bid = await prisma.bid.create({ data: bidData(request) });
    const conversation = await createConversation(request);
    await send(conversation);
    const results = await Promise.all([cancelRepairRequest(args(request)), cancelRepairRequest(args(request))]);
    assert.deepEqual(results.map(result => result.alreadyCancelled).sort(), [false, true]);
    assert.equal((await getMyRepairRequest(args(request))).request.status, 'CANCELLED');
    assert.equal((await prisma.bid.findUnique({ where: { id: bid.id } })).status, 'PENDING');
    const messages = await getConversationMessages({
      conversationId: conversation.id, userId: provider.id, role: 'PROVIDER',
    });
    assert.equal(messages.length, 1);
    await assert.rejects(send(conversation), { status: 403 });
    assert.equal((await listProviderRepairRequests({ userId: provider.id })).requests.length, 0);
    await assert.rejects(getProviderRepairRequest({ userId: provider.id, requestId: request.id }), { status: 404 });
    await assert.rejects(prisma.repairRequest.update({ where: { id: request.id }, data: { status: 'CONFIRMED' } }), cancelledWrite);
    await assert.rejects(prisma.bid.update({ where: { id: bid.id }, data: { note: 'Replacement quote' } }), cancelledWrite);
  });

  const writers = [
    ['bid creation', '%INSERT INTO%"Bid"%', (tx, request) => tx.bid.create({
      data: { ...bidData(request), providerId: secondProvider.id },
    })],
    ['bid acceptance', '%UPDATE%"Bid"%', async (tx, request, bid) => {
      await tx.bid.update({ where: { id: bid.id }, data: { status: 'ACCEPTED' } });
      await tx.job.create({ data: bookingData(request, bid) });
    }],
    ['booking creation', '%INSERT INTO%"Job"%', async (tx, request, bid) => {
      await tx.job.create({ data: bookingData(request, bid) });
      await tx.bid.update({ where: { id: bid.id }, data: { status: 'ACCEPTED' } });
    }],
    ['messaging', '%SELECT id FROM "RepairRequest" WHERE id = %FOR UPDATE%', (_tx, _request, _bid, conversation) => send(conversation)],
  ];
  for (const [label, pattern, write] of writers) {
    await t.test(`a queued cancellation prevents later ${label}`, async () => {
      const request = await newRequest();
      const bid = await prisma.bid.create({ data: bidData(request) });
      const conversation = await createConversation(request);
      let cancellation, writer;
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${request.id} FOR UPDATE`;
        cancellation = settle(cancelRepairRequest(args(request)));
        await waitForBlocked('%SELECT id FROM "RepairRequest"%"customerId"%FOR UPDATE%');
        writer = settle(write(prisma, request, bid, conversation));
        await waitForBlocked(pattern);
      });
      assert.equal((await cancellation).value?.request.status, 'CANCELLED');
      const { error } = await writer;
      if (label === 'messaging') assert.equal(error?.status, 403);
      else assert.ok(error && cancelledWrite(error), error?.message);
      assert.equal(await prisma.bid.count({ where: { requestId: request.id } }), 1);
      assert.equal((await prisma.bid.findUnique({ where: { id: bid.id } })).status, 'PENDING');
      assert.equal(await prisma.job.count({ where: { requestId: request.id } }), 0);
      assert.equal(await prisma.message.count({ where: { conversationId: conversation.id } }), 0);
    });
  }

  for (const [label, , write] of writers.slice(0, 3)) {
    await t.test(`cancellation rechecks state after earlier ${label}`, async () => {
      const request = await newRequest();
      const bid = await prisma.bid.create({ data: bidData(request) });
      let cancellation;
      await prisma.$transaction(async tx => {
        await write(tx, request, bid);
        cancellation = settle(cancelRepairRequest(args(request)));
        await waitForBlocked('%SELECT id FROM "RepairRequest"%"customerId"%FOR UPDATE%');
      });
      const result = await cancellation;
      const { request: persisted } = await getMyRepairRequest(args(request));
      if (label === 'bid creation') {
        assert.equal(result.value?.request.status, 'CANCELLED');
        assert.equal(persisted.status, 'CANCELLED');
        assert.equal(persisted.bidCount, 2);
      } else {
        assert.equal(result.error?.status, 409);
        assert.equal(persisted.status, 'OPEN');
        assert.equal(persisted.canCancel, false);
      }
    });
  }

  await t.test('a send already holding the request lock is saved before cancellation', async () => {
    const request = await newRequest();
    const conversation = await createConversation(request);
    let message, cancellation;
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${conversation.id} FOR UPDATE`;
      message = settle(send(conversation));
      await waitForBlocked('%SELECT id FROM "Conversation" WHERE id = %FOR UPDATE%');
      cancellation = settle(cancelRepairRequest(args(request)));
      await waitForBlocked('%SELECT id FROM "RepairRequest"%"customerId"%FOR UPDATE%');
    });
    assert.ok((await message).value?.id);
    assert.equal((await cancellation).value?.request.status, 'CANCELLED');
    assert.equal(await prisma.message.count({ where: { conversationId: conversation.id } }), 1);
    await assert.rejects(send(conversation), { status: 403 });
  });

  await t.test('a cancellation queued before expiry rechecks the deadline after acquiring the lock', async t => {
    const request = await newRequest();
    const bid = await prisma.bid.create({ data: bidData(request) });
    const conversation = await createConversation(request);
    await send(conversation);
    const cutoff = Date.now() + 60_000;
    await prisma.repairRequest.update({
      where: { id: request.id }, data: { biddingDeadline: new Date(cutoff) },
    });
    let cancellation;
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${request.id} FOR UPDATE`;
      cancellation = settle(cancelRepairRequest(args(request)));
      await waitForBlocked('%SELECT id FROM "RepairRequest"%"customerId"%FOR UPDATE%');
      t.mock.method(Date, 'now', () => cutoff);
    });
    assert.equal((await cancellation).error?.status, 409);
    const { request: persisted } = await getMyRepairRequest(args(request));
    assert.equal(persisted.status, 'OPEN');
    assert.equal(persisted.canCancel, false);
    assert.equal((await prisma.bid.findUnique({ where: { id: bid.id } })).status, 'PENDING');
    assert.equal(await prisma.message.count({ where: { conversationId: conversation.id } }), 1);
  });

});
