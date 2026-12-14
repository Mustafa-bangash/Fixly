import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { on } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout } from 'node:timers/promises';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/conversationRoutes.js';
import { registerChatSocket } from '../src/services/chatSocket.js';
import { AUTH_COOKIE_NAME } from '../src/utils/cookieOptions.js';

// Use Engine.IO's existing WebSocket transport dependency to exercise the real
// app registration and Socket.IO event packets without adding a client package.
const WebSocket = createRequire(import.meta.resolve('engine.io'))('ws');
const requestId = '00000000-0000-4000-8000-000000000001';
const unknownId = '00000000-0000-4000-8000-000000000002';
const notFound = { status: 404, body: { message: 'Repair request not found' } };
const roles = { customer: 'CUSTOMER', stranger: 'CUSTOMER', provider: 'PROVIDER', other: 'PROVIDER', deleted: 'PROVIDER', admin: 'ADMIN' };
const sharedFields = { id: 'customer', fullName: 'Customer', profilePhotoUrl: null };
const secret = 'isolated-pre-bid-messaging-secret';
const originalSecret = process.env.JWT_SECRET;
const originals = [];
let customerSuspended = false;
let providerState = 'ACTIVE';
let server, io, origin, request, job, skills, conversations, messages, conflicts, sockets, eligibilityReads, beforeUpsert, beforeSendWrite, beforeRequestLock, messageRevision, activityWrites, messageConflicts, failMessageWrite;

function mock(target, name, replacement) {
  originals.push([target, name, target[name]]);
  target[name] = replacement;
}

function key(where) {
  const pair = where.requestId_providerId;
  return `${pair.requestId}:${pair.providerId}`;
}

