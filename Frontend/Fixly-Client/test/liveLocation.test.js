import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as flush, setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

const url = contents => `data:text/javascript,${encodeURIComponent(contents)}`;
const stubs = {
  react: url(`
    export const useEffectEvent = callback => callback;
    export const useEffect = (...args) => globalThis.liveTest.effect(...args);
    export const useState = (...args) => globalThis.liveTest.state(...args);
    export const useRef = (...args) => globalThis.liveTest.ref(...args);
  `),
  'socket.io-client': url('export const io = (...args) => globalThis.liveTest.connectSocket(...args);'),
  '../api/axiosInstance.js': url("export default {defaults: {get baseURL() { return globalThis.liveTest.apiBase; }}};"),
  '../api/liveLocationApi.js': url(`
    export const locationSnapshot = (...args) => globalThis.liveTest.snapshot(...args);
    export const changeSharing = (...args) => globalThis.liveTest.consent(...args);
    export const publishPosition = (...args) => globalThis.liveTest.publish(...args);
    export const revokeOnPageExit = (...args) => globalThis.liveTest.revoke(...args);
    export const roadRoute = (...args) => globalThis.liveTest.route(...args);
  `),
  '../utils/serviceLocation.js': import.meta.resolve('../src/utils/serviceLocation.js'),
  '../utils/locationConsentRecovery.js': import.meta.resolve('../src/utils/locationConsentRecovery.js'),
};
let source = await readFile(new URL('../src/hooks/useLiveBookingLocation.js', import.meta.url), 'utf8');
for (const [specifier, target] of Object.entries(stubs)) source = source.replace(`'${specifier}'`, JSON.stringify(target));
const { useLiveBookingLocation: runLiveBookingLocation, gpsSample } = await import(url(source));

const userId = '8a646535-b673-4e57-ab11-6a865cae5d1c';
const bookingId = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
const fixture = (timestamp = Date.now(), accuracy = 7) => ({
  coords: { latitude: 33.7, longitude: 73.05, accuracy, heading: 30, speed: 4 }, timestamp,
});

