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
let server, io, origin, request, job, skills, conversations, messages, conflicts, sockets, eligibilityReads, beforeUpsert;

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
  }));
  mock(prisma.providerSkill, 'findMany', async ({ where, select }) => {
    eligibilityReads++;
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
      'OR', 'categoryId', ...(where.customerId ? ['customerId'] : []), 'id', 'job', 'status',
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
      id: true, status: true, job: { select: { providerId: true, customerId: true } },
    });
    return { ...conversation, request: { id: requestId, status: request.status, job } };
  });
  mock(prisma.conversation, 'findMany', async ({ where, include }) => {
    if (where.providerId) assert.deepEqual(include.customer.select, { id: true, fullName: true, profilePhotoUrl: true });
    if (where.customerId) assert.deepEqual(include.provider.select.user.select, { fullName: true, profilePhotoUrl: true });
    assert.deepEqual(include.request.select, { id: true, description: true, status: true });
    return [...conversations.values()].filter(row => Object.entries(where).every(([field, value]) => row[field] === value))
      .map(row => ({ ...row, ...(where.providerId ? { customer: sharedFields } : { provider: { userId: row.providerId,
        user: { fullName: 'Provider', profilePhotoUrl: null } } }), messages: [] }));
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
    const row = { ...create, id: `conversation-${conversations.size + 1}`, status: 'OPEN' };
    conversations.set(recordKey, row);
    return row;
  });
  mock(prisma.job, 'findUnique', async ({ where }) => {
    assert.equal(where.requestId, requestId);
    return job;
  });
  mock(prisma.message, 'create', async ({ data, include }) => {
    assert.deepEqual(include.sender.select, { id: true, fullName: true, profilePhotoUrl: true });
    const row = { ...data, id: `message-${messages.length + 1}`, sentAt: new Date(),
      sender: { id: data.senderId, fullName: data.senderId, profilePhotoUrl: null } };
    messages.unshift(row);
    return row;
  });
  mock(prisma.message, 'findMany', async ({ where, take, include }) => {
    assert.deepEqual(include.sender.select, { id: true, fullName: true, profilePhotoUrl: true });
    return messages.filter(row => row.conversationId === where.conversationId).slice(0, take);
  });
  mock(prisma.conversation, 'update', async ({ where, data }) => {
    assert.ok([...conversations.values()].some(row => row.id === where.id));
    assert.ok(data.updatedAt instanceof Date);
  });
  mock(prisma, '$transaction', async (callback, options) => {
    if (options) assert.deepEqual(options, { isolationLevel: 'Serializable' });
    return callback(prisma);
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
  assert.deepEqual(row, { id: 'conversation-1', customerId: 'customer', providerId: 'provider',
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
    assert.equal((await http(`/${row.id}`, user)).status, 403);
    assert.equal((await http(`/${row.id}/messages`, user)).status, 403);
    assert.equal((await send(row.id, user)).status, 403);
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
  assert.equal((await send(selected.id, 'provider')).status, 201);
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

test('Socket.IO rejects a signed session for a missing user with a controlled error', async () => {
  const peer = connect('deleted');
  try {
    assert.deepEqual(JSON.parse((await peer.handshake()).slice(2)), { message: 'Authentication required' });
  } finally {
    await peer.close();
  }
});