before(async () => {
  process.env.JWT_SECRET = secret;
  mock(prisma.user, 'findUnique', async ({ where }) => where.id === 'deleted' ? null : ({
    id: where.id, role: roles[where.id], isVerified: true, tokenVersion: 0,
    customerSuspended: where.id === "customer" && customerSuspended,
    providerModerationState: where.id === 'provider' ? providerState : 'ACTIVE',
  }));
  mock(prisma.providerSkill, 'findMany', async ({ where, select }) => {
    eligibilityReads++;
    assert.equal(where.removedAt, null);
    assert.deepEqual(where.verificationStatus, { in: ['PENDING', 'APPROVED'] });
    assert.deepEqual(select, { categoryId: true });
    return skills.filter(skill => skill.providerId === where.providerId &&
      where.verificationStatus.in.includes(skill.status)).map(({ categoryId }) => ({ categoryId }));
  });
  mock(prisma.requestBroadcast, 'findUnique', () => assert.fail('Broadcast must not gate conversations'));
  mock(prisma.bid, 'findFirst', () => assert.fail('Bid must not gate conversations'));
  mock(prisma.repairRequest, 'findFirst', async ({ where, select }) => {
    assert.deepEqual(select, { customerId: true });
    assert.deepEqual(where.job, { is: null });
    assert.equal(where.status, 'OPEN');
    assert.deepEqual(where.OR[0], { biddingDeadline: null });
    assert.ok(where.OR[1].biddingDeadline.gt instanceof Date);
    assert.deepEqual(Object.keys(where).sort(), [
      'AND', 'OR', 'categoryId', ...(where.customerId ? ['customerId'] : []), 'id', 'job', 'status',
    ]);
    if (!request || where.id !== request.id || (where.customerId && where.customerId !== request.customerId) ||
        !where.categoryId.in.includes(request.categoryId) || request.status !== 'OPEN' || job ||
        (request.biddingDeadline !== null && request.biddingDeadline <= where.OR[1].biddingDeadline.gt)) return null;
    return { customerId: request.customerId };
  });
  mock(prisma.conversation, 'findUnique', async ({ where, include }) => {
    if (where.requestId_providerId) return conversations.get(key(where)) ?? null;
    const conversation = [...conversations.values()].find(row => row.id === where.id);
    if (!conversation) return null;
    assert.deepEqual(include.request.select, {
      id: true, status: true, biddingDeadline: true, job: { select: { providerId: true, customerId: true } },
    });
    return { ...conversation, request: { id: requestId, status: request.status, biddingDeadline: request.biddingDeadline, job } };
  });
  mock(prisma.conversation, 'findMany', async ({ where, include }) => {
    if (where.providerId) assert.deepEqual(include.customer.select, { id: true, fullName: true, profilePhotoUrl: true });
    if (where.customerId) assert.deepEqual(include.provider.select.user.select, { fullName: true, profilePhotoUrl: true });
    assert.deepEqual(include.request.select, {
      id: true, description: true, status: true,
      categoryId: true, subcategoryId: true, categoryNameSnapshot: true, subcategoryNameSnapshot: true,
      category: { select: { id: true, name: true } },
      subcategory: { select: { id: true, name: true } },
    });
    return [...conversations.values()].filter(row => Object.entries(where).every(([field, value]) => row[field] === value))
      .map(row => ({ ...row, ...(where.providerId ? { customer: sharedFields } : { provider: { userId: row.providerId,
        user: { fullName: 'Provider', profilePhotoUrl: null } } }),
        request: { id: requestId, description: 'Fixture request', status: request.status, categoryId: request.categoryId,
          subcategoryId: null, categoryNameSnapshot: null, subcategoryNameSnapshot: null,
          category: { id: request.categoryId, name: 'Plumbing' }, subcategory: null },
        messages: [] }));
  });
  mock(prisma.conversation, 'upsert', async ({ where, create, update }) => {
    assert.deepEqual(update, {});
    assert.deepEqual(Object.keys(create).sort(), ['customerId', 'providerId', 'requestId']);
    if (beforeUpsert) await beforeUpsert();
    const recordKey = key(where);
    if (conversations.has(recordKey)) {
      const code = conflicts.shift();
      if (code) throw Object.assign(new Error('isolated concurrent insert'), { code });
      return conversations.get(recordKey);
    }
    const row = { ...create, id: `00000000-0000-4000-8100-${String(conversations.size + 1).padStart(12, '0')}`, status: 'OPEN' };
    conversations.set(recordKey, row);
    return row;
  });
  mock(prisma.message, 'findMany', async ({ where, take, include }) => {
    assert.deepEqual(include.sender.select, { id: true, fullName: true, profilePhotoUrl: true });
    return messages.filter(row => row.conversationId === where.conversationId).slice(0, take);
  });
  mock(prisma, '$transaction', async (callback, options) => {
    assert.ok(['Serializable', 'ReadCommitted'].includes(options.isolationLevel));
    const snapshot = messages.slice();
    const revision = messageRevision;
    let updated = false;
    let pending;
    const tx = {
      async $queryRaw([sql, lock], id) {
        if (sql.includes('fixly_lock_provider_marketplace')) return [{ state: id === 'provider' ? providerState : 'ACTIVE' }];
        if (options.isolationLevel === 'Serializable') {
          assert.equal(id, requestId);
          assert.match(lock, /FOR SHARE/);
          return [{ id }];
        }
        assert.equal(options.isolationLevel, 'ReadCommitted');
        if (sql.includes('"RepairRequest"')) {
          assert.equal(id, requestId);
          await beforeRequestLock?.();
        } else {
          assert.match(sql, /"Conversation"/);
          assert.ok([...conversations.values()].some(row => row.id === id));
        }
        assert.match(lock, /FOR UPDATE/);
      },
      providerSkill: prisma.providerSkill,
      repairRequest: prisma.repairRequest,
      conversation: {
        findUnique: prisma.conversation.findUnique,
        upsert: prisma.conversation.upsert,
        async update({ where, data }) {
          assert.ok([...conversations.values()].some(row => row.id === where.id));
          assert.ok(data.updatedAt instanceof Date);
          updated = true;
          await beforeSendWrite?.();
        },
      },
      message: {
        async findFirst({ where, select }) {
          assert.deepEqual(select, { id: true });
          const saved = snapshot.find(row => row.conversationId === where.conversationId && row.senderId === where.senderId);
          return saved ? { id: saved.id } : null;
        },
        async create({ data, include }) {
          assert.deepEqual(include.sender.select, { id: true, fullName: true, profilePhotoUrl: true });
          if (failMessageWrite) throw new Error(data.content);
          pending = { ...data, id: `message-${snapshot.length + 1}`, sentAt: new Date(),
            sender: { id: data.senderId, fullName: data.senderId, profilePhotoUrl: null } };
          return pending;
        },
      },
    };
    const result = await callback(tx);
    if (updated) {
      if (messageRevision !== revision) {
        messageConflicts++;
        throw Object.assign(new Error('isolated concurrent write'), { code: 'P2034' });
      }
      assert.ok(pending);
      messages.unshift(pending);
      messageRevision++;
      activityWrites++;
    }
    return result;
  });

  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api/conversations', routes);
  server = createServer(app);
  io = new Server(server);
  registerChatSocket(io);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const socket of sockets ?? []) socket.terminate();
  await io?.close();
  for (const [target, name, original] of originals.reverse()) target[name] = original;
  if (originalSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
});