function harness(t, role, geolocationAvailable = true, {
  apiBase = 'http://localhost:5000/api', origin = 'http://localhost:5173', wakeLock, warranty = false,
} = {}) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const transport = warranty ? {
    kind: 'warranty', channel: 'warranty-location',
    locationSnapshot: (...args) => globalThis.liveTest.snapshot(...args),
    changeSharing: (...args) => globalThis.liveTest.consent(...args),
    publishPosition: (...args) => globalThis.liveTest.publish(...args),
    revokeOnPageExit: (...args) => globalThis.liveTest.revoke(...args),
    roadRoute: (...args) => globalThis.liveTest.route(...args),
  } : undefined;
  const channel = warranty ? 'warranty-location' : 'location';
  const calls = [];
  const watches = [];
  const routeCalls = [];
  const handlers = {};
  const connections = [];
  const windowEvents = {};
  const documentEvents = {};
  const document = { visibilityState: 'visible',
    addEventListener(name, fn) { documentEvents[name] = fn; },
    removeEventListener(name) { delete documentEvents[name]; },
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  const memo = [];
  const peerRole = role === 'provider' ? 'CUSTOMER' : 'PROVIDER';
  let slots = 0;
  let participantId = userId;
  const storage = new Map();
  const location = { origin, pathname: '/bookings/tracking' };
  let approve, failure, ownPosition, sharing, peerPosition, output;
  let active = false;
  let eligible = true;
  let sharingRevision = null;
  let serverLease = null;
  let sharingUntil;
  let subscriptions = 0;
  let peerSharing = false;
  let snapshotPending;
  let submission;
  function render() {
    slots = 0;
    output = runLiveBookingLocation(role, bookingId, false, participantId, transport);
  }
  const device = {
    watchPosition(onPosition, onError, options) {
      watches.push({ onPosition, onError, options });
      active = true;
      approve = onPosition;
      failure = onError;
      return 123;
    },
    clearWatch(id) {
      assert.equal(id, 123);
      active = false;
    },
  };
  const browser = { onLine: true, wakeLock, ...(geolocationAvailable && { geolocation: device }) };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location,
    sessionStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    addEventListener: (name, fn) => { windowEvents[name] = fn; },
    removeEventListener: name => { delete windowEvents[name]; },
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: browser });
  globalThis.liveTest = {
    apiBase,
    connectSocket(url, options) {
      connections.push({ url, options });
      return this.socket;
    },
    effect(fn, deps) {
      const index = slots++;
      const previous = memo[index];
      if (previous?.deps.every((value, i) => value === deps[i])) return;
      previous?.cleanup?.();
      memo[index] = { deps, cleanup: fn() };
    },
    ref(initial) { return memo[slots++] ||= { current: initial }; },
    state(initial) {
      const index = slots++;
      if (!(index in memo)) memo[index] = typeof initial === 'function' ? initial() : initial;
      return [memo[index], next => { memo[index] = next; }];
    },
    socket: {
      on(name, callback) { handlers[name] = callback; return this; },
      connect() { this.active = true; this.connected = true; handlers.connect(); },
      timeout() { return this; },
      emit(event, value, fn) {
        assert.equal(event, `${channel}:subscribe`);
        assert.equal(value, bookingId);
        subscriptions++;
        fn(null, { ok: true });
      },
      disconnect() { this.active = false; this.connected = false; handlers.disconnect?.(); },
      removeAllListeners() { for (const name of Object.keys(handlers)) delete handlers[name]; },
    },
    async snapshot() {
      if (snapshotPending) await snapshotPending;
      if (!eligible) return { eligible: false, participants: [] };
      return { eligible, serverTime: Date.now(), destination: { latitude: 33.72, longitude: 73.08 },
        participants: [
          { role: role.toUpperCase(), userId, sharing, sharingRevision, sharingUntil, position: ownPosition },
          { role: peerRole, sharing: peerSharing, sharingUntil: Date.now() + 90000, position: peerPosition },
        ] };
    },
    async consent(roleName, id, body) {
      calls.push({ endpoint: 'sharing', roleName, id, body });
      sharing = body.enabled;
      serverLease = body.enabled ? body.lease : null;
      sharingRevision = Math.max(Date.now(), (sharingRevision ?? 0) + 1);
      sharingUntil = sharing ? Date.now() + 90_000 : null;
      if (!sharing) ownPosition = null;
      return { revision: sharingRevision };
    },
    async publish(roleName, id, body, signal) {
      calls.push({ endpoint: 'position', roleName, id, body, signal });
      if (submission instanceof Error) throw submission;
      if (submission) return submission;
      sharingUntil = Date.now() + 90_000;
      ownPosition = { ...body, freshUntil: body.capturedAt + 30000, visibleUntil: body.capturedAt + 60000 };
      return { accepted: true, changed: true };
    },
    revoke(roleName, id, lease) {
      calls.push({ endpoint: 'exit', roleName, id, lease });
      if (lease !== serverLease) return;
      sharing = false;
      serverLease = null;
      sharingRevision++;
      sharingUntil = null;
      ownPosition = null;
    },
    async route(roleName, id) {
      routeCalls.push({ roleName, id });
      return { calculatedAt: Date.now(), distanceMetres: 2500, durationSeconds: 480 };
    },
  };
  render();
  t.after(() => {
    memo.forEach(value => value?.cleanup?.());
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
    Object.defineProperty(globalThis, 'navigator', originalNavigator);
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    delete globalThis.liveTest;
  });
  return {
    calls, watches, routeCalls, connections, browser, windowEvents, handlers, storage, location,
    remount(nextUserId = userId) {
      memo.forEach(value => value?.cleanup?.());
      memo.length = 0;
      participantId = nextUserId;
      render();
    },
    respond(result) { submission = result; },
    get state() { return output; },
    get watching() { return active; },
    get serverSharing() { return sharing && sharingUntil > Date.now(); },
    get subscriptions() { return subscriptions; },
    visibility(state) { document.visibilityState = state; documentEvents.visibilitychange(); },

    revokeConsent() {
      sharing = false;
      sharingRevision++;
      ownPosition = null;
      handlers[`${channel}:changed`]({ bookingId });
    },
    replaceConsent() {
      sharingRevision++;
      serverLease = crypto.randomUUID();
    },
    invalidate() { eligible = false; handlers[`${channel}:changed`]({ bookingId }); },
    holdSnapshot(promise) { snapshotPending = promise; },
    disconnect() { globalThis.liveTest.socket.disconnect(); },
    stalledReconnect() {
      globalThis.liveTest.socket.connected = false;
      assert.equal(globalThis.liveTest.socket.active, true);
      handlers.disconnect();
    },
    focus() { windowEvents.focus?.(); },
    lifecycle(event) { documentEvents[event]?.(); },
    position: value => approve(value),
    error: code => failure({ code }),
    peer(value, stillSharing = Boolean(value)) {
      peerPosition = value;
      peerSharing = stillSharing;
      handlers[`${channel}:changed`]({ bookingId });
    },
    async settle() { await flush(); render(); },
  };
}

