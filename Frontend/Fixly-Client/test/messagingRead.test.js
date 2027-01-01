import { backModule } from './helpers/customerBack.js';
import { complaintLinkModule } from './helpers/complaintLinkModule.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryRouter } from 'react-router-dom';
import { ROUTES } from '../src/utils/routes.js';
import { providerLoginDestination } from '../src/utils/authNavigation.js';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const apiUrl = url((await read('../src/api/axiosInstance.js')).replace("'axios'", JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const messagingUrl = url((await read('../src/api/messagingApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const requestUrl = url((await read('../src/api/repairRequestApi.js')).replace('"./axiosInstance.js"', JSON.stringify(apiUrl)));
const hooks = url('export const useLayoutEffect=(fn,deps)=>globalThis.chatUI.useEffect(fn,deps);export const useCallback=(fn,deps)=>globalThis.chatUI.useCallback(fn,deps);export const useState=v=>globalThis.chatUI.useState(v);export const useRef=v=>globalThis.chatUI.useRef(v);export const useEffect=(fn,deps)=>globalThis.chatUI.useEffect(fn,deps);');
const redux = url('export const useSelector=fn=>fn({auth:{user:globalThis.chatUI.user,isAuthenticated:globalThis.chatUI.authenticated,authInitialized:true,sessionError:globalThis.chatUI.sessionError||""}});export const useDispatch=()=>globalThis.chatUI.dispatch;');
const auth = url("export const selectCurrentUser=s=>s.auth.user;export const restoreSession=()=>({type:'restoreSession'});export const selectIsAuthenticated=s=>s.auth.isAuthenticated;export const selectAuthInitialized=s=>s.auth.authInitialized;export const selectSessionError=s=>s.auth.sessionError;");
const socketUrl = url(`const socket={get connected(){return globalThis.chatUI.socket.connected;},on:(...args)=>globalThis.chatUI.socket.on(...args),off:(...args)=>globalThis.chatUI.socket.off(...args),connect:()=>globalThis.chatUI.socket.connect(),disconnect:()=>globalThis.chatUI.socket.disconnect(),emit:(...args)=>globalThis.chatUI.socket.emit(...args),volatile:{emit:(...args)=>globalThis.chatUI.socket.emit(...args)}};export default socket;`);
const realtimeUrl = url((await read('../src/hooks/useConversationChat.js')).replace("'react'", JSON.stringify(hooks)).replace("'../services/socket.js'", JSON.stringify(socketUrl)));
let hookSource = await read('../src/hooks/useCustomerMessages.js');
for (const [specifier, target] of Object.entries({ react: hooks, 'react-redux': redux, '../store/authSlice.js': auth, '../api/messagingApi.js': messagingUrl, './useConversationChat.js': realtimeUrl, '../api/repairRequestApi.js': requestUrl })) hookSource = hookSource.replace(`'${specifier}'`, JSON.stringify(target));
const hookUrl = url(hookSource);

const providerApiUrl = url((await read('../src/api/providerRequestApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const routerUrl = url(`export const Link = 'a'; export const useLocation=()=>({});
  export { generatePath } from ${JSON.stringify(import.meta.resolve('react-router-dom'))};
  export const useSearchParams = () => globalThis.chatUI.useSearchParams();`);
const inboxSource = (await read('../src/pages/customer/CustomerInbox.jsx'))
  .replace("'../../components/common/CustomerBack.jsx'", JSON.stringify(backModule))
  .replace("'../../hooks/useMessageUnread.js'", JSON.stringify(url('export const useMessageUnread=()=>null,useVisibleReads=()=>{};')))
  .replace("'react'", JSON.stringify(hooks))
  .replace("'react-router-dom'", JSON.stringify(routerUrl))
  .replace("'../../utils/routes.js'", JSON.stringify(import.meta.resolve('../src/utils/routes.js')))
  .replace("'../../utils/complaints.js'", JSON.stringify(import.meta.resolve('../src/utils/complaints.js')));
const inbox = await transformWithOxc(inboxSource, 'CustomerInbox.jsx', { jsx: { runtime: 'automatic' } });
const inboxUrl = url(inbox.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
const source = (await read('../src/pages/customer/CustomerMessagesPage.jsx')).replace("'./CustomerInbox.jsx'", JSON.stringify(inboxUrl));
const pageCode = source.replace("'../../components/complaints/ComplaintLink.jsx'", JSON.stringify(await complaintLinkModule())).replace("'react'", JSON.stringify(hooks)).replace("'../../hooks/useCustomerMessages.js'", JSON.stringify(hookUrl)).replace("'react-router-dom'", JSON.stringify(routerUrl)).replace("'../../api/providerRequestApi.js'", JSON.stringify(providerApiUrl)).replace("'../../utils/routes.js'", JSON.stringify(import.meta.resolve('../src/utils/routes.js')));
const transformed = await transformWithOxc(pageCode, 'CustomerMessagesPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Page } = await import(url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
const rawText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(rawText).join(' ') : node?.props && !node.props.hidden ? rawText(node.props.children) : '';
const text = node => rawText(node).replace(/\s+/g, ' ').trim();
function all(node, predicate) { if (Array.isArray(node)) return node.flatMap(child => all(child, predicate)); if (!node || typeof node !== 'object') return []; return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)]; }
const id1 = '11111111-1111-4111-8111-111111111111', id2 = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';
const message = (id = 'message-1', conversationId = id1, senderId = 'provider-1') => ({ id, conversationId, jobId: null, senderId, content: 'Actual saved message', sentAt: '2026-10-27T20:15:32.112Z', sender: { id: senderId, fullName: 'Fixture Technician', profilePhotoUrl: null } });
const conversation = (id = id1, name = 'Fixture Technician') => ({ id, customerId: 'customer-1', providerId: 'provider-1', requestId, status: 'OPEN', createdAt: '2026-10-27T00:00:00Z', updatedAt: '2026-10-27T20:15:32.112Z', provider: { userId: 'provider-1', user: { fullName: name, profilePhotoUrl: 'https://example.com/provider.jpg' } }, request: { id: requestId, description: 'Door repair', status: 'OPEN', job: null }, messages: [{ id: 'latest-1', content: 'Real last message', senderId: 'provider-1', sentAt: '2026-10-27T20:15:32.112Z' }] });
const failure = status => Object.assign(new Error('private backend diagnostic'), { response: { status } });
function harness({ conversations = [conversation()], respond, authenticated = false,
  role = 'CUSTOMER', initialEntries = [ROUTES.providerMessages] } = {}) {
  const navigation = createMemoryRouter([{ path: ROUTES.providerMessages }], { initialEntries });
  let cursor = 0, tree, effects = [], response = respond;
  const slots = [], calls = [], actions = [], listeners = new Map();
  const defaultResponse = config => {
    if (config.url === '/conversations') return { conversations };
    if (config.url.startsWith('/repair-requests/')) return { request: { id: requestId, category: { name: 'Carpenter' } } };
    const selectedId = config.url.split('/')[2];
    if (config.url.endsWith('/messages')) return { messages: [message('saved-' + selectedId, selectedId)] };
    return { conversation: { ...conversation(selectedId), provider: undefined } };
  };
  api.defaults.adapter = async config => { calls.push(config); const result = response ? await response(config, defaultResponse) : defaultResponse(config); return { data: result, status: 200, statusText: 'OK', headers: {}, config }; };
  globalThis.window = { addEventListener: (event, fn) => listeners.set(event, fn), removeEventListener: (event, fn) => { if (listeners.get(event) === fn) listeners.delete(event); } };
  const socketListeners = new Map();
  const socket = { connected: false, connects: 0, disconnects: 0, emissions: [],
    on(event, handler) { if (!socketListeners.has(event)) socketListeners.set(event, new Set()); socketListeners.get(event).add(handler); },
    off(event, handler) { socketListeners.get(event)?.delete(handler); },
    emit(event, payload) { this.emissions.push({ event, payload }); },
    server(event, payload) { if (event === 'connect') this.connected = true; if (event === 'disconnect' || event === 'connect_error') this.connected = false; for (const handler of [...(socketListeners.get(event) || [])]) handler(payload); },
    connect() { this.connects += 1; },
    disconnect() { this.disconnects += 1; const wasConnected = this.connected; this.connected = false; if (wasConnected) this.server('disconnect', 'io client disconnect'); },
    count(event) { return socketListeners.get(event)?.size || 0; },
  };
  const ui = { socket, authenticated, user: { id: role === 'PROVIDER' ? 'provider-1' : 'customer-1', role }, dispatch: action => actions.push(action),
    useSearchParams() {
      return [new URLSearchParams(navigation.state.location.search),
        (params, options) => navigation.navigate({ search: new URLSearchParams(params).toString() }, options)];
    },
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }]; },
    useCallback(fn, deps) { const index = cursor++; const old = slots[index]; if (!old || deps.some((value, i) => value !== old.deps[i])) slots[index] = { fn, deps }; return slots[index].fn; },
    useRef(initial) { const index = cursor++; return slots[index] ||= { current: initial }; },
    useEffect(callback, deps) { const index = cursor++; const old = slots[index]; if (!old || deps.some((value, i) => value !== old.deps[i])) { old?.cleanup?.(); const effect = { deps }; slots[index] = effect; effects.push(() => { effect.cleanup = callback(); }); } },
  };
  function render() { cursor = 0; effects = []; globalThis.chatUI = ui; tree = Page({ role }); if (typeof tree.type === 'function') tree = tree.type(tree.props); effects.forEach(run => run()); return tree; }
  render();
  return { socket, calls, actions, ui, listeners, navigation, render, get tree() { return tree; }, respond(fn) { response = fn; },
    async settle() { await new Promise(resolve => setTimeout(resolve, 0)); render(); }, async ready() { await this.settle(); await this.settle(); },
    choose(id) { const button = all(tree, node => node.type === 'button' && node.key === id)[0]; assert.ok(button); button.props.onClick(); render(); },
    focus() { listeners.get('focus')?.(); render(); }, unmount() { slots.forEach(slot => slot?.cleanup?.()); navigation.dispose(); },
  };
}

test('maps real conversation, provider, preview and authorized category using only credentialed GETs', async () => {
  const h = harness(); assert.match(text(h.tree), /Loading conversations/); await h.ready();
  for (const value of ['Fixture Technician', 'Carpenter', 'Actual saved message']) assert.ok(text(h.tree).includes(value), value);
  assert.ok(h.calls.every(call => call.method === 'get' && call.withCredentials));
  assert.deepEqual(h.calls.find(call => call.url.endsWith('/messages')).params, { limit: 100 });
  assert.ok(h.calls.some(call => call.url === `/conversations/${id1}`));
  assert.equal(text(h.tree).includes(id1), false); assert.equal(text(h.tree).includes(requestId), false);
  h.unmount();
});
test('sample identities, messages, ratings and verification are not displayed', async () => {
  const h = harness(); await h.ready();
  for (const fake of ['Usman Tariq', 'Bilal Ahmed', 'AC Repair', 'Washing Machine', 'Salam Ahmed', 'Verified', '★', '4.8', '4.6', 'Just now']) assert.equal(text(h.tree).includes(fake), false, fake);
  assert.equal(all(h.tree, node => node.type === 'img' && node.props.src === 'https://example.com/provider.jpg').length, 2);
  assert.match(text(h.tree), /FT/);
  h.unmount();
});
test('empty conversation list is safe and performs no request-detail or history calls', async () => {
  const h = harness({ conversations: [] }); await h.ready(); assert.match(text(h.tree), /No conversations yet/); assert.equal(h.calls.length, 1);
  assert.equal(inputOf(h), undefined); h.unmount();
});
test('empty histories show a truthful empty state', async () => {
  const h = harness({ respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: [] } : fallback(config) }); await h.ready(); assert.match(text(h.tree), /No messages yet/); h.unmount();
});
test('persisted sender IDs preserve original sent and received bubble alignment and timestamps', async () => {
  const received = message('received'), sent = { ...message('sent', id1, 'customer-1'), content: 'Customer saved reply' };
  const h = harness({ respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: [received, sent] } : fallback(config) }); await h.ready();
  const incoming = all(h.tree, node => node.key === 'received')[0], outgoing = all(h.tree, node => node.key === 'sent')[0];
  assert.ok(incoming.props.className.includes('mr-auto items-start')); assert.ok(outgoing.props.className.includes('ml-auto items-end'));
  assert.ok(all(outgoing, node => node.props?.className?.includes('bg-brand text-white rounded-br-xs')).length); const time = all(incoming, node => node.type === 'time')[0];
  assert.equal(time.props.title, new Date(received.sentAt).toLocaleString());
  assert.match(text(time), /^\d{1,2}:\d{2} [AP]M$/);
  h.unmount();
});
test('stable selection survives conversation reordering and category reads are cached per request', async () => {
  const rows = [conversation(), conversation(id2, 'Second Technician')]; const h = harness({ conversations: rows }); await h.ready(); h.choose(id2); await h.settle();
  h.respond((config, fallback) => config.url === '/conversations' ? { conversations: [...rows].reverse() } : fallback(config)); h.focus(); await h.ready();
  const selected = all(h.tree, node => node.type === 'button' && node.props['aria-pressed'] === true)[0]; assert.equal(selected.key, id2);
  assert.equal(h.calls.filter(call => call.url.startsWith('/repair-requests/')).length, 1); h.unmount();
});
test('removed conversation safely falls back to an existing stable ID after refresh', async () => {
  const h = harness({ conversations: [conversation(), conversation(id2, 'Second Technician')] }); await h.ready(); h.choose(id2); await h.settle();
  h.respond((config, fallback) => config.url === '/conversations' ? { conversations: [conversation()] } : fallback(config)); h.focus(); await h.ready();
  assert.equal(all(h.tree, node => node.type === 'button' && node.props['aria-pressed'] === true)[0].key, id1); h.unmount();
});
test('late history cannot overwrite a newly selected conversation', async () => {
  let finish;
  const h = harness({ conversations: [conversation(), conversation(id2, 'Second Technician')], respond: (config, fallback) => config.url === `/conversations/${id1}/messages` ? new Promise(resolve => { finish = resolve; }) : config.url === `/conversations/${id2}/messages` ? { messages: [{ ...message('second-message', id2), content: 'Second chat only' }] } : fallback(config) });
  await h.ready(); h.choose(id2); await h.settle(); finish({ messages: [{ ...message('late', id1), content: 'Stale first chat' }] }); await h.settle();
  assert.match(text(h.tree), /Second chat only/); assert.equal(text(h.tree).includes('Stale first chat'), false); assert.equal(h.calls.find(call => call.url === `/conversations/${id1}/messages`).signal.aborted, true); h.unmount();
});
test('unmount aborts pending reads and removes the refresh listener', async () => {
  let finish; const h = harness({ respond: () => new Promise(resolve => { finish = resolve; }) }); const initial = h.tree;
  h.unmount(); assert.ok(h.calls.every(call => call.signal.aborted)); assert.equal(h.listeners.size, 0);
  finish({ conversations: [] }); await h.settle(); assert.equal(text(h.tree), text(initial));
});
test('list network errors and invalid payloads show safe errors without confirmed logout', async () => {
  for (const mode of ['network', 'invalid']) {
    const h = harness({ respond: () => { if (mode === 'network') throw new Error('private backend diagnostic'); return { conversations: [{}] }; } }); await h.ready();
    assert.match(text(h.tree), /Unable to load conversations/); assert.equal(text(h.tree).includes('private backend diagnostic'), false); assert.deepEqual(h.actions, []); h.unmount();
  }
});
test('401 restores the existing authentication boundary while list 403/404 do not invent a session', async () => {
  for (const status of [401, 403, 404]) {
    const h = harness({ respond: () => { throw failure(status); } }); await h.ready();
    assert.match(text(h.tree), status === 401 ? /session has expired/ : /conversations are unavailable/); assert.equal(h.actions.length, status === 401 ? 1 : 0); h.unmount();
  }
});
test('history 401, 403, 404 and server failures never display old or unauthorized messages', async () => {
  for (const status of [401, 403, 404, 500]) {
    const h = harness({ respond: (config, fallback) => { if (config.url.endsWith('/messages')) throw failure(status); return fallback(config); } }); await h.ready();
    assert.match(text(h.tree), status === 401 ? /session has expired/ : status === 500 ? /Unable to load messages/ : /conversation is unavailable/);
    assert.equal(text(h.tree).includes('Actual saved message'), false); assert.equal(h.actions.length, status === 401 ? 1 : 0); h.unmount();
  }
});
test('detail authorization is required even if a history response succeeds', async () => {
  const h = harness({ respond: (config, fallback) => { if (config.url === `/conversations/${id1}`) throw failure(403); return fallback(config); } }); await h.ready();
  assert.match(text(h.tree), /conversation is unavailable/); assert.equal(text(h.tree).includes('Actual saved message'), false); h.unmount();
});
test('wrong-owner conversation and cross-conversation messages are rejected', async () => {
  const foreignList = harness({ conversations: [{ ...conversation(), customerId: 'other-customer' }] }); await foreignList.ready(); assert.match(text(foreignList.tree), /Unable to load conversations/); foreignList.unmount();
  const h = harness({ respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: [message('foreign', id2)] } : fallback(config) }); await h.ready(); assert.match(text(h.tree), /Unable to load messages/); assert.equal(text(h.tree).includes('Actual saved message'), false); h.unmount();
});
test('failed category lookup does not fabricate a service or hide readable messages and retries on focus', async () => {
  let categoryFails = true;
  const h = harness({ respond: (config, fallback) => { if (categoryFails && config.url.startsWith('/repair-requests/')) throw failure(404); return fallback(config); } }); await h.ready();
  assert.match(text(h.tree), /Service unavailable/); assert.match(text(h.tree), /Actual saved message/);
  categoryFails = false; h.focus(); await h.ready(); assert.match(text(h.tree), /Carpenter/); h.unmount();
});
test('account switching hides old content and late responses cannot restore it', async () => {
  const h = harness(); await h.ready(); h.ui.user = { id: 'customer-2', role: 'CUSTOMER' };
  h.respond(config => config.url === '/conversations' ? { conversations: [] } : Promise.reject(failure(403))); h.render();
  assert.equal(text(h.tree).includes('Fixture Technician'), false); assert.equal(text(h.tree).includes('Actual saved message'), false); await h.ready(); assert.match(text(h.tree), /No conversations yet/); h.unmount();
});
test('latest-100 history limitation is truthful and never claims complete history', async () => {
  const h = harness({ respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: Array.from({ length: 100 }, (_, i) => message(`m-${i}`)) } : fallback(config) }); await h.ready();
  assert.equal(all(h.tree, node => typeof node.key === 'string' && /^m-[0-9]+$/.test(node.key)).length, 100); assert.equal(text(h.tree).includes('All messages'), false); assert.equal(h.calls.filter(call => call.url.endsWith('/messages')).length, 1); h.unmount();
});
test('disabled composer cannot append messages or send writes even if its submit handler is invoked', async () => {
  const h = harness(); await h.ready(); const before = text(h.tree), count = h.calls.length;
  const input = inputOf(h), send = all(h.tree, node => node.type === 'button' && text(node) === 'Send')[0];
  assert.equal(input.props.disabled, true); assert.equal(send.props.disabled, true); assert.equal(input.props.value, '');
  let prevented = false; all(h.tree, node => node.type === 'form')[0].props.onSubmit({ preventDefault() { prevented = true; } }); h.render();
  assert.equal(prevented, true); assert.equal(text(h.tree), before); assert.equal(h.calls.length, count); assert.ok(h.calls.every(call => call.method === 'get')); assert.equal(h.socket.emissions.some(item => item.event === 'message:send'), false); h.unmount();
});
test('read API IDs are encoded, shared credentials are preserved and only supported limit is sent', async () => {
  const { getConversations, getConversation, getConversationMessages } = await import(messagingUrl); const calls = [];
  api.defaults.adapter = async config => { calls.push(config); return { data: {}, status: 200, statusText: 'OK', headers: {}, config }; };
  await getConversations(); await getConversation('id/with?query'); await getConversationMessages('id/with?query');
  assert.deepEqual(calls.map(call => call.url), ['/conversations', '/conversations/id%2Fwith%3Fquery', '/conversations/id%2Fwith%3Fquery/messages']);
  assert.deepEqual(calls[2].params, { limit: 100 }); assert.ok(calls.every(call => call.withCredentials && call.method === 'get'));
});
test('customer navigation targets the selected request', async () => {
  const h = harness(); await h.ready(); const link = all(h.tree, node => node.type === 'a')[0]; assert.equal(link.props.to, '/requests'); assert.deepEqual(link.props.state, { requestId }); assert.equal(text(link), 'View request'); h.unmount();
});

const inputOf = h => all(h.tree, node => node.type === 'input' && node.props['aria-label'] === 'Message')[0];
const submitOf = h => all(h.tree, node => node.type === 'form')[0].props.onSubmit;
const sends = h => h.socket.emissions.filter(item => item.event === 'message:send');
async function connectChat(h, id = id1) {
  await h.ready(); h.socket.server('connect'); h.render();
  h.socket.server('conversation:joined', { conversationId: id }); h.render(); await h.settle();
}
function type(h, value) { inputOf(h).props.onChange({ target: { value } }); h.render(); }
function send(h) { submitOf(h)({ preventDefault() {} }); h.render(); }

test('authenticated customers connect once; cached identity, providers and unauthenticated customers do not connect', async () => {
  const h = harness({ authenticated: true }); await h.ready(); assert.equal(h.socket.connects, 1); h.render(); h.render(); assert.equal(h.socket.connects, 1); h.unmount();
  const unauth = harness(); await unauth.ready(); assert.equal(unauth.socket.connects, 0); unauth.unmount();
  const provider = harness({ authenticated: true }); provider.ui.user = { id: 'provider-1', role: 'PROVIDER' }; provider.render(); assert.equal(provider.socket.connected, false); assert.ok(provider.socket.disconnects > 0); provider.unmount();
});
test('composer waits for actual connection, authorization and matching room confirmation', async () => {
  const h = harness({ authenticated: true }); await h.ready(); assert.equal(inputOf(h).props.disabled, true);
  h.socket.server('connect'); h.render(); assert.equal(inputOf(h).props.disabled, true);
  assert.deepEqual(h.socket.emissions.find(item => item.event === 'conversation:join').payload, { conversationId: id1 });
  h.socket.server('conversation:joined', { conversationId: id2 }); h.render(); assert.equal(inputOf(h).props.disabled, true);
  h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); await h.settle(); assert.equal(inputOf(h).props.disabled, false); h.unmount();
});
test('unauthorized detail cannot trigger a room join', async () => {
  const h = harness({ authenticated: true, respond: (config, fallback) => { if (config.url === `/conversations/${id1}`) throw failure(403); return fallback(config); } });
  await h.ready(); h.socket.server('connect'); h.render(); assert.equal(h.socket.emissions.filter(item => item.event === 'conversation:join').length, 0); assert.equal(inputOf(h), undefined); h.unmount();
});
test('logout, session invalidation and unmount disconnect sockets and remove hook listeners', async () => {
  for (const mode of ['logout', 'invalid']) {
    const h = harness({ authenticated: true }); await connectChat(h);
    if (mode === 'logout') { h.ui.authenticated = false; h.ui.user = null; } else h.ui.sessionError = 'Unable to confirm session';
    h.render(); assert.equal(h.socket.connected, false); assert.equal(Boolean(inputOf(h) && !inputOf(h).props.disabled), false);
    for (const event of ['connect', 'disconnect', 'connect_error', 'conversation:joined', 'message:new', 'chat:error']) assert.equal(h.socket.count(event), 0, event); h.unmount();
  }
});
test('switching leaves the previous room and ignores stale room acknowledgements', async () => {
  const h = harness({ authenticated: true, conversations: [conversation(), conversation(id2, 'Second Technician')] }); await connectChat(h);
  h.choose(id2); await h.settle(); assert.ok(h.socket.emissions.some(item => item.event === 'conversation:leave' && item.payload.conversationId === id1));
  h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); assert.equal(inputOf(h).props.disabled, true);
  h.socket.server('conversation:joined', { conversationId: id2 }); h.render(); await h.settle(); assert.equal(inputOf(h).props.disabled, false);
  assert.equal(h.socket.count('message:new'), 1); assert.equal(h.socket.count('conversation:joined'), 1); h.unmount();
});
test('every reconnection resets room state, rejoins, and recovers missed persisted history', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); const joins = h.socket.emissions.filter(item => item.event === 'conversation:join').length;
  h.socket.server('disconnect', 'transport close'); h.render(); assert.equal(inputOf(h).props.disabled, true);
  h.respond((config, fallback) => config.url.endsWith('/messages') ? { messages: [{ ...message('missed'), content: 'Message received while offline' }] } : fallback(config));
  h.socket.server('connect'); h.render(); assert.equal(inputOf(h).props.disabled, true);
  assert.equal(h.socket.emissions.filter(item => item.event === 'conversation:join').length, joins + 1);
  h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); await h.settle();
  assert.match(text(h.tree), /Message received while offline/); assert.equal(inputOf(h).props.disabled, false); assert.equal(sends(h).length, 0); h.unmount();
});
test('sending uses only socket transport and renders only the persisted server echo', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); type(h, '  New real message  ');
  send(h);
  const [{ payload }] = sends(h);
  assert.deepEqual(payload, { conversationId: id1, content: 'New real message', submissionId: payload.submissionId });
  assert.ok(Number.isSafeInteger(payload.submissionId));
  assert.equal(text(h.tree).includes('New real message'), false); assert.equal(inputOf(h).props.value, '  New real message  '); assert.equal(inputOf(h).props.disabled, true);
  const echo = { ...message('persisted-own', id1, 'customer-1'), content: 'New real message', sentAt: '2026-10-28T00:00:00Z' };
  h.socket.server('message:new', echo); h.render(); assert.match(text(h.tree), /New real message/); assert.equal(inputOf(h).props.value, ''); assert.equal(inputOf(h).props.disabled, false);
  assert.ok(h.calls.every(call => call.method === 'get')); assert.equal(all(h.tree, node => node.key === 'persisted-own')[0].props.className.includes('ml-auto items-end'), true); h.unmount();
});
test('synchronous double submissions cannot emit a duplicate pending send', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); type(h, 'Only once');
  const submit = submitOf(h); submit({ preventDefault() {} }); submit({ preventDefault() {} }); h.render();
  assert.equal(sends(h).length, 1); h.unmount();
});
test('empty and oversized messages are rejected before emitting without changing the draft', async () => {
  const h = harness({ authenticated: true }); await connectChat(h);
  type(h, '   '); send(h); assert.match(text(h.tree), /Please enter a message/); assert.equal(sends(h).length, 0);
  const oversized = 'x'.repeat(5001); type(h, oversized); send(h); assert.match(text(h.tree), /5,000 characters/); assert.equal(sends(h).length, 0); assert.equal(inputOf(h).props.value, oversized); h.unmount();
});
test('persisted events deduplicate, sort chronologically and update preview without leaking other conversations', async () => {
  const h = harness({ authenticated: true }); await connectChat(h);
  const later = { ...message('later'), content: 'Latest preview', sentAt: '2026-10-29T00:00:00Z' }, earlier = { ...message('earlier'), content: 'Earlier event', sentAt: '2026-10-26T00:00:00Z' };
  h.socket.server('message:new', later); h.socket.server('message:new', later); h.socket.server('message:new', earlier);
  h.socket.server('message:new', { ...message('foreign-event', id2), content: 'Wrong conversation' });
  h.socket.server('message:new', { ...message('wrong-sender', id1, 'intruder'), content: 'Wrong sender' });
  h.socket.server('message:new', { content: 'Malformed event' }); h.render();
  const bubbles = all(h.tree, node => typeof node.key === 'string' && ['earlier', 'later'].includes(node.key)); assert.deepEqual(bubbles.map(node => node.key), ['earlier', 'later']);
  assert.equal(text(h.tree).includes('Wrong conversation'), false); assert.equal(text(h.tree).includes('Wrong sender'), false);
  const sidebar = all(h.tree, node => node.type === 'button' && node.key === id1)[0]; assert.match(text(sidebar), /Latest preview/); assert.equal(all(h.tree, node => node.key === 'later').length, 1); h.unmount();
});
test('locked, closed, cancelled, expired and other-provider booked conversations stay read-only despite successful room joins', async () => {
  for (const mode of ['locked', 'closed', 'cancelled', 'expired', 'other-booking']) {
    const h = harness({ authenticated: true, respond: (config, fallback) => {
      const result = fallback(config);
      if (config.url === `/conversations/${id1}`) return { conversation: { ...result.conversation, status: mode === 'locked' ? 'LOCKED' : 'OPEN', request: { ...result.conversation.request, status: mode === 'closed' ? 'BIDDING_CLOSED' : mode === 'cancelled' ? 'CANCELLED' : 'OPEN', biddingDeadline: mode === 'expired' ? '2000-01-01T00:00:00Z' : null, job: mode === 'other-booking' ? { customerId: 'customer-1', providerId: 'different-provider' } : null } } };
      return result;
    } });
    await connectChat(h);
    assert.equal(inputOf(h), undefined);
    assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Send').length, 0);
    assert.match(text(h.tree), /Actual saved message/);
    if (mode === 'cancelled') {
      assert.match(text(h.tree), /Actual saved message.*This repair request was cancelled.*This conversation is closed. Previous messages are still available/);
    } else {
      assert.match(text(h.tree), /read-only/);
      assert.doesNotMatch(text(h.tree), /This repair request was cancelled/);
    }
    assert.equal(sends(h).length, 0);
    h.unmount();
  }
});
test('cookie authentication rejection stops retries and invokes the existing session restoration', async () => {
  const h = harness({ authenticated: true }); await h.ready(); h.socket.server('connect_error', new Error('Authentication required')); h.render();
  assert.match(text(h.tree), /authentication was rejected/); assert.equal(h.socket.connected, false); assert.equal(Boolean(inputOf(h) && !inputOf(h).props.disabled), false); assert.deepEqual(h.actions, [{ type: 'restoreSession' }]);
  h.render(); await h.settle(); assert.equal(h.socket.connects, 1); assert.ok(h.socket.disconnects > 0); h.unmount();
});
test('unrelated message/error events never acknowledge an outstanding send or clear its draft', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); type(h, 'Unconfirmed draft'); send(h);
  h.socket.server('message:new', { ...message('other-content', id1, 'customer-1'), content: 'Different message' });
  h.socket.server('chat:error', { event: 'message:send', message: 'This conversation is locked' }); h.render(); await h.settle();
  assert.equal(inputOf(h).props.value, 'Unconfirmed draft'); assert.equal(inputOf(h).props.disabled, true); assert.match(text(h.tree), /unconfirmed/); assert.equal(sends(h).length, 1); h.unmount();
});
test('disconnect during a send preserves its draft and never silently resends after reconnect', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); type(h, 'Maybe saved'); send(h);
  h.socket.server('disconnect', 'transport close'); h.render(); assert.match(text(h.tree), /unconfirmed/); assert.equal(inputOf(h).props.value, 'Maybe saved');
  h.socket.server('connect'); h.render(); h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); await h.settle();
  assert.equal(sends(h).length, 1); assert.equal(inputOf(h).props.disabled, true); assert.equal(inputOf(h).props.value, 'Maybe saved'); h.unmount();
});
test('uncertain sends can be reconciled from persisted history after reconnect', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); type(h, 'Saved during disconnect'); send(h);
  h.socket.server('disconnect', 'transport close'); h.render();
  h.respond((config, fallback) => config.url.endsWith('/messages') ? { messages: [{ ...message('confirmed-in-history', id1, 'customer-1'), content: 'Saved during disconnect' }] } : fallback(config));
  h.socket.server('connect'); h.render(); h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); await h.settle();
  assert.equal(inputOf(h).props.value, ''); assert.equal(inputOf(h).props.disabled, false); assert.match(text(h.tree), /Saved during disconnect/); assert.equal(sends(h).length, 1); h.unmount();
});
test('confirmation timeout is truthful, reconciles reads and never retries a send', async () => {
  const original = globalThis.setTimeout; let expire;
  globalThis.setTimeout = (callback, delay, ...args) => { if (delay === 15000) { expire = callback; return original(() => {}, 60000); } return original(callback, delay, ...args); };
  const h = harness({ authenticated: true });
  try {
    await connectChat(h); type(h, 'Timed out draft'); send(h); const reads = h.calls.length; expire(); h.render(); await h.settle();
    assert.match(text(h.tree), /unconfirmed/); assert.equal(inputOf(h).props.value, 'Timed out draft'); assert.ok(h.calls.length > reads); assert.equal(sends(h).length, 1);
  } finally { h.unmount(); globalThis.setTimeout = original; }
});
test('switching conversations during an uncertain send preserves per-conversation draft without emitting again', async () => {
  const h = harness({ authenticated: true, conversations: [conversation(), conversation(id2, 'Second Technician')] }); await connectChat(h); type(h, 'First conversation draft'); send(h);
  h.choose(id2); await h.settle(); h.socket.server('conversation:joined', { conversationId: id2 }); h.render(); await h.settle();
  assert.equal(inputOf(h).props.value, ''); assert.equal(inputOf(h).props.disabled, true); assert.equal(sends(h).length, 1);
  h.choose(id1); await h.settle(); h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); await h.settle(); assert.equal(inputOf(h).props.value, 'First conversation draft'); assert.equal(sends(h).length, 1); h.unmount();
});
test('an empty conversation list never joins a fabricated room or permits sending', async () => {
  const h = harness({ authenticated: true, conversations: [] }); await h.ready(); h.socket.server('connect'); h.render();
  assert.equal(h.socket.emissions.length, 0); assert.equal(inputOf(h), undefined); assert.match(text(h.tree), /No conversations yet/); h.unmount();
});
test('socket client derives its origin from shared Axios configuration and keeps credentials with auto-connect disabled', async () => {
  const previous = api.defaults.baseURL;
  api.defaults.baseURL = 'https://backend.example.test/custom/api';
  const ioStub = url('export const io=(origin,options)=>({origin,options});');
  try {
    const code = (await read('../src/services/socket.js')).replace("'socket.io-client'", JSON.stringify(ioStub)).replace("'../api/axiosInstance.js'", JSON.stringify(apiUrl));
    const { default: client } = await import(url(code)); assert.equal(client.origin, 'https://backend.example.test'); assert.equal(client.options.withCredentials, true); assert.equal(client.options.autoConnect, false);
  } finally { api.defaults.baseURL = previous; }
});

test('a temporarily blocked session preserves uncertainty across restoration without retrying', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); type(h, 'Session-interrupted draft'); send(h);
  h.ui.sessionError = 'Session check unavailable'; h.render(); assert.equal(h.socket.connected, false);
  h.ui.sessionError = ''; h.render(); h.socket.server('connect'); h.render(); h.socket.server('conversation:joined', { conversationId: id1 }); h.render(); await h.settle();
  assert.equal(inputOf(h).props.value, 'Session-interrupted draft'); assert.equal(inputOf(h).props.disabled, true); assert.equal(sends(h).length, 1); assert.match(text(h.tree), /unconfirmed/); h.unmount();
});
test('a delayed history response merges with persisted events instead of overwriting them', async () => {
  const h = harness({ authenticated: true }); await connectChat(h); let finish;
  h.respond((config, fallback) => config.url.endsWith('/messages') ? new Promise(resolve => { finish = resolve; }) : fallback(config));
  // A new room confirmation triggers the existing history reconciliation path.
  h.socket.server('conversation:joined', { conversationId: id1 }); h.render();
  const live = { ...message('live-before-history'), content: 'Live event survives', sentAt: '2026-10-30T00:00:00Z' };
  h.socket.server('message:new', live); h.render(); finish({ messages: [message()] }); await h.settle();
  assert.match(text(h.tree), /Live event survives/); assert.equal(all(h.tree, node => node.key === 'live-before-history').length, 1); h.unmount();
});

const providerRow = (id, name) => ({
  ...conversation(id), provider: undefined,
  customer: { id: 'customer-1', fullName: name, phone: 'Private phone', email: 'Private email' },
  request: { id: requestId, description: 'Private address text', status: 'OPEN' },
  messages: [],
});
const providerUrl = id => `${ROUTES.providerMessages}?conversationId=${id}`;

test('provider sees retained history and a read-only composer after cancellation', async () => {
  let status = 'OPEN';
  const h = harness({
    role: 'PROVIDER', authenticated: true, conversations: [providerRow(id1, 'Customer')],
    respond: (config, fallback) => {
      if (config.url.endsWith('/messages')) return { messages: [message('customer-clarification', id1, 'customer-1')] };
      const result = fallback(config);
      if (config.url !== `/conversations/${id1}`) return result;
      return { conversation: { ...result.conversation, request: { ...result.conversation.request, status } } };
    },
  });
  try {
    await connectChat(h);
    assert.equal(inputOf(h).props.disabled, false);
    assert.doesNotMatch(text(h.tree), /This repair request was cancelled/);
    status = 'CANCELLED';
    h.focus();
    await h.ready();
    assert.match(text(h.tree), /Actual saved message/);
    assert.match(text(h.tree), /Actual saved message.*This repair request was cancelled.*This conversation is closed. Previous messages are still available/);
    assert.equal(inputOf(h), undefined);
    assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Send').length, 0);
    assert.equal(sends(h).length, 0);
  } finally {
    h.unmount();
  }
});

test('provider deep links select the exact authorized conversation on fresh entry and through history', async () => {
  const app = await read('../src/App.jsx');
  assert.match(app, /element: <ProviderOnlyRoute \/>[\s\S]*?path: ROUTES\.providerMessages, element: <MessagesPage role="PROVIDER" \/>/);
  assert.equal(providerLoginDestination({ pathname: ROUTES.providerMessages, search: `?conversationId=${id2}` }), providerUrl(id2));
  for (let reload = 0; reload < 2; reload++) {
    const h = harness({
      role: 'PROVIDER', authenticated: true, initialEntries: [providerUrl(id2)],
      conversations: [providerRow(id1, 'First Customer'), providerRow(id2, 'Second Customer')],
      respond: (config, fallback) => config.url === `/conversations/${id2}/messages`
        ? { messages: [{ ...message('specific', id2, 'customer-1'), content: 'Only second-thread message' }] }
        : fallback(config),
    });
    try {
      await h.ready();
      assert.equal(all(h.tree, node => node.type === 'button' && node.props['aria-pressed'] === true)[0].key, id2);
      assert.match(text(h.tree), /Only second-thread message/);
      assert.doesNotMatch(text(h.tree), /Private (phone|email|address)/);
      assert.ok(!h.calls.some(call => call.url === `/conversations/${id1}` || call.url.startsWith('/repair-requests/')));
      assert.equal(all(h.tree, node => node.type === 'a')[0].props.to, `/provider/job/${requestId}`);

      h.choose(id1);
      await h.ready();
      assert.equal(h.navigation.state.location.search, `?conversationId=${id1}`);
      await h.navigation.navigate(-1);
      h.render();
      await h.ready();
      assert.match(text(h.tree), /Only second-thread message/);
    } finally {
      h.unmount();
    }
  }
});

test('provider deep links outside the inbox replace the URL and keep the authorized inbox', async () => {
  for (const id of [id2, 'invalid-id', '']) {
    const h = harness({
      role: 'PROVIDER', authenticated: true, initialEntries: [providerUrl(id)],
      conversations: [providerRow(id1, 'Own Customer')],
    });
    try {
      assert.equal(inputOf(h), undefined);
      assert.equal(h.navigation.state.location.search, `?conversationId=${id}`);
      await h.ready();
      await h.settle();
      assert.equal(h.navigation.state.location.pathname, ROUTES.providerMessages);
      assert.equal(h.navigation.state.location.search, '');
      assert.equal(h.navigation.state.historyAction, 'REPLACE');
      assert.match(text(h.tree), /Own Customer/);
      assert.equal(all(h.tree, node => node.props?.role === 'alert').length, 0);
      assert.equal(h.calls.filter(call => call.url === '/conversations').length, 1);
      assert.ok(h.calls.every(call => call.url === '/conversations' || call.url.startsWith(`/conversations/${id1}`)));
    } finally {
      h.unmount();
    }
  }
});

test('definitive provider detail denials clear previews and leave an empty inbox without a composer', async () => {
  for (const status of [400, 403, 404]) {
    const denied = { ...providerRow(id2, 'Stale Customer'), messages: [message('stale', id2)] };
    const h = harness({
      role: 'PROVIDER', authenticated: true, initialEntries: [providerUrl(id2)],
      conversations: [denied],
      respond: (config, fallback) => config.url === `/conversations/${id2}` ? Promise.reject(failure(status)) : fallback(config),
    });
    try {
      await h.ready();
      h.socket.server('connect');
      h.render();
      assert.equal(h.navigation.state.location.search, '');
      assert.match(text(h.tree), /No conversations yet.*Open an available job.*Browse available jobs/);
      assert.doesNotMatch(text(h.tree), /Stale Customer|Actual saved message|This repair request was cancelled/);
      assert.equal(inputOf(h), undefined);
      assert.equal(all(h.tree, node => node.props?.role === 'alert').length, 0);
      assert.ok(!h.socket.emissions.some(({ event }) => event === 'conversation:join'));
      assert.equal(h.calls.filter(call => call.url === '/conversations').length, 1);
      assert.ok(!h.calls.some(call => call.url.endsWith('/messages')));
    } finally {
      h.unmount();
    }
  }
});

test('provider inbox and history failures retain the deep link and offer a scoped retry', async () => {
  for (const [endpoint, label, transient] of [
    ['/conversations', 'Retry inbox', new Error('Offline')],
    [`/conversations/${id2}/messages`, 'Retry messages', failure(503)],
  ]) {
    const h = harness({
      role: 'PROVIDER', authenticated: true, initialEntries: [providerUrl(id2)],
      conversations: [providerRow(id2, 'Own Customer')],
      respond: (config, fallback) => config.url === endpoint ? Promise.reject(transient) : fallback(config),
    });
    try {
      await h.ready();
      assert.equal(h.navigation.state.location.search, `?conversationId=${id2}`);
      assert.equal(inputOf(h), undefined);
      assert.equal(all(h.tree, node => node.props?.role === 'alert').length, 1);
      const [retry] = all(h.tree, node => node.type === 'button' && text(node) === label);
      h.respond(undefined);
      retry.props.onClick();
      h.render();
      await h.ready();
      assert.equal(h.navigation.state.location.search, `?conversationId=${id2}`);
      assert.match(text(h.tree), /Actual saved message/);
      assert.equal(h.calls.filter(call => call.url === '/conversations').length, endpoint === '/conversations' ? 2 : 1);
    } finally {
      h.unmount();
    }
  }
});

test('provider conversation authentication failures restore the session without discarding the deep link', async () => {
  for (const endpoint of ['/conversations', `/conversations/${id2}`]) {
    const h = harness({
      role: 'PROVIDER', authenticated: true, initialEntries: [providerUrl(id2)],
      conversations: [providerRow(id2, 'Own Customer')],
      respond: (config, fallback) => config.url === endpoint ? Promise.reject(failure(401)) : fallback(config),
    });
    try {
      await h.ready();
      assert.equal(h.navigation.state.location.search, `?conversationId=${id2}`);
      assert.deepEqual(h.actions, [{ type: 'restoreSession' }]);
      assert.equal(inputOf(h), undefined);
      assert.equal(all(h.tree, node => node.props?.role === 'alert').length, 1);
      assert.match(text(h.tree), /sign in again/);
    } finally {
      h.unmount();
    }
  }
});

test('provider sends one clarification and a customer reply re-enables the shared composer', async () => {
  const h = harness({
    role: 'PROVIDER', authenticated: true, conversations: [providerRow(id1, 'Customer')],
    respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: [] } : fallback(config),
  });
  try {
    await connectChat(h);
    assert.match(text(h.tree), /one clarification before the customer replies/);
    type(h, 'Is the pipe leaking at a joint?');
    send(h);
    assert.equal(sends(h).length, 1);
    h.socket.server('message:new', { ...message('clarification'), content: 'Is the pipe leaking at a joint?' });
    h.render();
    assert.match(text(h.tree), /Waiting for the customer to reply/);
    assert.equal(inputOf(h).props.disabled, true);

    h.socket.server('message:new', { ...message('reply', id1, 'customer-1'), content: 'Yes, at the joint.' });
    h.render();
    assert.match(text(h.tree), /Yes, at the joint/);
    assert.equal(inputOf(h).props.disabled, false);
    type(h, 'Could you measure it?');
    send(h);
    assert.equal(sends(h).length, 2);
  } finally {
    h.unmount();
  }
});

test('correlated backend policy failures display safely, preserve the draft, and leave no message bubble', async () => {
  const h = harness({
    role: 'PROVIDER', authenticated: true, conversations: [providerRow(id1, 'Customer')],
    respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: [] } : fallback(config),
  });
  try {
    await connectChat(h);
    for (const [draft, backendMessage, expected] of [
      ['Can you provide a photo?', 'Wait for the customer to reply before sending another message.', /already sent a clarification/],
      ['Call 0300 1234567.', 'Contact details and off-platform arrangements cannot be shared before booking. Keep the conversation on Fixly.', /cannot be shared before booking/],
    ]) {
      type(h, draft);
      send(h);
      const { submissionId } = sends(h).at(-1).payload;
      h.socket.server('chat:error', { event: 'message:send', message: 'Stale error', submissionId: submissionId + 100 });
      h.render();
      assert.equal(inputOf(h).props.disabled, true);
      assert.doesNotMatch(text(h.tree), /Stale error/);
      h.socket.server('chat:error', { event: 'message:send', message: backendMessage, submissionId });
      h.render();
      await h.settle();
      assert.match(text(h.tree), expected);
      assert.ok(!text(h.tree).includes(draft));
      assert.equal(inputOf(h).props.value, draft);
      assert.equal(inputOf(h).props.disabled, false);
    }
    assert.equal(sends(h).length, 2);
  } finally {
    h.unmount();
  }
});

test('the customer inbox sees a new provider-initiated conversation on focus and can reply', async () => {
  const h = harness({ authenticated: true, conversations: [] });
  try {
    await h.ready();
    assert.match(text(h.tree), /No conversations yet/);
    h.respond((config, fallback) => config.url === '/conversations'
      ? { conversations: [{ ...conversation(), messages: [] }] }
      : fallback(config));
    h.focus();
    await connectChat(h);
    assert.match(text(h.tree), /Fixture Technician/);
    assert.match(text(h.tree), /Carpenter/);
    assert.deepEqual(all(h.tree, node => node.type === 'a')[0].props.state, { requestId });
    type(h, 'The pipe is copper.');
    send(h);
    assert.equal(sends(h)[0].payload.conversationId, id1);
    assert.equal(sends(h)[0].payload.content, 'The pipe is copper.');
  } finally {
    h.unmount();
  }
});

test('customer search distinguishes similar requests without changing the active conversation', async () => {
  const second = conversation(id2);
  second.request.description = 'Kitchen shelf repair';
  second.provider.user.profilePhotoUrl = null;
  const h = harness({ conversations: [conversation(), second] });
  try {
    await h.ready();
    const search = all(h.tree, node => node.props?.type === 'search')[0];
    search.props.onChange({ target: { value: ' SHELF ' } });
    h.render();
    const matches = all(h.tree, node => node.props?.['aria-pressed'] !== undefined);
    assert.deepEqual(matches.map(node => node.key), [id2]);
    assert.equal(matches[0].props['aria-pressed'], false);
    assert.equal(all(matches[0], node => node.type === 'img').length, 0);
    h.choose(id2);
    await h.settle();
    const complaint = all(h.tree, node => node.type === 'a' && text(node) === 'Submit a private complaint')[0];
    assert.equal(complaint.props.to, '/complaints/new?type=CONVERSATION&id=' + id2);
    search.props.onChange({ target: { value: 'not present' } });
    h.render();
    assert.match(text(h.tree), /No matching conversations/);
  } finally {
    h.unmount();
  }
});

test('customer log groups days and keeps original message content and precise times', async () => {
  const saved = [message('a'), message('b'), { ...message('c'), sentAt: '2026-10-30T04:20:32.112Z', content: 'Line one\nhttps://example.test/' + 'z'.repeat(250) }];
  const h = harness({ respond: (config, fallback) => config.url.endsWith('/messages') ? { messages: saved } : fallback(config) });
  try {
    await h.ready();
    const log = all(h.tree, node => node.props?.role === 'log')[0];
    assert.equal(all(log, node => node.key?.startsWith('date-')).length, 2);
    assert.deepEqual(all(log, node => node.type === 'time').map(node => node.props.dateTime), saved.map(row => row.sentAt));
    assert.ok(rawText(log).includes(saved[2].content));
  } finally {
    h.unmount();
  }
});

test('provider empty inbox offers job browsing without rendering a list or composer', async t => {
  const h = harness({ role: 'PROVIDER', authenticated: true, conversations: [] });
  t.after(h.unmount);
  await h.ready();
  assert.match(text(h.tree), /Messages No conversations yet Open an available job to discuss repair requirements with a customer./);
  assert.equal(all(h.tree, node => node.type === 'a' && text(node) === 'Browse available jobs')[0].props.to, ROUTES.providerRequests);
  assert.equal(all(h.tree, node => node.type === 'input' || node.props?.role === 'log').length, 0);
});

test('provider uses authorized customer photo and category, keeps request text out of search and links only a matched booking', async t => {
  const row = providerRow(id1, 'Sana Khan');
  row.request.category = { name: 'Plumbing' };
  row.customer.profilePhotoUrl = 'https://example.com/customer.jpg';
  const h = harness({ role: 'PROVIDER', authenticated: true, conversations: [row],
    respond(config, fallback) {
      if (config.url !== '/conversations/' + id1) return fallback(config);
      return { conversation: { ...row, bookingId: id2, request: { status: 'CONFIRMED',
        job: { customerId: row.customerId, providerId: row.providerId } } } };
    } });
  t.after(h.unmount);
  await connectChat(h);
  assert.match(text(h.tree), /Sana Khan.*Plumbing/);
  assert.doesNotMatch(text(h.tree), /Private|one clarification|Waiting for the customer/);
  assert.equal(inputOf(h).props.disabled, false);
  assert.equal(all(h.tree, node => node.type === 'img' && node.props.src === row.customer.profilePhotoUrl).length, 2);
  assert.equal(all(h.tree, node => node.type === 'a' && text(node) === 'View booking')[0].props.to, '/provider/bookings/' + id2);
  const search = all(h.tree, node => node.props?.type === 'search')[0];
  search.props.onChange({ target: { value: 'Private address' } });
  h.render();
  assert.match(text(h.tree), /No matching conversations/);
});

test('provider unread requests stay separate from customer reads', async () => {
  const { getUnreadMessages, acknowledgeMessages } = await import(messagingUrl);
  const calls = [];
  api.defaults.adapter = async config => { calls.push(config); return { data: {}, status: 200, config }; };
  for (const provider of [false, true]) {
    await getUnreadMessages(undefined, provider);
    await acknowledgeMessages(id1, ['incoming'], undefined, provider);
  }
  assert.deepEqual(calls.map(call => call.url), ['/conversations/unread', '/conversations/' + id1 + '/messages/read',
    '/conversations/provider/unread', '/conversations/provider/' + id1 + '/messages/read']);
  assert.deepEqual(JSON.parse(calls[3].data), { messageIds: ['incoming'] });
});
