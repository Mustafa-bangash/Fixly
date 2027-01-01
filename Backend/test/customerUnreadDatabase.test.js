import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as connect } from '../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js';

const url = process.env.FIXLY_UNREAD_TEST_DATABASE_URL;
test('customer and provider unread totals, scoped acknowledgements and socket recovery on disposable PostgreSQL', {
  skip: !url, timeout: 30000,
}, async t => {
  assert.match(new URL(url).pathname, /^\/fixly_unread_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import('../src/config/prisma.js');
  const { createApp } = await import('../src/createApp.js');
  const { registerChatSocket, notifyMessageInbox } = await import('../src/services/chatSocket.js');
  const { registerCaseNotificationSocket } = await import('../src/services/caseNotificationSocket.js');
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const io = new Server(server);
  registerChatSocket(io);
  registerCaseNotificationSocket(io);
  app.locals.notifyInbox = id => notifyMessageInbox(io, id);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const clients = [];
  t.after(async () => {
    clients.forEach(client => client.close());
    await io.close();
    await prisma.$disconnect();
  });
  const user = role => prisma.user.create({ data: { role, email: randomUUID() + '@example.invalid', phone: randomUUID(),
    passwordHash: 'fixture', fullName: 'Unread fixture', isVerified: true,
    ...(role === 'PROVIDER' && { providerProfile: { create: { isVerified: true } } }) } });
  const customer = await user('CUSTOMER'), other = await user('CUSTOMER'), provider = await user('PROVIDER');
  const category = await prisma.serviceCategory.create({ data: { name: randomUUID() } });
  async function thread() {
    const request = await prisma.repairRequest.create({ data: { customerId: customer.id, categoryId: category.id,
      description: 'Repair a tap', status: 'OPEN', biddingDeadline: new Date(Date.now() + 3600000) } });
    return (await prisma.conversation.create({ data: { requestId: request.id, customerId: customer.id, providerId: provider.id } })).id;
  }
  const first = await thread(), second = await thread();
  const token = actor => jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET);
  async function api(actor, path, body, expected = 200) {
    const response = await fetch(origin + '/api/conversations/' + path, {
      headers: { Authorization: 'Bearer ' + token(actor), 'Content-Type': 'application/json' },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  const count = async (actor = customer) => (await api(actor, 'unread')).unreadCount;
  function socket(actor, namespace = '') {
    const client = connect(origin + namespace, { auth: { token: token(actor) }, forceNew: true });
    clients.push(client);
    return client;
  }
  const inbox = socket(customer, '/case-updates');
  await once(inbox, 'cases:ready');
  const writer = socket(provider);
  writer.emit('conversation:join', { conversationId: first });
  await once(writer, 'conversation:joined');
  const changed = once(inbox, 'messages:changed');
  writer.emit('message:send', { conversationId: first, content: 'Which tap is leaking?' });
  const [message] = await once(writer, 'message:new');
  assert.deepEqual(await changed, [{}]);
  assert.equal('customerUnread' in message, false);
  assert.equal(await count(), 1);
  const providerInbox = socket(provider, '/case-updates');
  await once(providerInbox, 'cases:ready');
  const providerChanged = once(providerInbox, 'messages:changed');
  const reply = await api(customer, first + '/messages', { content: 'The kitchen tap.' }, 201);
  assert.deepEqual(await providerChanged, [{}]);
  assert.equal('providerUnread' in reply.data, false);
  const providerCounts = () => api(provider, 'provider/unread');
  assert.deepEqual(await providerCounts(), { unreadCount: 1, conversations: [{ conversationId: first, count: 1 }] });
  assert.equal(await count(), 1);
  inbox.disconnect();
  const next = await api(provider, first + '/messages', { content: 'Thank you.' }, 201);
  const separate = await api(provider, second + '/messages', { content: 'Is it upstairs?' }, 201);
  inbox.connect();
  await once(inbox, 'cases:ready');
  assert.equal(await count(), 3);
  assert.equal(await count(other), 0);
  await api(provider, 'unread', null, 403);
  await api(other, first + '/messages/read', { messageIds: [message.id] }, 404);
  await api(provider, first + '/messages/read', { messageIds: [message.id] }, 403);
  await api(customer, first + '/messages/read', { messageIds: [] }, 400);
  const ack = ids => api(customer, first + '/messages/read', { messageIds: ids });
  assert.equal((await ack([message.id, message.id, separate.data.id])).count, 1);
  assert.equal((await ack([message.id])).count, 0);
  assert.equal(await count(), 2);
  await Promise.all([notifyMessageInbox(io, customer.id), notifyMessageInbox(io, customer.id)]);
  assert.equal(await count(), 2);
  const history = await api(customer, first + '/messages?before=' + next.data.id);
  assert.equal(history.messages.length, 2);
  assert.equal(history.messages[0].customerUnread, false);
  assert.equal('customerUnread' in (await api(provider, first + '/messages')).messages[0], false);
  assert.equal((await ack([next.data.id])).count, 1);
  assert.equal(await count(), 1);
  await api(customer, second + '/messages/read', { messageIds: [separate.data.id] });
  assert.equal(await count(), 0);
  const stranger = await user('PROVIDER');
  const path = 'provider/' + first + '/messages/read';
  const body = { messageIds: [reply.data.id, reply.data.id, message.id] };
  await api(customer, 'provider/unread', null, 403);
  await api(customer, path, body, 403);
  await api(stranger, path, body, 404);
  assert.equal((await api(stranger, 'provider/unread')).unreadCount, 0);
  assert.equal((await api(provider, 'provider/' + second + '/messages/read', body)).count, 0);
  const prior = await api(provider, first + '/messages?before=' + next.data.id);
  assert.equal(prior.messages.at(-1).providerUnread, true);
  assert.equal('providerUnread' in history.messages.at(-1), false);
  assert.equal((await api(provider, path, body)).count, 1);
  assert.equal((await api(provider, path, body)).count, 0);
  assert.equal((await providerCounts()).unreadCount, 0);
  providerInbox.disconnect();
  const reader = socket(customer);
  reader.emit('conversation:join', { conversationId: second });
  await once(reader, 'conversation:joined');
  reader.emit('message:send', { conversationId: second, content: 'Yes, upstairs.' });
  const [incoming] = await once(reader, 'message:new');
  assert.equal('providerUnread' in incoming, false);
  providerInbox.connect();
  await once(providerInbox, 'cases:ready');
  assert.deepEqual(await providerCounts(), { unreadCount: 1, conversations: [{ conversationId: second, count: 1 }] });
});