test('location samples preserve the real device fix and reject unusable coordinates', () => {
  const position = fixture();
  assert.deepEqual(gpsSample(position), { latitude: 33.7, longitude: 73.05, accuracy: 7,
    capturedAt: position.timestamp, heading: 30, speed: 4 });
  assert.equal(gpsSample({ ...position, coords: { ...position.coords, longitude: 200 } }), null);
  assert.equal(gpsSample(fixture(Date.now(), -10)), null);
});

for (const role of ['provider', 'customer']) {
  test(`${role} starts with explicit permission, publishes genuine fixes and stops`, async t => {
    const h = harness(t, role);
    await h.settle();
    assert.equal(h.state.connection, 'connected');
    assert.equal(h.watching, false);
    assert.deepEqual(h.calls, []);
    await h.state.start();
    assert.equal(h.watching, true);
    const position = fixture(Date.now(), 125);
    await h.position(position);
    await h.settle();
    assert.equal(h.calls[1].roleName, role);
    assert.equal(h.calls[1].id, bookingId);
    assert.equal(h.calls[1].body.latitude, position.coords.latitude);
    assert.match(h.state.feedback, /Sharing an approximate location/);
    await h.position(fixture(position.timestamp + 1000));
    assert.equal(h.calls.length, 2);
    await h.state.stop();
    await h.settle();
    assert.equal(h.watching, false);
    assert.equal(h.calls.at(-1).body.enabled, false);
    assert.equal(h.state.live.find(person => person.role === role.toUpperCase()).position, null);
  });
}

test('permission denial and GPS outage are distinct and denial revokes the lease', async t => {
  const h = harness(t, 'customer');
  await h.settle();
  await h.state.start();
  h.error(2);
  await h.settle();
  assert.match(h.state.feedback, /temporarily unavailable.*higher-accuracy/);
  assert.deepEqual(h.watches.map(watch => watch.options.enableHighAccuracy), [false, true]);
  h.error(3);
  await h.settle();
  assert.match(h.state.feedback, /timed out.*standard location/);
  assert.equal(h.watching, true);
  h.error(1);
  await h.settle();
  assert.match(h.state.feedback, /permission was denied/);
  assert.equal(h.watching, false);
  assert.equal(h.calls.at(-1).body.enabled, false);
});

test('unavailable geolocation does not request consent or start a watcher', async t => {
  const h = harness(t, 'customer', false);
  await h.settle();
  await h.state.start();
  await h.settle();
  assert.match(h.state.feedback, /Device location is unavailable/);
  assert.deepEqual(h.calls, []);
});

test('disconnect and reconnect retain freshness, refresh via invalidation and expire old fixes', async t => {
  const h = harness(t, 'customer');
  await h.settle();
  h.browser.onLine = false;
  h.windowEvents.offline();
  const now = Date.now();
  h.peer({ ...gpsSample(fixture(now - 40000)), freshUntil: now - 10000, visibleUntil: now + 20000 });
  await h.settle();
  assert.equal(h.state.connection, 'disconnected');
  const provider = () => h.state.live.find(person => person.role === 'PROVIDER');
  assert.equal(provider().stale, true);
  assert.equal(provider().position.latitude, 33.7);
  h.browser.onLine = true;
  h.windowEvents.online();
  h.peer({ ...gpsSample(fixture(now - 70000)), freshUntil: now - 40000, visibleUntil: now - 10000 });
  await delay(450);
  await h.settle();
  assert.equal(h.state.connection, 'connected');
  assert.equal(provider().position, null);
});