beforeEach(() => {
  customerSuspended = false;
  request = { id: requestId, customerId: 'customer', categoryId: 'plumbing', status: 'OPEN',
    biddingDeadline: new Date('2099-01-01'), serviceArea: 'Karachi', detailedAddress: 'PRIVATE' };
  job = null;
  skills = [
    { providerId: 'provider', categoryId: 'plumbing', status: 'PENDING' },
    { providerId: 'other', categoryId: 'plumbing', status: 'APPROVED' },
  ];
  conversations = new Map();
  messages = [];
  conflicts = [];
  sockets = [];
  eligibilityReads = 0;
  beforeUpsert = null;
  beforeSendWrite = null;
  beforeRequestLock = null;
  messageRevision = 0;
  activityWrites = 0;
  messageConflicts = 0;
  failMessageWrite = false;
});

function cookie(user) {
  return `${AUTH_COOKIE_NAME}=${jwt.sign({ id: user, role: roles[user], tokenVersion: 0 }, secret)}`;
}

async function http(path = '', user = 'provider', method = 'GET', data) {
  const headers = user ? { Cookie: cookie(user) } : {};
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${origin}/api/conversations${path}`, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, body: await response.json() };
}

const open = (user = 'provider', body = { requestId }) => http('', user, 'POST', body);
const send = (id, user, content = 'Can you describe the leak?') =>
  http(`/${id}/messages`, user, 'POST', { content, senderId: 'forged' });

async function opened(user, body) {
  const result = await open(user, body);
  assert.equal(result.status, 200);
  assert.equal(result.body.message, 'Conversation retrieved successfully');
  return result.body.conversation;
}

test('pending skill opens an unassigned cross-city request without a bid or broadcast', async () => {
  const row = await opened();
  assert.deepEqual(row, { id: '00000000-0000-4000-8100-000000000001', customerId: 'customer', providerId: 'provider',
    requestId, status: 'OPEN' });
  assert.equal(conversations.size, 1);
});

test('approved skill and legacy null deadline are eligible', async () => {
  request.biddingDeadline = null;
  assert.equal((await opened('other')).providerId, 'other');
});

test('rejected skills, other categories, other providers and missing skills are ineligible', async () => {
  for (const registered of [[], [{ providerId: 'provider', categoryId: 'painting', status: 'APPROVED' }],
    [{ providerId: 'provider', categoryId: 'plumbing', status: 'REJECTED' }],
    [{ providerId: 'other', categoryId: 'plumbing', status: 'APPROVED' }]]) {
    skills = registered;
    assert.deepEqual(await open(), notFound);
  }
  assert.equal(conversations.size, 0);
});

test('missing, expired, closed and assigned requests share the same private response', async () => {
  assert.deepEqual(await open('provider', { requestId: unknownId }), notFound);
  request.biddingDeadline = new Date(0);
  assert.deepEqual(await open(), notFound);
  request.biddingDeadline = null;
  request.status = 'BIDDING_CLOSED';
  assert.deepEqual(await open(), notFound);
  request.status = 'OPEN';
  job = { customerId: 'customer', providerId: 'provider' };
  assert.deepEqual(await open(), notFound);
  assert.deepEqual(await open('customer', { requestId, providerId: 'provider' }), notFound);
  assert.deepEqual(await open('other'), notFound);
  assert.equal(conversations.size, 0);
});

test('customer selects an eligible provider only for an owned request', async () => {
  const body = { requestId, providerId: 'provider' };
  assert.deepEqual(await open('stranger', body), notFound);
  assert.deepEqual(await open('customer', { requestId, providerId: 'arbitrary' }), notFound);
  const row = await opened('customer', body);
  assert.equal(row.customerId, 'customer');
  assert.equal(row.providerId, 'provider');
  assert.equal((await open('customer')).status, 400);
});

test('creation validates identity, request ID and provider overrides before reading eligibility', async () => {
  assert.equal((await open(null)).status, 401);
  assert.equal((await open('admin')).status, 403);
  assert.equal((await open('provider', { requestId: 'invalid' })).status, 400);
  assert.equal((await http('', 'provider', 'POST')).status, 400);
  assert.equal((await open('provider', { requestId, providerId: 'other' })).status, 403);
  assert.equal(eligibilityReads, 0);
});

test('existing participants reopen the same conversation and retain history after eligibility changes', async () => {
  const row = await opened();
  assert.equal((await send(row.id, 'provider')).status, 201);
  skills = [];
  request.status = 'CONFIRMED';
  job = { customerId: 'customer', providerId: 'other' };
  assert.deepEqual(await opened(), row);
  assert.deepEqual(await opened('customer', { requestId, providerId: 'provider' }), row);
  assert.deepEqual(await open('stranger', { requestId, providerId: 'provider' }), notFound);
  assert.equal((await http(`/${row.id}/messages`)).body.messages.length, 1);
  assert.equal(eligibilityReads, 1);
  assert.equal(conversations.size, 1);
});

for (const code of ['P2002', 'P2034']) {
  test(`concurrent opens recover from ${code} and return one conversation`, async () => {
    conflicts = [code];
    const barrier = Promise.withResolvers();
    let arrivals = 0;
    beforeUpsert = async () => {
      if (++arrivals === 2) barrier.resolve();
      await Promise.race([
        barrier.promise,
        setTimeout(1000, undefined, { ref: false }).then(() => assert.fail('Concurrent attempt did not reach upsert')),
      ]);
    };
    const rows = await Promise.all([
      opened(),
      opened('customer', { requestId, providerId: 'provider' }),
    ]);
    assert.equal(conflicts.length, 0);
    assert.deepEqual(rows[0], rows[1]);
    assert.equal(conversations.size, 1);
  });
}

test('REST lists, details and history are participant scoped and keep safe projections', async () => {
  const row = await opened();
  const post = await send(row.id, 'provider', '  Please share a photo. ');
  assert.equal(post.status, 201);
  assert.equal(post.body.data.content, 'Please share a photo.');
  assert.equal(post.body.data.senderId, 'provider');
  for (const user of ['stranger', 'other', 'admin']) {
    assert.deepEqual(await http(`/${row.id}`, user), await http(`/${unknownId}`, user));
    assert.deepEqual(await http(`/${row.id}/messages`, user), await http(`/${unknownId}/messages`, user));
    assert.deepEqual(await send(row.id, user), await send(unknownId, user));
    assert.equal((await send(row.id, user)).status, 404);
  }
  assert.deepEqual((await http('', 'stranger')).body, { conversations: [] });
  assert.deepEqual((await http()).body.conversations[0].customer, sharedFields);
  assert.equal((await http('', 'customer')).body.conversations[0].provider.user.fullName, 'Provider');
  assert.equal((await http(`/${row.id}`, 'customer')).body.conversation.id, row.id);
  assert.equal(messages.length, 1);
});

test('booking permits only the selected provider and customer to send in the selected conversation', async () => {
  const selected = await opened();
  const historical = await opened('other');
  job = { customerId: 'customer', providerId: 'provider' };
  assert.equal((await send(historical.id, 'other')).status, 403);
  assert.equal((await send(historical.id, 'customer')).status, 403);
  assert.equal((await http(`/${historical.id}/messages`, 'other')).status, 200);
  assert.equal((await send(selected.id, 'customer')).status, 201);
  const spokenNumber = 'zero three three one one four four five six seven eight';
  const postBookingSend = await send(selected.id, 'provider', spokenNumber);
  assert.equal(postBookingSend.status, 201);
  assert.equal(postBookingSend.body.data.content, spokenNumber);
  conversations.get(`${requestId}:provider`).status = 'LOCKED';
  assert.equal((await send(selected.id, 'provider')).status, 403);
});

function connect(user) {
  const url = origin.replace('http:', 'ws:') + '/socket.io/?EIO=4&transport=websocket';
  const socket = new WebSocket(url, { headers: { Cookie: cookie(user) } });
  sockets.push(socket);
  const packets = on(socket, 'message', { signal: AbortSignal.timeout(4000) });
  return {
    async handshake() {
      const { value: [packet] } = await packets.next();
      assert.match(String(packet), /^0\{/);
      socket.send('40');
      const { value: [reply] } = await packets.next();
      return String(reply);
    },
    emit(event, data) { socket.send('42' + JSON.stringify([event, data])); },
    async event() {
      const { value: [packet] } = await packets.next();
      assert.match(String(packet), /^42\[/);
      return JSON.parse(String(packet).slice(2));
    },
    async disconnectPacket() {
      const { value: [packet] } = await packets.next();
      return String(packet);
    },
    async close() { await packets.return(); socket.terminate(); },
  };
}

test('Socket.IO joins and sends with the same participant and post-booking rules as REST', async () => {
  const selected = await opened();
  const historical = await opened('other');
  const bookedSocket = connect('provider');
  const otherSocket = connect('other');
  const customerSocket = connect('customer');
  try {
    for (const peer of [bookedSocket, otherSocket, customerSocket]) assert.match(await peer.handshake(), /^40\{/);
    otherSocket.emit('conversation:join', { conversationId: selected.id });
    assert.equal((await otherSocket.event())[0], 'chat:error');

    for (const [peer, conversationId] of [[bookedSocket, selected.id], [customerSocket, selected.id], [otherSocket, historical.id]]) {
      peer.emit('conversation:join', { conversationId });
      assert.deepEqual(await peer.event(), ['conversation:joined', { conversationId }]);
    }

    otherSocket.emit('conversation:leave', null);
    otherSocket.emit('message:send', { conversationId: historical.id, content: 'Before booking' });
    assert.equal((await otherSocket.event())[0], 'message:new');
    job = { customerId: 'customer', providerId: 'provider' };
    otherSocket.emit('message:send', { conversationId: historical.id, content: 'Blocked' });
    const [event, error] = await otherSocket.event();
    assert.equal(event, 'chat:error');
    assert.equal(error.event, 'message:send');
    assert.match(error.message, /booked provider/);
    bookedSocket.emit('message:send', { conversationId: selected.id, content: 'Booked provider' });
    for (const peer of [bookedSocket, customerSocket]) {
      const [eventName, message] = await peer.event();
      assert.equal(eventName, 'message:new');
      assert.equal(message.senderId, 'provider');
    }
    customerSocket.emit('message:send', { conversationId: selected.id, content: 'Booked customer' });
    assert.equal((await bookedSocket.event())[1].senderId, 'customer');
    assert.equal((await customerSocket.event())[0], 'message:new');
    assert.deepEqual(messages.map(row => row.content), ['Booked customer', 'Booked provider', 'Before booking']);
  } finally {
    await Promise.all([bookedSocket, otherSocket, customerSocket].map(peer => peer.close()));
  }
});

test('suspended customers are denied new sockets, connected writes and incoming room messages', async () => {
  const conversation = await opened();
  const provider = connect('provider');
  const incoming = connect('customer');
  const outgoing = connect('customer');
  const peers = [provider, incoming, outgoing];
  try {
    for (const peer of peers) {
      assert.match(await peer.handshake(), /^40/);
      peer.emit('conversation:join', { conversationId: conversation.id });
      assert.equal((await peer.event())[0], 'conversation:joined');
    }
    customerSuspended = true;
    const newConnection = connect('customer');
    peers.push(newConnection);
    assert.match(await newConnection.handshake(), /^44/);
    outgoing.emit('message:send', { conversationId: conversation.id, content: 'Blocked send' });
    assert.match(await outgoing.disconnectPacket(), /^41/);
    assert.equal(messages.length, 0);
    provider.emit('message:send', { conversationId: conversation.id, content: 'Provider update' });
    assert.equal((await provider.event())[0], 'message:new');
    assert.match(await incoming.disconnectPacket(), /^41/);
    assert.deepEqual(messages.map(({ content }) => content), ['Provider update']);
  } finally {
    await Promise.all(peers.map((peer) => peer.close()));
  }
});

test('hard sanctions revoke connected provider sends and room deliveries', async () => {
  const conversation = await opened();
  job = { providerId: 'provider', customerId: 'customer' };
  const [incoming, outgoing, customer] = [connect('provider'), connect('provider'), connect('customer')];
  const peers = [incoming, outgoing, customer];
  try {
    for (const peer of peers) {
      assert.match(await peer.handshake(), /^40/);
      peer.emit('conversation:join', { conversationId: conversation.id });
      assert.equal((await peer.event())[0], 'conversation:joined');
    }
    providerState = 'SUSPENDED';
    const reconnect = connect('provider');
    peers.push(reconnect);
    assert.match(await reconnect.handshake(), /^44/);
    outgoing.emit('message:send', { conversationId: conversation.id, content: 'Blocked update' });
    assert.match(await outgoing.disconnectPacket(), /^41/);
    customer.emit('message:send', { conversationId: conversation.id, content: 'Existing booking update' });
    assert.equal((await customer.event())[0], 'message:new');
    assert.match(await incoming.disconnectPacket(), /^41/);
    assert.deepEqual(messages.map(({ content }) => content), ['Existing booking update']);
  } finally {
    providerState = 'ACTIVE';
    await Promise.all(peers.map(peer => peer.close()));
  }
});

test('Socket.IO rejects a signed session for a missing user with a controlled error', async () => {
  const peer = connect('deleted');
  try {
    assert.deepEqual(JSON.parse((await peer.handshake()).slice(2)), { message: 'Authentication required' });
  } finally {
    await peer.close();
  }
});

test('REST rejects contact and bypass attempts by either participant without side effects', async () => {
  const { id } = await opened();
  for (const [user, body] of [
    ['provider', 'Call 0300 1234567'],
    ['provider', '0300/123/4567'],
    ['provider', 'zero three three one one four four five six seven eight'],
    ['customer', 'oh three double one four five six seven eight nine'],
    ['customer', 'Please call me.'],
    ['customer', 'repair (at) example (dot) com'],
    ['customer', 'https://maps.app.goo.gl/examplePin'],
    ['customer', 'Reach me at repair@example.com'],
    ['provider', 'Continue on https://wa.me/923001234567'],
    ['customer', 'My Telegram handle is repairer'],
    ['customer', 'Contact me at https://other.example/repairer'],
    ['provider', 'We can make a private deal'],
    ['customer', 'House 15, Street 9'],
    ['customer', '33.6844, 73.0479'],
  ]) {
    const result = await send(id, user, body);
    assert.equal(result.status, 400);
    assert.match(result.body.message, /cannot be shared before booking/);
    assert.equal(result.body.message.includes(body), false);
  }
  assert.equal(messages.length, 0);
  assert.equal(activityWrites, 0);
  assert.equal((await send(id, 'provider', 'A 12 mm fitting should cost PKR 1,200.')).status, 201);
  assert.equal(activityWrites, 1);
});

test('only a saved customer reply unlocks the next clarification, including after reopening', async () => {
  const { id } = await opened();
  assert.equal((await send(id, 'provider')).status, 201);
  assert.equal((await opened()).id, id);
  assert.equal((await send(id, 'customer', 'Email customer@example.com')).status, 400);
  const blocked = await send(id, 'provider', 'Is the pipe copper?');
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.message, /Wait for the customer to reply/);
  assert.equal(activityWrites, 1);
  assert.equal((await send(id, 'customer', 'The pipe runs under the sink.')).status, 201);
  assert.equal((await send(id, 'provider', 'Is the pipe copper?')).status, 201);
  assert.equal((await send(id, 'provider', 'Please measure the pipe diameter.')).status, 201);
  assert.equal(activityWrites, 4);
  assert.equal((await http(`/${id}/messages`)).body.messages.length, 4);
});

test('a failed provider write rolls back activity, does not consume the limit, and logs no content', async () => {
  const { id } = await opened();
  const log = console.error;
  const entries = [];
  console.error = (...args) => entries.push(args);
  failMessageWrite = true;
  try {
    const failed = await send(id, 'provider', 'Private repair details');
    assert.deepEqual(failed, { status: 500, body: { message: 'Something went wrong. Please try again.' } });
    assert.equal(messages.length, 0);
    assert.equal(activityWrites, 0);
    assert.deepEqual(entries, [['Unexpected message controller error']]);
  } finally {
    console.error = log;
    failMessageWrite = false;
  }
  assert.equal((await send(id, 'provider')).status, 201);
});

test('simultaneous REST and Socket.IO initial messages share the transaction guard', async () => {
  const { id } = await opened();
  const peer = connect('provider');
  try {
    assert.match(await peer.handshake(), /^40\{/);
    peer.emit('conversation:join', { conversationId: id });
    assert.deepEqual(await peer.event(), ['conversation:joined', { conversationId: id }]);

    const barrier = Promise.withResolvers();
    let arrivals = 0;
    beforeSendWrite = async () => {
      if (++arrivals === 2) barrier.resolve();
      await Promise.race([
        barrier.promise,
        setTimeout(1000, undefined, { ref: false }).then(() => assert.fail('Concurrent send did not reach update')),
      ]);
    };
    const rest = send(id, 'provider', 'What material is the pipe?');
    peer.emit('message:send', { conversationId: id, content: 'How long has it leaked?' });
    const [result, socketResult] = await Promise.all([rest, peer.event()]);
    if (result.status === 201) {
      assert.equal(socketResult[0], 'chat:error');
      assert.match(socketResult[1].message, /Wait for the customer to reply/);
    } else {
      assert.equal(result.status, 403);
      assert.equal(socketResult[0], 'message:new');
    }
    assert.equal(messageConflicts, 1);
    assert.equal(messages.length, 1);
    assert.equal(activityWrites, 1);
  } finally {
    await peer.close();
  }
});

test('Socket.IO rejects private content and broadcasts only successful messages', async () => {
  const { id } = await opened();
  const provider = connect('provider');
  const customer = connect('customer');
  try {
    for (const peer of [provider, customer]) {
      assert.match(await peer.handshake(), /^40\{/);
      peer.emit('conversation:join', { conversationId: id });
      assert.deepEqual(await peer.event(), ['conversation:joined', { conversationId: id }]);
    }
    for (const [peer, content, submissionId] of [
      [provider, 'WhatsApp me at 03001234567', 12],
      [provider, '03 double 1 four 567 89', 13],
      [customer, 'ZERO, three / three (one one); four-four. FIVE six seven eight', undefined],
      [customer, 'Skip the booking process', undefined],
    ]) {
      peer.emit('message:send', { conversationId: id, content, submissionId });
      const [event, error] = await peer.event();
      assert.equal(event, 'chat:error');
      assert.equal(error.event, 'message:send');
      assert.match(error.message, /cannot be shared before booking/);
      assert.equal(error.message.includes(content), false);
      assert.equal(error.submissionId, submissionId);
    }
    assert.equal(activityWrites, 0);
    assert.equal(messages.length, 0);

    provider.emit('message:send', { conversationId: id, content: 'Which fitting leaks?' });
    for (const peer of [provider, customer]) {
      const [event, message] = await peer.event();
      assert.equal(event, 'message:new');
      assert.equal(message.content, 'Which fitting leaks?');
    }

    job = { customerId: 'customer', providerId: 'provider' };
    customer.emit('message:send', { conversationId: id, content: 'Email me at customer@example.com.' });
    for (const peer of [provider, customer]) {
      const [event, message] = await peer.event();
      assert.equal(event, 'message:new');
      assert.equal(message.content, 'Email me at customer@example.com.');
    }
    assert.equal((await send(id, 'provider', 'Call me at 03001234567.')).status, 201);
    assert.equal(activityWrites, 3);
  } finally {
    await Promise.all([provider.close(), customer.close()]);
  }
});

test('REST rejects missing authentication and invalid input without persisting messages', async () => {
  const row = await opened();
  assert.equal((await http(`/${row.id}`, null)).status, 401);
  assert.equal((await http(`/${row.id}/messages`, null)).status, 401);
  assert.equal((await send(row.id, null)).status, 401);
  assert.equal((await http('/bad-id')).status, 400);
  assert.equal((await send('bad-id', 'provider')).status, 400);
  for (const body of [undefined, {}, { content: '   ' }, { content: 'x'.repeat(5001) }]) {
    assert.equal((await http(`/${row.id}/messages`, 'provider', 'POST', body)).status, 400);
  }
  assert.equal(messages.length, 0);
  assert.equal(activityWrites, 0);
  assert.equal((await send(row.id, 'provider', 'x'.repeat(5000))).status, 201);
});

test('a closed, expired or cancelled request preserves unbooked history and rejects further sends', async () => {
  const row = await opened();
  assert.equal((await send(row.id, 'provider')).status, 201);
  for (const state of [{ status: 'OPEN', biddingDeadline: new Date(0) }, { status: 'BIDDING_CLOSED' }, { status: 'CANCELLED' }]) {
    Object.assign(request, state);
    assert.equal((await send(row.id, 'customer')).status, 403);
    assert.equal((await send(row.id, 'provider')).status, 403);
    assert.equal((await http(`/${row.id}/messages`, 'provider')).body.messages.length, 1);
  }
  assert.equal((await http(`/${row.id}/messages`, 'customer')).body.messages.length, 1);
  assert.equal((await http(`/${row.id}/messages`, 'other')).status, 404);
  for (const user of ['customer', 'provider']) {
    const peer = connect(user);
    try {
      assert.match(await peer.handshake(), /^40\{/);
      peer.emit('conversation:join', { conversationId: row.id });
      assert.deepEqual(await peer.event(), ['conversation:joined', { conversationId: row.id }]);
      peer.emit('message:send', { conversationId: row.id, content: 'Which part needs repair?' });
      const [event, error] = await peer.event();
      assert.equal(event, 'chat:error');
      assert.match(error.message, /closed for messaging/);
    } finally {
      await peer.close();
    }
  }
  assert.equal(activityWrites, 1);
});

test('sends waiting on the request recheck booking and closure before writing', async () => {
  const selected = await opened();
  const historical = await opened('other');
  beforeRequestLock = () => { request.status = 'BIDDING_CLOSED'; };
  assert.equal((await send(historical.id, 'other')).status, 403);
  beforeRequestLock = () => { job = { customerId: 'customer', providerId: 'provider' }; };
  const results = await Promise.all([send(historical.id, 'other'), send(selected.id, 'provider')]);
  assert.deepEqual(results.map(result => result.status), [403, 201]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].conversationId, selected.id);
});