test('desktop can share a coarse fix, then improve accuracy without moving or regranting consent', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  assert.deepEqual(h.watches[0].options, { enableHighAccuracy: false, maximumAge: 0, timeout: 12000 });
  const startedAt = Date.now();
  await h.position(fixture(startedAt, 6800));
  await h.settle();
  assert.equal(h.calls.at(-1).body.accuracy, 6800);
  assert.equal(h.calls.at(-1).body.capturedAt, startedAt);
  assert.match(h.state.feedback, /approximate location.*6800 m/);
  assert.equal(h.state.route, null);
  assert.equal(h.routeCalls.length, 0);
  t.mock.timers.tick(5000);
  assert.deepEqual(h.watches[1].options, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  await h.position(fixture(Date.now(), 20));
  await h.settle();
  assert.equal(h.calls.at(-1).body.accuracy, 20);
  assert.deepEqual(h.routeCalls, [{ roleName: 'provider', id: bookingId }]);
  assert.equal(h.calls.filter(call => call.endpoint === 'sharing').length, 1);
});

test('poor and stale readings are explained and retry replaces the watcher under the same lease', async t => {
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  await h.position(fixture(Date.now(), 12_000));
  await h.settle();
  assert.match(h.state.feedback, /too imprecise to share/);
  assert.equal(h.calls.length, 1);
  await h.position(fixture(Date.now() - 35_000));
  await h.settle();
  assert.match(h.state.feedback, /old or future-dated.*device clock/);
  const discarded = h.watches.at(-1);
  h.state.retry();
  await discarded.onPosition(fixture());
  assert.equal(h.calls.length, 1);
  await h.position(fixture());
  await h.settle();
  assert.equal(h.calls[1].body.lease, h.calls[0].body.lease);
  assert.match(h.state.feedback, /Sharing your location/);
});

test('an ignored or rejected upload does not count as shared and a fresh retry can succeed', async t => {
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  h.respond({ accepted: false, changed: false });
  await h.position(fixture());
  await h.settle();
  assert.match(h.state.feedback, /did not accept this reading/);
  h.respond(Object.assign(new Error('bad input'), { response: { status: 400 } }));
  await h.position(fixture());
  await h.settle();
  assert.match(h.state.feedback, /rejected the location reading/);
  h.respond(null);
  h.state.retry();
  await h.position(fixture());
  await h.settle();
  assert.match(h.state.feedback, /Sharing your location/);
  assert.equal(h.calls.filter(call => call.endpoint === 'position').length, 3);
});


test('live location uses the mobile HTTPS origin and existing booking namespace', async t => {
  const origin = 'https://192.168.100.251:5173';
  const h = harness(t, 'provider', true, { apiBase: '/api', origin });
  await h.settle();
  assert.deepEqual(h.connections, [{ url: `${origin}/booking-location`,
    options: { withCredentials: true, autoConnect: false, forceNew: true } }]);
  assert.equal(h.state.connection, 'connected');
});


function wakeLockFixture() {
  const locks = [];
  return { locks, api: { async request(type) {
    assert.equal(type, 'screen');
    const lock = { released: false, async release() { this.released = true; } };
    locks.push(lock);
    return lock;
  } } };
}

test('foreground provider sharing releases and reacquires wake lock after validating the existing lease', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const { locks, api } = wakeLockFixture();
  const h = harness(t, 'provider', true, { wakeLock: api });
  await h.settle();
  assert.equal(locks.length, 0);
  await h.state.start();
  await h.position(fixture());
  await h.settle();
  assert.equal(locks.length, 1);
  assert.equal(locks[0].released, false);
  h.visibility('hidden');
  assert.equal(locks[0].released, true);
  t.mock.timers.setTime(Date.now() + 10_000);
  h.disconnect();
  let allowSnapshot;
  h.holdSnapshot(new Promise(resolve => { allowSnapshot = resolve; }));
  h.visibility('visible');
  assert.equal(h.watching, false);
  assert.equal(locks.length, 1);
  assert.equal(h.subscriptions, 2);
  allowSnapshot();
  await h.settle();
  assert.equal(h.watching, true);
  assert.equal(locks.length, 2);
  await h.position(fixture());
  assert.equal(h.calls.filter(call => call.endpoint === 'position').length, 2);
  assert.equal(h.calls.filter(call => call.endpoint === 'sharing').length, 1);
  await h.state.stop();
  assert.equal(locks[1].released, true);
});

test('an expired lease cannot restart acquisition or acquire a wake lock on foregrounding', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const { locks, api } = wakeLockFixture();
  const h = harness(t, 'provider', true, { wakeLock: api });
  await h.settle();
  await h.state.start();
  h.visibility('hidden');
  t.mock.timers.setTime(Date.now() + 90_001);
  h.visibility('visible');
  await h.settle();
  assert.equal(locks.length, 1);
  assert.equal(locks[0].released, true);
  assert.equal(h.watching, false);
  assert.equal(h.state.active, false);
  assert.match(h.state.feedback, /Select Share My Location to start again/);
  assert.equal(h.calls.filter(call => call.endpoint === 'sharing').length, 1);
});

test('ineligibility releases an active wake lock', async t => {
  const { locks, api } = wakeLockFixture();
  const h = harness(t, 'provider', true, { wakeLock: api });
  await h.settle();
  await h.state.start();
  h.invalidate();
  await h.settle();
  assert.equal(h.state.active, false);
  assert.equal(locks[0].released, true);
});

test('page suspension releases a wake lock that resolves afterward', async t => {
  let resolveLock;
  const request = new Promise(resolve => { resolveLock = resolve; });
  const h = harness(t, 'provider', true, { wakeLock: { request: () => request } });
  await h.settle();
  await h.state.start();
  h.windowEvents.pagehide();
  const lock = { released: false, async release() { this.released = true; } };
  resolveLock(lock);
  await h.settle();
  assert.equal(lock.released, true);
  assert.equal(h.watching, false);
  assert(!h.calls.some(call => call.endpoint === 'exit'));
});

test('customer sharing never requests wake lock', async t => {
  let requests = 0;
  const h = harness(t, 'customer', true, { wakeLock: { request: () => { requests++; } } });
  await h.settle();
  await h.state.start();
  assert.equal(h.watching, true);
  assert.equal(requests, 0);
});

test('a refused provider wake lock does not stop sharing', async t => {
  const h = harness(t, 'provider', true, { wakeLock: { request: async () => { throw new Error('Denied'); } } });
  await h.settle();
  await h.state.start();
  await h.position(fixture());
  await h.settle();
  assert.equal(h.watching, true);
  assert.match(h.state.feedback, /Sharing your location/);
});


test('server revocation releases wake lock and a later foreground event cannot restore consent', async t => {
  const { locks, api } = wakeLockFixture();
  const h = harness(t, 'provider', true, { wakeLock: api });
  await h.settle();
  await h.state.start();
  h.revokeConsent();
  await h.settle();
  assert.equal(locks[0].released, true);
  assert.equal(h.state.active, false);
  h.visibility('hidden');
  h.visibility('visible');
  await h.settle();
  assert.equal(locks.length, 1);
  assert.equal(h.watches.length, 1);
});

test('a customer still connected sees the last known fix go stale and disappear', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  const h = harness(t, 'customer');
  await h.settle();
  const now = Date.now();
  h.peer({ ...gpsSample(fixture(now)), freshUntil: now + 30_000, visibleUntil: now + 60_000 });
  await h.settle();
  await h.settle();
  const provider = () => h.state.live.find(person => person.role === 'PROVIDER');
  assert.equal(provider().stale, false);
  assert.ok(h.state.route);
  t.mock.timers.tick(32_000);
  await h.settle();
  assert.equal(h.state.connection, 'connected');
  assert.equal(provider().stale, true);
  assert.equal(provider().position.capturedAt, now);
  assert.equal(h.state.route, null);
  t.mock.timers.tick(30_000);
  await h.settle();
  assert.equal(provider().sharing, true);
  assert.equal(provider().position, null);
});


test('a focus-only unlock restarts a suspended watch and repairs a stalled socket without duplicate subscriptions', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const { locks, api } = wakeLockFixture();
  const h = harness(t, 'provider', true, { wakeLock: api });
  await h.settle();
  await h.state.start();
  await h.position(fixture());
  locks[0].released = true;
  const previousWatch = h.watches[0];
  t.mock.timers.setTime(Date.now() + 15_000);
  h.stalledReconnect();
  h.focus();
  h.focus();
  await h.settle();
  assert.equal(h.subscriptions, 2);
  assert.equal(h.state.connection, 'connected');
  assert.equal(locks.length, 2);
  assert.equal(h.watches.length, 2);
  await previousWatch.onPosition(fixture());
  assert.equal(h.calls.filter(call => call.endpoint === 'position').length, 1);
  await h.position(fixture());
  assert.equal(h.calls.filter(call => call.endpoint === 'position').length, 2);
});

test('a short screen lock cancels a suspended upload and resumes the same still-valid lease', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  let finishOld;
  h.respond(new Promise(resolve => { finishOld = resolve; }));
  const oldUpload = h.position(fixture());
  const posted = h.calls.at(-1);
  h.visibility('hidden');
  t.mock.timers.setTime(Date.now() + 20_000);
  h.visibility('visible');
  await h.settle();
  try {
    assert.equal(posted.signal.aborted, true);
    assert.equal(h.watches.length, 2);
    h.respond(null);
    await h.position(fixture());
    assert.equal(h.calls.at(-1).body.lease, posted.body.lease);
    assert.equal(h.calls.filter(call => call.endpoint === 'position').length, 2);
  } finally {
    finishOld({ accepted: false });
    await oldUpload;
  }
});


test('freeze, resume and focus coalesce with one pending wake lock request', async t => {
  const { locks, api } = wakeLockFixture();
  let finishRequest;
  let requests = 0;
  const pending = new Promise(resolve => { finishRequest = resolve; });
  const h = harness(t, 'provider', true, { wakeLock: { async request(type) {
    requests++;
    await pending;
    return api.request(type);
  } } });
  await h.settle();
  await h.state.start();
  h.lifecycle('freeze');
  h.lifecycle('resume');
  h.focus();
  await h.settle();
  assert.equal(requests, 1);
  assert.equal(h.watches.length, 2);
  assert.equal(h.subscriptions, 1);
  finishRequest();
  await h.settle();
  assert.equal(locks.length, 1);
  assert.equal(locks[0].released, false);
  await h.state.stop();
  assert.equal(locks[0].released, true);
});

test('a rate-limited first fix after unlocking retries once with a fresh watch', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  await h.position(fixture());
  h.visibility('hidden');
  t.mock.timers.tick(15_000);
  h.visibility('visible');
  await h.settle();
  h.respond(Object.assign(new Error('throttled'), { response: { status: 429 } }));
  await h.position(fixture());
  await h.settle();
  assert.match(h.state.feedback, /Retrying automatically/);
  assert.equal(h.watches.length, 2);
  t.mock.timers.tick(5000);
  assert.equal(h.watches.length, 3);
  h.respond(null);
  await h.position(fixture());
  await h.settle();
  assert.match(h.state.feedback, /Sharing your location/);
});


test('a five-second hidden and frozen transition keeps the server grant and uses the same lease after unlock', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  const firstFix = fixture();
  await h.position(firstFix);
  await h.settle();
  const originalLease = h.calls.find(call => call.endpoint === 'sharing').body.lease;
  h.visibility('hidden');
  h.lifecycle('freeze');
  h.stalledReconnect();
  t.mock.timers.tick(5000);
  h.lifecycle('resume');
  h.visibility('visible');
  h.focus();
  await h.settle();
  assert.equal(h.serverSharing, true);
  assert.equal(h.state.active, true);
  assert.equal(h.watching, true);
  assert(!h.calls.some(call => call.endpoint === 'exit'));
  await h.position(fixture());
  assert.deepEqual(h.calls.filter(call => call.endpoint === 'sharing').map(call => call.body.enabled), [true]);
  assert.equal(h.calls.filter(call => call.endpoint === 'position').at(-1).body.lease, originalLease);
  assert.equal(h.calls.filter(call => call.endpoint === 'position').length, 2);
});

test('cached page restoration also preserves the active lease', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  await h.position(fixture());
  h.windowEvents.pagehide({ persisted: true });
  assert.equal(h.serverSharing, true);
  assert.equal(h.watching, false);
  t.mock.timers.setTime(Date.now() + 5000);
  h.windowEvents.pageshow({ persisted: true });
  await h.settle();
  assert.equal(h.state.active, true);
  assert.equal(h.watching, true);
  assert(!h.calls.some(call => call.endpoint === 'exit'));
});

test('Android recovery followed by pagehide persisted=false and remount retains exactly the same lease', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { locks, api } = wakeLockFixture();
  const h = harness(t, 'provider', true, { wakeLock: api });
  await h.settle();
  await h.state.start();
  await h.position(fixture());
  const existingLease = h.calls.at(-1).body.lease;
  h.visibility('hidden');
  t.mock.timers.tick(5000);
  h.visibility('visible');
  await h.settle();
  assert.equal(h.watches.length, 2, 'the first recovery completed before pagehide');
  h.disconnect();
  h.windowEvents.online();
  await h.settle();
  assert.equal(h.state.active, true);
  assert.equal(h.state.connection, 'connected');

  h.windowEvents.pagehide({ persisted: false });
  assert.equal(h.watching, false);
  assert.equal(locks.at(-1).released, true);
  assert.equal(h.serverSharing, true, 'pagehide must not revoke a valid lease');
  h.remount();
  assert.equal(h.watching, false, 'remount must wait for the server snapshot');
  t.mock.timers.tick(5000);
  await h.settle();
  assert.equal(h.state.active, true);
  assert.equal(h.watching, true);
  assert.equal(h.serverSharing, true);
  assert.equal(h.calls.filter(call => call.endpoint === 'sharing').length, 1);
  assert(!h.calls.some(call => call.endpoint === 'exit'));
  await h.position(fixture());
  assert.equal(h.calls.at(-1).body.lease, existingLease);
});


test('intentional route navigation revokes sharing and clears the saved lease', async t => {
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  const original = h.location.pathname;
  h.location.pathname = '/bookings/details';
  h.remount();
  assert.equal(h.serverSharing, false);
  assert.equal(h.storage.size, 0);
  h.location.pathname = original;
  h.remount();
  await h.settle();
  assert.equal(h.state.active, false);
  assert.equal(h.watching, false);
});

test('explicit logout revokes sharing and clears the saved lease before a remount', async t => {
  const h = harness(t, 'provider');
  await h.settle();
  await h.state.start();
  h.windowEvents['fixly:location-logout']();
  assert.equal(h.serverSharing, false);
  assert.equal(h.storage.size, 0);
  h.remount();
  await h.settle();
  assert.equal(h.state.active, false);
  assert.equal(h.watching, false);
});

for (const reason of ['expired', 'revoked', 'replaced', 'ineligible', 'different account']) {
  test(`remount cannot resume ${reason} consent`, async t => {
    t.mock.timers.enable({ apis: ['Date'] });
    const h = harness(t, 'provider');
    await h.settle();
    await h.state.start();
    h.windowEvents.pagehide({ persisted: false });
    if (reason === 'expired') t.mock.timers.setTime(Date.now() + 90_001);
    if (reason === 'revoked') h.revokeConsent();
    if (reason === 'replaced') h.replaceConsent();
    if (reason === 'ineligible') h.invalidate();
    h.remount(reason === 'different account' ? 'another-user' : userId);
    await h.settle();
    assert.equal(h.state.active, false);
    assert.equal(h.watching, false);
    assert.equal(h.storage.size, 0);
    assert.equal(h.calls.filter(call => call.endpoint === 'sharing').length, 1);
  });
}

for (const role of ['customer', 'provider']) {
  test(`${role} releases live tracking resources when the server closes location sharing at arrival`, async t => {
    let released = 0;
    const wakeLock = { async request() {
      return { released: false, async release() { this.released = true; released++; } };
    } };
    const h = harness(t, role, true, { wakeLock });
    await h.settle();
    await h.state.start();
    await h.settle();
    assert.equal(h.watching, true);
    assert.equal(h.storage.size, 1);
    h.position(fixture());
    await h.settle();
    const upload = h.calls.find(call => call.endpoint === 'position');
    h.invalidate();
    await h.settle();
    assert.equal(h.watching, false);
    assert.equal(upload.signal.aborted, true);
    assert.equal(h.storage.size, 0);
    assert.equal(h.state.eligible, false);
    assert.deepEqual(h.state.live, []);
    assert.equal(released, role === 'provider' ? 1 : 0);
  });
}

test('warranty journeys reuse permission, recovery and withdrawal shutdown through the isolated transport', async t => {
  const h = harness(t, 'provider', true, { warranty: true });
  await h.settle();
  assert.equal(h.watching, false);
  assert.ok(h.subscriptions > 0);
  await h.state.start();
  await h.position(fixture()); await h.settle();
  assert.equal(h.watching, true);
  const stored = JSON.parse(h.storage.get('fixly.locationConsentRecovery'));
  assert.equal(stored.resourceKind, 'warranty');
  h.remount(); await h.settle();
  assert.equal(h.watching, true);
  h.invalidate(); await h.settle();
  assert.equal(h.watching, false);
  assert.equal(h.state.active, false);
  assert.equal(h.state.route, null);
  assert.ok(h.calls.some(call => call.endpoint === 'exit'));
});
