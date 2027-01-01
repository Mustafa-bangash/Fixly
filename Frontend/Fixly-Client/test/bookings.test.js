import { backModule } from './helpers/customerBack.js';
import { complaintLinkModule } from './helpers/complaintLinkModule.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as flush } from 'node:timers/promises';
import test from 'node:test';
import { createMemoryRouter } from 'react-router-dom';
import { transformWithOxc } from 'vite';
import { ROUTES } from '../src/utils/routes.js';
import { providerLoginDestination } from '../src/utils/authNavigation.js';

const url = source => `data:text/javascript,${encodeURIComponent(source)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const axiosUrl = url((await read('../src/api/axiosInstance.js'))
  .replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
  .replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(axiosUrl);
const requestApi = url((await read('../src/api/providerRequestApi.js')).replace("'./axiosInstance.js'", JSON.stringify(axiosUrl)));
const bookingApi = url((await read('../src/api/bookingApi.js'))
  .replace("'./axiosInstance.js'", JSON.stringify(axiosUrl))
  .replace("'./providerRequestApi.js'", JSON.stringify(requestApi)));
const repairApi = url((await read('../src/api/repairRequestApi.js')).replace('"./axiosInstance.js"', JSON.stringify(axiosUrl)));
const dates = url((await read('../src/utils/customerRequests.js')).replace("'../api/repairRequestApi.js'", JSON.stringify(repairApi)));

const progress = await transformWithOxc(await read('../src/components/ProgressSteps.jsx'),
  'ProgressSteps.jsx', { jsx: { runtime: 'automatic' } });
const progressUrl = url(progress.code.replace(/from (["'])react\/jsx-runtime\1/g,
  `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));

const mocks = {'../../components/common/CustomerBack.jsx': backModule, 
  '../../components/complaints/ComplaintLink.jsx': await complaintLinkModule(),
  '../../components/ProgressSteps.jsx': progressUrl,
  '../../utils/reviews.js': import.meta.resolve('../src/utils/reviews.js'),
  '../../components/reviews/ProviderReviewList.jsx': url('export default () => null;'),
  '../../components/reviews/ProviderScoreProfile.jsx': url('export default () => null;'),
  react: url(`export const useMemo = callback => callback();
    export const useState = (...args) => globalThis.bookingUI.useState(...args);
    export const useRef = (...args) => globalThis.bookingUI.useRef(...args);
    export const useEffect = (...args) => globalThis.bookingUI.useEffect(...args);`),
  'react-redux': url(`export const useSelector = select => select(globalThis.bookingUI.store);
    export const useDispatch = () => globalThis.bookingUI.dispatch;`),
  'react-router-dom': url(`export const Link = 'a'; export const useLocation=()=>({}); export const useParams = () => globalThis.bookingUI.params;
    export const useNavigate = () => globalThis.bookingUI.navigate;
    export { generatePath } from ${JSON.stringify(import.meta.resolve('react-router-dom'))};`),
  '../../api/bookingApi.js': bookingApi,
  '../../api/providerRequestApi.js': requestApi,
  '../../utils/customerRequests.js': dates,
  '../../components/location/ServiceMap.jsx': url(`export default function Map({point}) { return {type:'div',props:{children:'Mock service map',point}}; }`),
  '../../utils/serviceLocation.js': import.meta.resolve('../src/utils/serviceLocation.js'),
  '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js'),
  '../../store/authSlice.js': url(`export const selectCurrentUser = state => state.user;
    export const restoreSession = () => 'restore-session';`),
};

async function componentUrl(name, replacements) {
  let source = await read(`../src/pages/bookings/${name}`);
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replace(`'${specifier}'`, JSON.stringify(target));
  }
  const { code } = await transformWithOxc(source, name, { jsx: { runtime: 'automatic' } });
  return url(code.replace(/from (["'])react\/jsx-runtime\1/g,
    `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
}
mocks['../../components/WarrantyDetails.jsx'] = await componentUrl('../../components/WarrantyDetails.jsx', {
  react: mocks.react, '../utils/warranty.js': import.meta.resolve('../src/utils/warranty.js'),
});
const reviewApi = url((await read('../src/api/reviewApi.js')).replace("'./axiosInstance.js'", JSON.stringify(axiosUrl)));
const camera = await componentUrl('../../components/photos/CameraPhotoCapture.jsx', mocks);
const reviewActions = await componentUrl('../../components/reviews/BookingReviewActions.jsx', {
  ...mocks,
  '../../api/reviewApi.js': reviewApi,
  '../photos/CameraPhotoCapture.jsx': camera,
  './ReviewCard.jsx': await componentUrl('../../components/reviews/ReviewCard.jsx', mocks),
});
const trackingUrl = await componentUrl('LiveServiceTracking.jsx', {
  ...mocks,
  '../../hooks/useLiveBookingLocation.js': url(`export const useLiveBookingLocation = (...args) => globalThis.bookingUI.location(...args);`),
});
const journeyUpdates = url((await read('../src/hooks/useBookingJourneyUpdates.js'))
  .replace("'react'", JSON.stringify(mocks.react))
  .replace("'socket.io-client'", JSON.stringify(url('export const io = (...args) => globalThis.bookingUI.socket(...args);')))
  .replace("'../api/axiosInstance.js'", JSON.stringify(axiosUrl)));
mocks['./providerPaymentStatus.js'] = import.meta.resolve('../src/pages/bookings/providerPaymentStatus.js');
const cashPayment = await componentUrl('CashPayment.jsx', { ...mocks, '../../api/axiosInstance.js': axiosUrl });
const customerDetails = await componentUrl('CustomerBookingDetails.jsx', {
  ...mocks,
  '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'),
  '../../components/reviews/BookingReviewActions.jsx': reviewActions,
  '../../utils/warranty.js': import.meta.resolve('../src/utils/warranty.js'),
  './CashPayment.jsx': cashPayment,
});
const { default: Page } = await import(await componentUrl('BookingsPage.jsx', { '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'), 
  ...mocks, './LiveServiceTracking.jsx': trackingUrl,
  './CustomerJourney.jsx': await componentUrl('CustomerJourney.jsx', {
    ...mocks,
    '../../hooks/useLiveBookingLocation.js': url('export const useLiveBookingLocation = (...args) => globalThis.bookingUI.location(...args);'),
  }),
  './ProviderBookingList.jsx': await componentUrl('ProviderBookingList.jsx', {
    ...mocks, '../../api/axiosInstance.js': axiosUrl,
    '../../components/common/ServicePhoto.jsx': url('export default () => null;'),
    '../../components/common/ProviderListControls.jsx': await componentUrl('../../components/common/ProviderListControls.jsx', {}),
  }),
  './CustomerBookingList.jsx': await componentUrl('CustomerBookingList.jsx', {
    ...mocks,
    '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'),
    '../../utils/complaints.js': import.meta.resolve('../src/utils/complaints.js'),
    '../../utils/warranty.js': import.meta.resolve('../src/utils/warranty.js'),
  }),
  './CashPayment.jsx': cashPayment,
  './CustomerTracking.jsx': await componentUrl('CustomerTracking.jsx', {
    ...mocks,
    '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'),
  }),
  './CustomerBookingDetails.jsx': customerDetails,
  './ProviderBookingDetails.jsx': await componentUrl('ProviderBookingDetails.jsx', {
    ...mocks, './CustomerBookingDetails.jsx': customerDetails, './CashPayment.jsx': cashPayment,
    '../../components/repair-requests/requestThumbnail.jsx': await componentUrl('../../components/repair-requests/requestThumbnail.jsx', {}),
    '../../api/axiosInstance.js': axiosUrl,
    '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'),
  }),
  '../../components/reviews/BookingReviewActions.jsx': reviewActions,
  './JourneyDecisionActions.jsx': await componentUrl('JourneyDecisionActions.jsx', mocks),
  './BeforeRepairEvidence.jsx': await componentUrl('BeforeRepairEvidence.jsx', {
    ...mocks, '../../components/photos/CameraPhotoCapture.jsx': camera,
  }),
  './ProviderIdentity.jsx': await componentUrl('ProviderIdentity.jsx', mocks),
  '../../utils/locationConsentRecovery.js': import.meta.resolve('../src/utils/locationConsentRecovery.js'),
  '../../hooks/useBookingJourneyUpdates.js': journeyUpdates,
}));

const bookingId = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
const bidId = '86f02ecb-17bf-454d-8d4e-4c2561bf9a45';
const requestId = '62f02ecb-17bf-454d-8d4e-4c2561bf9a45';
const date = '2026-11-24T10:00:00.000Z';
const summary = {
  id: bookingId, requestId, acceptedBidId: bidId, status: 'CONFIRMED',
  agreedPrice: '90071992547409933.17', confirmedAt: date, startedAt: null, completedAt: null,
  request: { id: requestId, status: 'CONFIRMED', category: { name: 'Plumbing' }, serviceArea: 'Fixture area' },
};
const detail = role => ({ booking: {
  ...summary,
  status: 'COMPLETED', startedAt: date, completedAt: date,
  request: { ...summary.request, description: 'Repair the leaking tap', detailedAddress: 'Fixture address',
    media: [{ fileUrl: 'private-attachment' }] },
  [role === 'customer' ? 'provider' : 'customer']: { fullName: 'Fixture counterpart', phone: 'private-phone' },
  acceptedBid: { id: bidId, status: 'ACCEPTED', createdAt: date, etaMinutes: 45, note: 'Replace the seal' },
} });
const page = (bookings = [summary], page = 1, total = bookings.length) => ({
  bookings, pagination: { page, total, limit: 20, totalPages: Math.ceil(total / 20) },
});
const httpError = status => Object.assign(new Error('private server detail'), { response: { status } });

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return node?.props ? text(node.props.children) : '';
}

function find(node, predicate) {
  if (Array.isArray(node)) return node.map(child => find(child, predicate)).find(Boolean);
  if (!node?.props) return undefined;
  return predicate(node) ? node : find(node.props.children, predicate);
}

function harness(role, path, answer) {
  const listPath = role === 'customer' ? ROUTES.customerBookings : ROUTES.providerBookings;
  const router = createMemoryRouter([
    { path: listPath },
    { path: `${listPath}/:bookingId` },
    { path: `${listPath}/:bookingId/tracking`, id: 'tracking' },
  ], { initialEntries: [path] });
  const scopes = new Map();
  let slots, effects, cursor, tree, key, mounted;
  function expand(node, path = 'root') {
    if (Array.isArray(node)) return node.map((child, index) => expand(child, `${path}.${index}`));
    if (!node?.props) return node;
    if (typeof node.type === 'function') {
      const id = `${path}:${node.type.name}:${node.key ?? ''}`;
      mounted.add(id);
      if (!scopes.has(id)) scopes.set(id, []);
      slots = scopes.get(id);
      cursor = 0;
      return expand(node.type(node.props), id);
    }
    return { ...node, props: { ...node.props, children: expand(node.props.children, `${path}.${node.key ?? ''}`) } };
  }
  const calls = [], actions = [];
  const browser = Object.assign(new EventTarget(), { location: { origin: 'http://localhost:5173' } });
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const socketEvents = new Map();
  const subscriptions = [];
  const socket = {
    on(event, listener) { socketEvents.set(event, listener); return this; },
    connect() { return this; },
    timeout() { return this; },
    emit(event, id, callback) { subscriptions.push({ event, id, callback }); },
    removeAllListeners() { socketEvents.clear(); },
    disconnect() {},
  };

  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  api.defaults.adapter = async config => {
    calls.push(config);
    return { data: await answer(config), status: 200, headers: {}, config };
  };
  function reset() {
    for (const scope of scopes.values()) scope.forEach(slot => slot?.cleanup?.());
    scopes.clear();
  }
  const ui = {
    socket: () => socket,
    location: () => ({ live: [], eligible: true, connection: 'connected' }),
    store: { user: { id: 'account', role: role.toUpperCase() } },
    dispatch: action => actions.push(action),
    navigate: path => router.navigate(path),
    useRef(initial) { return slots[cursor++] ||= { current: initial }; },
    useState(initial) {
      const scope = slots, i = cursor++;
      if (!(i in scope)) scope[i] = { value: initial, set(next) {
        this.value = typeof next === 'function' ? next(this.value) : next;
      } };
      const slot = scope[i];
      slot.setter ??= slot.set.bind(slot);
      return [slot.value, slot.setter];
    },
    useEffect(callback, deps) {
      const i = cursor++, previous = slots[i];
      if (!previous || deps.some((value, index) => value !== previous.deps[index])) {
        previous?.cleanup?.();
        const effect = { deps };
        slots[i] = effect;
        effects.push(() => { effect.cleanup = callback(); });
      }
    },
  };
  function render() {
    globalThis.bookingUI = ui;
    globalThis.window = browser;
    globalThis.document = document;
    ui.params = router.state.matches.at(-1).params;
    const wrapper = Page({ role, tracking: router.state.matches.at(-1).route.id === 'tracking' });
    if (wrapper?.key !== key) reset();
    key = wrapper?.key;
    effects = [];
    mounted = new Set();
    tree = expand(wrapper);
    for (const [id, scope] of scopes) {
      if (mounted.has(id)) continue;
      scope.forEach(slot => slot?.cleanup?.());
      scopes.delete(id);
    }
    const dialogRef = find(tree, node => node.type === 'dialog')?.props.ref;
    if (dialogRef) dialogRef.current = dialog;
    const cameraRef = find(tree, node => node.type === 'video' && node.props['aria-label'] === 'Camera preview')?.props.ref;
    if (cameraRef) cameraRef.current = browser.cameraFrame;
    effects.forEach(effect => effect());
  }
  render();
  return {
    calls, actions, render, ui, router, dialog, socketEvents, subscriptions, browser, document,
    unmount() { reset(); router.dispose(); },
    async settle() { await flush(); render(); },
    get text() { return text(tree); },
    get steps() { return find(tree, node => node.props['aria-label'] === 'Service journey progress')?.props.children.props.children; },
    control: (type, label) => find(tree, node => node.type === type && node.props['aria-label'] === label),
    element: (type, label) => find(tree, node => node.type === type && (!label || text(node) === label)),
  };
}

for (const role of ['customer', 'provider']) {
  const listPath = role === 'customer' ? '/bookings' : '/provider/bookings';
  const endpoint = `/${role}/bookings`;
  test(`${role} lists real bookings, navigates by job ID, and refetches detail on reload`, async t => {
    const h = harness(role, listPath, ({ url }) => url === endpoint ? page() : detail(role));
    t.after(h.unmount);
    assert.match(h.text, /Loading your bookings/);
    await h.settle();
    assert.equal(h.calls[0].url, endpoint);
    assert.equal(h.calls[0].withCredentials, true);
    assert.deepEqual(h.calls[0].params, { page: 1 });
    assert.match(h.text, /PKR 90,071,992,547,409,933\.17/);
    assert.match(h.text, /PlumbingConfirmed/);
    const path = h.element('a', 'View booking').props.to;
    assert.equal(path, `${listPath}/${bookingId}`);
    await h.router.navigate(path);
    h.render();
    assert.match(h.text, /Loading booking details/);
    await h.settle();
    assert.equal(h.calls[1].url, `${endpoint}/${bookingId}`);
    assert.match(h.text, role === 'customer'
      ? /Service completed.*Your provider.*Fixture counterpart.*Accepted offer details.*Replace the seal.*Booking summary/
      : /PlumbingCompleted.*View service journey.*Replace the seal.*Your customer.*Fixture counterpart/);
    assert.match(h.text, /Repair the leaking tap/);
    assert.match(h.text, /Fixture address/);
    assert.equal(h.element('button', 'Show service location on map'), undefined);
    assert.doesNotMatch(h.text, /private-phone|private-attachment|Start Job|Complete Job|Cancel Booking|Record Payment/);
    assert(h.calls.every(call => call.method === 'get'));

    const refreshed = harness(role, path, () => detail(role));
    t.after(refreshed.unmount);
    await refreshed.settle();
    assert.equal(refreshed.calls[0].url, `${endpoint}/${bookingId}`);
    assert.match(refreshed.text, /Fixture counterpart/);
  });
}

test('pagination, filtering, and empty states use server results', async t => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ ...summary, id: `40f02ecb-17bf-454d-8d4e-${String(i).padStart(12, '0')}` }));
  const h = harness('customer', '/bookings', ({ params }) => params.status ? page([], 1, 0)
    : params.page === 1 ? page(rows, 1, 21) : page([summary], 2, 21));
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Next').props.onClick();
  h.render();
  await h.settle();
  assert.deepEqual(h.calls.at(-1).params, { page: 2 });
  assert.match(h.text, /Page 2 of 2/);
  h.element('select').props.onChange({ target: { value: 'DISPUTED' } });
  h.render();
  await h.settle();
  assert.equal(h.calls.length, 2);
  assert.match(h.text, /No matching bookings/);
  const empty = harness('provider', '/provider/bookings', () => page([], 1, 0));
  t.after(empty.unmount);
  await empty.settle();
  assert.match(empty.text, /No bookings yet/);
});

test('transient errors can be retried without exposing server text', async t => {
  let failing = true;
  const h = harness('provider', '/provider/bookings', async () => {
    if (failing) throw httpError(500);
    return page();
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Unable to load bookings/);
  assert.doesNotMatch(h.text, /private server detail/);
  failing = false;
  h.element('button', 'Retry').props.onClick();
  h.render();
  assert.match(h.text, /Loading your bookings/);
  await h.settle();
  assert.equal(h.calls.length, 2);
  assert.match(h.text, /Plumbing/);
});

for (const status of [401, 403, 404]) test(`detail handles HTTP ${status} safely`, async t => {
  const h = harness('provider', `/provider/bookings/${bookingId}`, async () => { throw httpError(status); });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, status === 404 ? /could not be found or accessed/ : /access could not be confirmed/);
  assert.doesNotMatch(h.text, /private server detail/);
  assert.equal(h.element('button', 'Retry'), undefined);
  assert.deepEqual(h.actions, status === 401 ? ['restore-session'] : []);
});

test('invalid IDs do not fetch; provider sign-in preserves booking detail destinations', async t => {
  const h = harness('provider', '/provider/bookings/invalid', () => assert.fail('Unexpected API call'));
  t.after(h.unmount);
  await h.settle();
  assert.equal(h.calls.length, 0);
  assert.match(h.text, /could not be found or accessed/);
  assert.equal(providerLoginDestination({ pathname: `/provider/bookings/${bookingId}` }), `/provider/bookings/${bookingId}`);
});

test('switching accounts aborts in-flight booking requests and drops stale results', async t => {
  const previous = Promise.withResolvers();
  let requests = 0;
  const h = harness('customer', '/bookings', () => ++requests === 1 ? previous.promise : page([], 1, 0));
  t.after(h.unmount);
  await h.settle();
  h.ui.store.user = { id: 'another-customer', role: 'CUSTOMER' };
  h.render();
  await h.settle();
  previous.resolve(page());
  await h.settle();
  assert.equal(h.calls[0].signal.aborted, true);
  assert.match(h.text, /No bookings yet/);
  assert.doesNotMatch(h.text, /Plumbing/);
});

const confirmedDetail = role => {
  const { booking } = detail(role);
  return { booking: { ...booking, status: 'CONFIRMED', startedAt: null, completedAt: null } };
};
const actualStart = '2026-11-24T12:13:14.123Z';
const startOutcome = {
  replayed: true,
  booking: { id: bookingId, status: 'IN_PROGRESS', startedAt: actualStart, request: { id: requestId, status: 'IN_PROGRESS' } },
};
const startedDetail = role => {
  const { booking } = confirmedDetail(role);
  return { booking: {
    ...booking, status: 'IN_PROGRESS', startedAt: actualStart,
    request: { ...booking.request, status: 'IN_PROGRESS' },
  } };
};

test('an eligible provider confirms Start job once and sees the server start time before the refresh finishes', async t => {
  const response = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  let reads = 0;
  const h = harness('provider', `/provider/bookings/${bookingId}`, config =>
    config.method === 'post' ? response.promise : ++reads === 1 ? confirmedDetail('provider') : refresh.promise);
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Start job').props.onClick();
  assert.equal(h.dialog.open, true);
  assert.match(h.text, /The booking will move to In progress/);
  assert.equal(h.calls.length, 1);
  h.element('button', 'Go back').props.onClick();
  assert.equal(h.dialog.open, false);
  h.element('button', 'Start job').props.onClick();
  const confirm = h.element('button', 'Confirm start').props.onClick;
  const request = confirm();
  await confirm();
  h.render();
  assert.equal(h.element('button', 'Starting…').props.disabled, true);
  assert.equal(h.element('button', 'Go back').props.disabled, true);
  let prevented = false;
  h.element('dialog').props.onCancel({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.match(h.text, /PlumbingConfirmed/);
  assert.doesNotMatch(h.text, /Job started\./);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].url, `/provider/bookings/${bookingId}/start`);
  assert.deepEqual(JSON.parse(h.calls[1].data), {});
  assert.equal(h.calls[1].withCredentials, true);
  response.resolve(startOutcome);
  await request;
  await h.settle();
  assert.match(h.text, /Job started\..*PlumbingIn progress/);
  assert.equal(h.element('time').props.dateTime, actualStart);
  assert.equal(h.element('button', 'Start job'), undefined);
  assert.equal(h.calls[2].method, 'get');
  refresh.resolve(startedDetail('provider'));
  await h.settle();
  assert.match(h.text, /PlumbingIn progress/);
});

test('customers never see Start job and see the authoritative status and timestamp on reopen', async t => {
  let started = false;
  const url = `/bookings/${bookingId}`;
  const answer = () => started ? startedDetail('customer') : confirmedDetail('customer');
  const h = harness('customer', url, answer);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Booking confirmed/);
  assert.equal(h.element('button', 'Start job'), undefined);
  started = true;
  const refreshed = harness('customer', url, answer);
  t.after(refreshed.unmount);
  await refreshed.settle();
  assert.match(refreshed.text, /Repair in progress/);
  assert(refreshed.text.includes(new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(actualStart))));
  assert.equal(refreshed.element('button', 'Start job'), undefined);
});

test('network failure preserves confirmed state and stale Start job refreshes from the server', async t => {
  let reads = 0, writes = 0;
  const h = harness('provider', `/provider/bookings/${bookingId}`, async config => {
    if (config.method === 'get') return ++reads === 1 ? confirmedDetail('provider') : startedDetail('provider');
    if (++writes === 1) throw new Error('private connection details');
    throw httpError(409);
  });
  t.after(h.unmount);
  await h.settle();
  for (const status of ['Confirmed', 'In progress']) {
    h.element('button', 'Start job').props.onClick();
    await h.element('button', 'Confirm start').props.onClick();
    await h.settle();
    await h.settle();
    assert(h.text.includes(`Plumbing${status}`));
    assert.doesNotMatch(h.text, /Job started\.|private connection details/);
  }
  assert.match(h.text, /Check the refreshed booking status/);
  assert.equal(h.calls.filter(call => call.method === 'get').length, 2);
  assert.equal(h.element('button', 'Start job'), undefined);
});

test('a provider losing authorization on Start job sees the session error and no stale booking', async t => {
  const h = harness('provider', `/provider/bookings/${bookingId}`, async config => {
    if (config.method === 'post') throw httpError(401);
    return confirmedDetail('provider');
  });
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Start job').props.onClick();
  await h.element('button', 'Confirm start').props.onClick();
  await h.settle();
  assert.match(h.text, /booking access could not be confirmed/);
  assert.doesNotMatch(h.text, /Fixture counterpart|Job started\./);
  assert.deepEqual(h.actions, ['restore-session']);
});

test('assigned provider can open the saved destination with the shared map', async t => {
  const data = detail('provider');
  Object.assign(data.booking.request, { latitude: 33.7, longitude: 73.05, locationSource: 'GPS', landmark: 'Fixture park' });
  const h = harness('provider', `/provider/bookings/${bookingId}`, () => data);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Service location.*Fixture address.*Fixture park/);
  assert.doesNotMatch(h.text, /Mock service map/);
  h.element('button', 'Show service location on map').props.onClick();
  h.render();
  assert.deepEqual(h.element('div', 'Mock service map').props.point, {
    latitude: 33.7, longitude: 73.05, source: 'GPS', confirmed: true,
  });
});

const journeyDetail = (role, travelling = false) => {
  const { booking } = confirmedDetail(role);
  return { booking: {
    ...booking,
    journeyStage: travelling ? 'ON_THE_WAY' : 'CONFIRMED',
    journeyStartedAt: travelling ? actualStart : null,
    ...(role === 'provider' && { canStartJourney: !travelling }),
  } };
};
const journeyOutcome = {
  replayed: false,
  booking: { id: bookingId, status: 'CONFIRMED', startedAt: null, journeyStage: 'ON_THE_WAY',
    journeyStartedAt: actualStart, request: { id: requestId, status: 'CONFIRMED' } },
};

test('provider navigates only after the server confirms departure and sees the persisted travel time', async t => {
  const response = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  let reads = 0;
  const h = harness('provider', `/provider/bookings/${bookingId}`, config =>
    config.method === 'post' ? response.promise : ++reads === 1 ? journeyDetail('provider') : refresh.promise);
  t.after(h.unmount);
  await h.settle();
  assert.equal(h.element('button', 'Start job'), undefined);
  h.element('button', 'Start journey').props.onClick();
  assert.equal(h.dialog.open, true);
  assert.match(h.text, /Start travelling to the customer/);
  const confirm = h.element('button', 'Confirm start').props.onClick;
  const submission = confirm();
  await confirm();
  h.render();
  assert.equal(h.element('button', 'Starting…').props.disabled, true);
  assert.equal(h.calls.filter(call => call.method === 'post').length, 1);
  assert.equal(h.calls[1].url, `/provider/bookings/${bookingId}/start-journey`);
  assert.equal(h.steps, undefined);
  assert.equal(h.router.state.location.pathname, `/provider/bookings/${bookingId}`);
  response.resolve(journeyOutcome);
  await submission;
  await h.settle();
  assert.equal(h.router.state.location.pathname, `/provider/bookings/${bookingId}/tracking`);
  assert.match(h.text, /Service journey/);
  assert.equal(h.steps[1].props['aria-current'], 'step');
  assert.match(h.text, /Your departure has been recorded/);
  assert.match(h.steps[1].props.children[0].props.className, /bg-brand/);
  refresh.resolve(journeyDetail('provider', true));
  await h.settle();
  assert.equal(h.steps[1].props['aria-current'], 'step');
  assert.equal(h.element('time').props.dateTime, actualStart);
  assert.equal(h.element('button', 'Start journey'), undefined);
  assert.equal(h.element('button', 'Start job'), undefined);
  await h.router.navigate(h.element('a', 'Back to booking details').props.to);
  await h.settle();
  assert.equal(h.steps, undefined);
  const continuePath = h.element('a', 'Continue tracking').props.to;
  assert.equal(continuePath, `/provider/bookings/${bookingId}/tracking`);
  await h.router.navigate(continuePath);
  await h.settle();
  assert.equal(h.steps[1].props['aria-current'], 'step');
});

test('customer refreshes and reopens persisted tracking with a manual destination', async t => {
  let travelling = false;
  let failRefresh = false;
  const detailPath = `/bookings/${bookingId}`;
  const url = `${detailPath}/tracking`;
  const answer = () => {
    if (failRefresh) throw httpError(500);
    const data = journeyDetail('customer', travelling);
    Object.assign(data.booking.request, { latitude: 33.7, longitude: 73.05, locationSource: 'MANUAL', landmark: 'Fixture park' });
    return data;
  };
  const h = harness('customer', detailPath, answer);
  t.after(h.unmount);
  await h.settle();
  assert.equal(h.steps, undefined);
  assert.equal(h.element('a', 'Track service').props.to, url);
  await h.router.navigate(url);
  await h.settle();
  assert.equal(h.element('a', 'Back to booking details').props.to, detailPath);
  assert.match(h.text, /Confirmed — Current step/);
  assert.match(h.text, /On the way — Upcoming/);
  assert.match(h.text, /Fixture address.*Fixture park/);
  assert.doesNotMatch(h.text, /No map pin|Profile photo unavailable|Service map/);
  assert.equal(h.element('button', 'Show service location on map'), undefined);
  assert.equal(h.element('button', 'Start Journey'), undefined);

  failRefresh = true;
  h.element('button', 'Refresh tracking').props.onClick();
  h.render();
  assert.equal(h.element('button', 'Refreshing…').props.disabled, true);
  await h.settle();
  assert.match(h.text, /Unable to refresh tracking/);
  assert.match(h.text, /Confirmed — Current step/);
  failRefresh = false;
  travelling = true;
  h.element('button', 'Refresh tracking').props.onClick();
  h.render();
  assert.equal(h.element('button', 'Refreshing…').props.disabled, true);
  await h.settle();
  assert.match(h.text, /Your provider is on the way.*Departed.*On the way — Current step.*Arrived — Upcoming.*Identity verification — Upcoming/);
  assert.equal(h.element('time').props.dateTime, actualStart);
  assert.doesNotMatch(h.text, /Unable to refresh tracking/);
  assert(h.calls.every(call => call.method === 'get'));

  const reopened = harness('customer', url, answer);
  t.after(reopened.unmount);
  await reopened.settle();
  assert.match(reopened.text, /Your provider is on the way/);
  await reopened.router.navigate(detailPath);
  await reopened.settle();
  assert.match(reopened.text, /Provider on the way/);
  assert.equal(reopened.element('a', 'Track service').props.to, url);
});

test('provider journey errors preserve tracking and refresh a paused booking on conflict', async t => {
  let reads = 0, writes = 0;
  const h = harness('provider', `/provider/bookings/${bookingId}`, config => {
    if (config.method === 'post') throw httpError(++writes === 1 ? 500 : 409);
    const data = journeyDetail('provider');
    data.booking.canStartJourney = ++reads === 1;
    return data;
  });
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Start journey').props.onClick();
  await h.element('button', 'Confirm start').props.onClick();
  await h.settle();
  assert.match(h.text, /Unable to confirm that the journey started/);
  assert.match(h.text, /PlumbingConfirmed/);
  assert.equal(h.router.state.location.pathname, `/provider/bookings/${bookingId}`);
  h.element('button', 'Start journey').props.onClick();
  await h.element('button', 'Confirm start').props.onClick();
  await h.settle();
  assert.match(h.text, /The journey could not be started\. Check the refreshed booking status/);
  assert.equal(h.element('button', 'Start journey'), undefined);
  assert.equal(h.element('button', 'Start job'), undefined);
  assert.equal(h.router.state.location.pathname, `/provider/bookings/${bookingId}`);
});

test('customer tracking shows the saved map pin without a device or provider location', async t => {
  const data = journeyDetail('customer', true);
  Object.assign(data.booking.request, { latitude: 33.7, longitude: 73.05, locationSource: 'MAP_PIN' });
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => data);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Your provider is on the way.*Mock service map/);
  assert.deepEqual(h.element('div', 'Mock service map').props.point, {
    latitude: 33.7, longitude: 73.05, source: 'MAP_PIN', confirmed: true,
  });
  assert.equal(h.element('button', 'Start Job'), undefined);
});

test('disputed legacy booking shows its recorded repair start and no travel or completion', async t => {
  const data = startedDetail('customer');
  data.booking.status = 'DISPUTED';
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => data);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Booking Disputed.*Travel tracking is unavailable/);
  assert.match(h.text, /On the way — Unavailable/);
  assert.match(h.text, /Repair — Recorded/);
  assert.match(h.text, /Completed — Unavailable/);
});

test('all seven progress milestones stay visible and read-only for both roles', async t => {
  for (const role of ['customer', 'provider']) {
    const path = role === 'customer' ? '/bookings' : '/provider/bookings';
    const h = harness(role, `${path}/${bookingId}/tracking`, () => journeyDetail(role));
    t.after(h.unmount);
    await h.settle();
    assert.deepEqual(h.steps.map(step => text(step.props.children[2])), [
      'Confirmed — Current step', 'On the way — Upcoming', 'Arrived — Upcoming',
      'Identity verification — Upcoming', 'Repair — Unavailable', 'Outcome — Unavailable', 'Completed — Unavailable',
    ]);
    for (const step of h.steps) {
      assert.equal(step.type, 'li');
      assert.equal(step.props.onClick, undefined);
      assert.equal(find(step, node => ['button', 'a'].includes(node.type)), undefined);
    }
    assert.equal(Boolean(h.element('button', 'Start Journey')), role === 'provider');
    assert.equal(h.element('button', 'Start Job'), undefined);
    assert.match(h.text, role === 'provider' ? /Your offer was accepted/ : /Waiting for your provider to start the journey/);
    assert(h.calls.every(call => call.method === 'get'));
  }
});

test('completed legacy repairs use persisted checkmarks without filling in missing milestones', async t => {
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => detail('customer'));
  t.after(h.unmount);
  await h.settle();
  assert.deepEqual(h.steps.map(step => text(step.props.children[1])), ['✓', '2', '3', '4', '✓', '6', '✓']);
  assert.match(text(h.steps[5]), /Outcome — Unavailable/);
  assert.equal(h.element('h2', 'Service completed').type, 'h2');
  assert.equal(h.element('time').props.dateTime, date);
});

for (const status of [401, 403, 404]) {
  test(`direct tracking URL handles HTTP ${status} without showing booking data`, async t => {
    const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, () => { throw httpError(status); });
    t.after(h.unmount);
    assert.match(h.text, /Loading service tracking/);
    await h.settle();
    assert.equal(h.calls[0].url, `/provider/bookings/${bookingId}`);
    assert.equal(h.steps, undefined);
    assert.equal(h.element('button', 'Refresh tracking'), undefined);
    assert.match(h.text, status === 404 ? /could not be found or accessed/ : /access could not be confirmed/);
    assert.deepEqual(h.actions, status === 401 ? ['restore-session'] : []);
  });
}

test('customer travel estimates require a saved pin and a fresh accurate provider position', async t => {
  const data = journeyDetail('customer', true);
  Object.assign(data.booking.request, { latitude: 33.7, longitude: 73.05, locationSource: 'MAP_PIN' });
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => data);
  t.after(h.unmount);
  await h.settle();
  const self = { role: 'CUSTOMER', sharing: false };
  const provider = { role: 'PROVIDER', sharing: true, position: { accuracy: 8 } };
  const route = { distanceMetres: 2400, durationSeconds: 600, calculatedAt: Date.parse(date),
    geometry: { type: 'LineString', coordinates: [[73, 33], [73.05, 33.7]] } };
  const render = overrides => {
    h.ui.location = () => ({ eligible: true, connection: 'connected', live: [self, provider], route, ...overrides });
    h.render();
  };
  render();
  assert.match(h.text, /Estimated arrival.*2.4 km away.*without live traffic/);
  const summary = h.control('section', 'Service summary');
  assert.match(text(summary), /Plumbing.*Refresh tracking.*Your provider is on the way.*Departed/);
  assert.match(text(find(h.element('div'), node => node.props['aria-labelledby'] === 'live-service-map')), /Mock service map.*My location.*Share location/);
  assert.match(h.text, /Service locationFixture address/);
  assert(h.element('button', 'Share location'));
  render({ live: [self, { ...provider, position: { accuracy: 125 } }], active: true, retry: () => {} });
  assert.match(h.text, /more precise reading/);
  assert(h.element('button', 'Retry'));
  assert(h.element('button', 'Stop sharing'));
  for (const override of [
    { connection: 'reconnecting' }, { snapshotError: true }, { eligible: false },
    { connection: 'denied' }, { live: [self, { ...provider, stale: true }] }, { route: null },
  ]) {
    render(override);
    assert.doesNotMatch(h.text, /Estimated arrival|2.4 km|Live provider location.*2.4/);
  }
  render({ live: [self, { ...provider, stale: true }] });
  assert.match(h.text, /last known location/);
  render({ live: [self, { ...provider, position: null }] });
  assert.match(h.text, /Waiting for the provider’s location/);
});

test('sharing a customer position cannot supply a missing service pin or enable an ETA', async t => {
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => journeyDetail('customer', true));
  t.after(h.unmount);
  await h.settle();
  h.ui.location = () => ({ eligible: true, connection: 'connected',
    live: ['CUSTOMER', 'PROVIDER'].map(role => ({ role, sharing: true, position: { accuracy: 5 } })) });
  h.render();
  assert.match(h.text, /saved destination pin/);
  assert.equal(h.element('div', 'Mock service map').props.point, null);
  assert.doesNotMatch(h.text, /Estimated arrival/);
  assert(h.element('button', 'Stop sharing'));
});

const arrivedAt = '2026-11-24T13:00:00.000Z';
const decidedAt = '2026-11-24T13:01:00.000Z';
function arrivalDetail(role, decision = null) {
  const { booking } = journeyDetail(role, true);
  return { booking: {
    ...booking, journeyStage: decision === 'MISMATCH' ? 'IDENTITY_MISMATCH' : decision ? 'IDENTITY_CONFIRMED' : 'ARRIVED',
    arrivedAt, identityDecision: decision, identityDecidedAt: decision ? decidedAt : null,
    ...(role === 'customer' && { provider: { ...booking.provider, administrativelyVerified: false, profilePhotoUrl: null } }),
  } };
}

function decisionResponse(role, decision) {
  return { replayed: false, ...arrivalDetail(role, decision) };
}

function submitDecision(h, reason = '', description = '') {
  return h.element('form').props.onSubmit({
    preventDefault() {},
    currentTarget: { elements: { reason: { value: reason }, description: { value: description } } },
  });
}

test('provider confirms manual arrival, removes the live map and waits for identity', async t => {
  let arrived = false;
  const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, config => {
    if (config.method === 'get') return arrived ? arrivalDetail('provider') : journeyDetail('provider', true);
    assert.equal(config.url, `/provider/bookings/${bookingId}/arrival`);
    assert.deepEqual(JSON.parse(config.data), {});
    arrived = true;
    return decisionResponse('provider');
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Service map/);
  const arrivalButton = h.element('button', "I've Arrived");
  arrivalButton.props.onClick();
  assert.equal(h.dialog.open, true);
  h.element('button', 'Go Back').props.onClick();
  assert.equal(h.dialog.open, false);
  assert(h.calls.every(call => call.method === 'get'));
  arrivalButton.props.onClick();
  await submitDecision(h);
  await h.settle();
  assert.match(h.text, /Provider Arrived.*Arrived — Completed.*Identity verification — Current step/);
  assert.match(h.text, /Wait for the customer to verify your identity/);
  assert.doesNotMatch(h.text, /Service map/);
  assert.equal(h.element('button', 'Confirm identity'), undefined);
  assert.equal(h.element('button', 'Start Job'), undefined);
});

for (const role of ['customer', 'provider']) {
  test(`${role} reconciles socket changes and recovers committed stages on reconnect and reload`, async t => {
    let current = journeyDetail(role, true);
    const path = `/${role === 'provider' ? 'provider/' : ''}bookings/${bookingId}/tracking`;
    const h = harness(role, path, () => current);
    t.after(h.unmount);
    await h.settle();
    h.socketEvents.get('connect')();
    assert.equal(h.subscriptions[0].event, 'journey:subscribe');
    assert.equal(h.subscriptions[0].id, bookingId);
    h.subscriptions[0].callback(null, { ok: true });
    h.render();
    await h.settle();
    const reads = h.calls.length;

    current = arrivalDetail(role);
    h.socketEvents.get('journey:changed')({ bookingId: requestId });
    await h.settle();
    assert.equal(h.calls.length, reads);
    h.socketEvents.get('journey:changed')({ bookingId });
    h.render();
    await h.settle();
    assert.match(h.text, role === 'customer' ? /Your provider has arrived/ : /Provider Arrived/);
    assert.doesNotMatch(h.text, /Service map/);
    assert.equal(Boolean(h.element('button', 'Confirm identity')), role === 'customer');

    current = arrivalDetail(role, 'CONFIRMED');
    h.socketEvents.get('connect')();
    h.subscriptions.at(-1).callback(null, { ok: true });
    h.render();
    await h.settle();
    assert.match(h.text, role === 'customer' ? /Identity confirmed/ : /Provider Identity Confirmed/);
    if (role === 'customer') {
      assert.match(h.text, /Step 4 of 7 · Identity confirmed/);
      assert.match(h.text, /Identity verification — Completed.*Repair — Upcoming/);
    }
    assert.equal(Boolean(h.element('button', 'Start Job')), role === 'provider');
    assert.doesNotMatch(h.text, /Repair — Current step/);
    h.unmount();
    const reopened = harness(role, path, () => current);
    t.after(reopened.unmount);
    await reopened.settle();
    assert.match(reopened.text, role === 'customer' ? /Identity confirmed/ : /Provider Identity Confirmed/);
  });
}

test('customer confirms identity after seeing the approved provider photo', async t => {
  let decision = null;
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    const result = arrivalDetail('customer', decision);
    result.booking.provider.administrativelyVerified = true;
    result.booking.provider.profilePhotoUrl = 'https://example.invalid/profile.jpg';
    if (config.method === 'get') return result;
    assert.deepEqual(JSON.parse(config.data), { decision: 'CONFIRMED' });
    decision = 'CONFIRMED';
    return decisionResponse('customer', decision);
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Verified by Fixly/);
  assert.equal(h.element('img').props.alt, 'Profile photo of Fixture counterpart');
  h.element('img').props.onLoad();
  h.render();
  assert.match(h.element('button', 'Confirm identity').props.className, /bg-brand/);
  assert.doesNotMatch(h.text, /Profile photo unavailable|do not confirm their identity/);
  h.element('img').props.onError();
  h.render();
  assert.match(h.text, /Profile photo unavailable/);
  assert.doesNotMatch(h.text, /verification is still pending/);
  assert.doesNotMatch(h.element('button', 'Confirm identity').props.className, /bg-brand/);
  h.element('button', 'Confirm identity').props.onClick();
  assert.equal(h.dialog.open, true);
  await submitDecision(h);
  await h.settle();
  assert.match(h.text, /Identity confirmed.*Waiting for your provider/);
  assert.equal(h.element('button', 'Confirm identity'), undefined);
  assert.equal(h.element('button', 'Start Job'), undefined);
});

test('a loaded photo does not imply Fixly verification', async t => {
  const data = arrivalDetail('customer');
  data.booking.provider.profilePhotoUrl = 'https://example.invalid/profile.jpg';
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => data);
  t.after(h.unmount);
  await h.settle();
  h.element('img').props.onLoad();
  h.render();
  assert.match(h.text, /Fixly verification pending.*Fixly hasn’t verified this provider yet/);
  assert.match(h.text, /do not confirm their identity or allow work to begin/);
  assert.doesNotMatch(h.text, /Profile photo unavailable/);
  assert.doesNotMatch(h.element('button', 'Confirm identity').props.className, /bg-brand/);
});

test('arrival preserves the address and pending decision through a failed confirmation', async t => {
  const data = arrivalDetail('customer');
  data.booking.provider.fullName = 'Example'.repeat(18) + ' Provider';
  data.booking.request.detailedAddress = 'Flat 12, Block A, Example Road';
  const write = Promise.withResolvers();
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config =>
    config.method === 'get' ? data : write.promise);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Your provider has arrived.*Live location sharing has ended/);
  assert.equal(h.element('time').props.dateTime, arrivedAt);
  assert.match(h.text, /Arrived — Completed.*Identity verification — Current step.*Verify your provider/);
  assert.ok(h.text.includes(data.booking.provider.fullName));
  assert.match(h.text, /Profile photo unavailable.*do not confirm their identity or allow work to begin/);
  assert.ok(h.text.includes(data.booking.request.detailedAddress));
  assert.doesNotMatch(h.text, /Show service location on map|Share location|Mock service map/);
  const confirm = h.element('button', 'Confirm identity');
  assert.doesNotMatch(confirm.props.className, /bg-brand/);
  assert.match(h.element('button', 'Report mismatch').props.className, /border-danger text-danger/);
  confirm.props.onClick();
  const first = submitDecision(h);
  await submitDecision(h);
  await h.settle();
  assert.equal(h.calls.filter(call => call.method === 'post').length, 1);
  assert.equal(h.element('button', 'Saving…').props.disabled, true);
  assert.doesNotMatch(h.text, /Identity confirmed/);
  write.reject(httpError(500));
  await first;
  await h.settle();
  assert.match(h.text, /Unable to verify that your update was saved/);
  assert.ok(h.element('button', 'Confirm identity'));
  assert.match(h.text, /Identity verification — Current step/);
});

test('customer mismatch handles a failed write and reconciles a retry without exposing the report', async t => {
  let attempts = 0;
  let decision = null;
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    if (config.method === 'get') return arrivalDetail('customer', decision);
    assert.equal(config.url, `/customer/bookings/${bookingId}/identity`);
    assert.deepEqual(JSON.parse(config.data), { decision: 'MISMATCH', reason: 'Another person', description: 'Private note' });
    if (++attempts === 1) throw httpError(500);
    decision = 'MISMATCH';
    return decisionResponse('customer', decision);
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Fixly verification pending.*Profile photo unavailable/);
  h.element('button', 'Report mismatch').props.onClick();
  h.render();
  assert.equal(h.dialog.open, true);
  assert.equal(h.element('input').props.required, true);
  assert.equal(h.element('textarea').props.maxLength, 1000);
  await submitDecision(h, 'Another person', 'Private note');
  await h.settle();
  assert.match(h.text, /Unable to verify that your update was saved/);
  assert.doesNotMatch(h.text, /private server detail/);
  h.element('button', 'Report mismatch').props.onClick();
  h.render();
  await submitDecision(h, 'Another person', 'Private note');
  await h.settle();
  assert.match(h.text, /Identity Mismatch Reported.*Repair start is blocked/);
  assert.doesNotMatch(h.text, /Private note|Another person/);
  assert.equal(h.element('button', 'Report mismatch'), undefined);
});

test('provider arrival error retains travelling controls until REST reports arrival', async t => {
  let arrived = false;
  const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, config =>
    config.method === 'get' ? arrived ? arrivalDetail('provider') : journeyDetail('provider', true) : Promise.reject(httpError(409)));
  t.after(h.unmount);
  await h.settle();
  h.element('button', "I've Arrived").props.onClick();
  await submitDecision(h);
  await h.settle();
  assert.match(h.text, /This update conflicts with the current booking/);
  assert.match(h.text, /Service map/);
  arrived = true;
  h.socketEvents.get('journey:changed')({ bookingId });
  h.render();
  await h.settle();
  assert.match(h.text, /Provider Arrived/);
  assert.equal(h.element('button', "I've Arrived"), undefined);
});

const repairStartedAt = '2026-11-24T13:02:00.000Z';
const evidence = {
  description: 'Private note about a cracked joint.',
  savedAt: repairStartedAt,
  expiresAt: '2026-11-24T13:07:00.000Z',
  photos: [{ position: 1, url: 'https://example.invalid/signed-photo' }],
};
const repairStartOutcome = {
  replayed: false,
  booking: { id: bookingId, status: 'IN_PROGRESS', startedAt: repairStartedAt,
    request: { id: requestId, status: 'IN_PROGRESS' } },
};

function repairProgressDetail(role) {
  const result = arrivalDetail(role, 'CONFIRMED');
  const { booking } = repairStartOutcome;
  return { booking: { ...result.booking, ...booking, request: { ...result.booking.request, ...booking.request } } };
}

function selectPhotos(h, label, files) {
  const currentTarget = { files, value: 'file picker value' };
  h.control('input', label).props.onChange({ currentTarget });
  assert.equal(currentTarget.value, '');
  h.render();
}
const jpegFile = () => new File(['jpeg fixture'], 'camera.jpg', { type: 'image/jpeg' });
const pngFile = () => new File(['png fixture'], 'gallery.png', { type: 'image/png' });

function setupCamera(h, request = null) {
  let stopped = 0;
  const stream = { getTracks: () => [{ stop: () => { stopped += 1; } }] };
  h.browser.navigator = { mediaDevices: {
    async getUserMedia(constraints) {
      assert.equal(constraints.audio, false);
      assert.equal(constraints.video.facingMode.ideal, 'environment');
      return request ? request() : stream;
    },
  } };
  h.browser.cameraFrame = { videoWidth: 4000, videoHeight: 3000 };
  h.document.createElement = tag => {
    assert.equal(tag, 'canvas');
    return {
      getContext: () => ({ drawImage: (frame, x, y, width, height) => {
        assert.equal(frame, h.browser.cameraFrame);
        assert.deepEqual([x, y, width, height], [0, 0, 1920, 1440]);
      } }),
      toBlob(callback, type) {
        assert.equal(type, 'image/jpeg');
        callback(new Blob(['jpeg fixture'], { type }));
      },
    };
  };
  return { stream, stopped: () => stopped };
}

async function capturePhoto(h) {
  const camera = setupCamera(h);
  h.render();
  await h.element('button', 'Take a photo').props.onClick();
  h.render();
  assert.equal(h.browser.cameraFrame.srcObject, camera.stream);
  const preview = h.control('video', 'Camera preview');
  assert.equal(preview.props.playsInline, true);
  preview.props.onLoadedData();
  h.render();
  h.element('button', 'Capture photo').props.onClick();
  h.render();
  assert.equal(camera.stopped(), 1);
  assert.equal(h.control('video', 'Camera preview'), undefined);
}

const restoredPage = name => Object.assign(new Event(name), { persisted: true });

async function cameraReturn(h) {
  h.document.visibilityState = 'hidden';
  h.document.dispatchEvent(new Event('visibilitychange'));
  h.browser.dispatchEvent(restoredPage('pagehide'));
  h.render();
  h.document.visibilityState = 'visible';
  h.browser.dispatchEvent(restoredPage('pageshow'));
  h.browser.dispatchEvent(new Event('focus'));
  h.document.dispatchEvent(new Event('visibilitychange'));
  h.render();
  await h.settle();
}

test('camera closes on pagehide, discards late permission results and preserves the draft', async t => {
  const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, () => arrivalDetail('provider', 'CONFIRMED'));
  t.after(h.unmount);
  await h.settle();
  const permission = Promise.withResolvers();
  const camera = setupCamera(h, () => permission.promise);
  h.render();
  selectPhotos(h, 'Choose from gallery', [pngFile()]);
  h.element('textarea').props.onChange({ target: { value: 'Existing draft' } });
  h.render();
  const opening = h.element('button', 'Take a photo').props.onClick();
  h.render();
  assert(h.control('video', 'Camera preview'));
  const reads = h.calls.length;
  // Back/forward cache alone triggers a read, even if visibility does not change.
  h.browser.dispatchEvent(restoredPage('pagehide'));
  h.browser.dispatchEvent(restoredPage('pageshow'));
  h.render();
  await h.settle();
  assert.equal(h.calls.length, reads + 1);
  permission.resolve(camera.stream);
  await opening;
  h.render();
  assert.equal(camera.stopped(), 1);
  assert.equal(h.control('video', 'Camera preview'), undefined);
  assert.match(h.text, /gallery.png/);
  assert.equal(h.element('textarea').props.value, 'Existing draft');
  assert.deepEqual(h.actions, []);
});

test('provider validates camera and gallery files, previews and removes photos before Start Job', async t => {
  const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, () => arrivalDetail('provider', 'CONFIRMED'));
  t.after(h.unmount);
  await h.settle();
  assert.equal(h.control('input', 'Take a photo'), undefined);
  assert.equal(h.control('input', 'Choose from gallery').props.multiple, true);
  const submit = () => h.element('form').props.onSubmit({ preventDefault() {} });
  await submit();
  h.render();
  assert.match(h.text, /Add at least one before-repair photo/);
  selectPhotos(h, 'Choose from gallery', [new File(['text'], 'text.txt', { type: 'text/plain' })]);
  assert.match(h.text, /Choose valid JPEG, PNG or WebP photos/);
  selectPhotos(h, 'Choose from gallery', [new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.jpg', { type: 'image/jpeg' })]);
  assert.match(h.text, /5 MB or smaller/);
  selectPhotos(h, 'Choose from gallery', Array.from({ length: 6 }, jpegFile));
  assert.match(h.text, /Choose up to five photos/);
  await capturePhoto(h);
  const preview = h.element('img').props.src;
  assert.match(preview, /^blob:/);
  selectPhotos(h, 'Choose from gallery', [pngFile()]);
  assert.match(h.text, /camera.jpg.*gallery.png/);
  await submit();
  h.render();
  assert.match(h.text, /Enter an initial problem description/);
  h.control('button', 'Remove photo 1').props.onClick();
  h.render();
  assert.doesNotMatch(h.text, /camera.jpg/);
  await assert.rejects(fetch(preview));
  assert(h.calls.every(call => call.method === 'get'));
});

test('provider retries the same evidence with upload progress, then reads persisted evidence after reload', async t => {
  let committed = false;
  let attempts = 0;
  const upload = Promise.withResolvers();
  const keys = [];
  const path = `/provider/bookings/${bookingId}/tracking`;
  const answer = async config => {
    if (config.url.endsWith('/before-repair-evidence')) return { evidence };
    if (config.method === 'get') return committed ? repairProgressDetail('provider') : arrivalDetail('provider', 'CONFIRMED');
    assert.equal(config.url, `/provider/bookings/${bookingId}/start`);
    keys.push(config.headers.get('Idempotency-Key'));
    assert.match(keys.at(-1), /^[0-9a-f-]{36}$/i);
    assert.equal(config.data.get('description'), evidence.description);
    assert.equal(config.data.get('photos').name, 'camera.jpg');
    config.onUploadProgress({ loaded: 1, total: 4 });
    if (++attempts === 1) {
      await upload.promise;
      throw Object.assign(new Error('fixture error'), { response: { status: 503, data: { message: 'Photo upload failed. Retry.' } } });
    }
    committed = true;
    return repairStartOutcome;
  };
  const h = harness('provider', path, answer);
  t.after(h.unmount);
  await h.settle();
  await capturePhoto(h);
  const preview = h.element('img').props.src;
  h.element('textarea').props.onChange({ target: { value: `  ${evidence.description}  ` } });
  h.render();
  const submit = h.element('form').props.onSubmit;
  const first = submit({ preventDefault() {} });
  await submit({ preventDefault() {} });
  await h.settle();
  assert.equal(h.element('progress').props.value, 25);
  assert.equal(h.element('fieldset').props.disabled, true);
  assert.equal(attempts, 1);
  upload.resolve();
  await first;
  await h.settle();
  assert.match(h.text, /Photo upload failed. Retry./);
  assert.equal(h.element('img').props.src, preview);
  await h.element('form').props.onSubmit({ preventDefault() {} });
  await h.settle();
  await h.settle();
  assert.equal(keys[0], keys[1]);
  assert.match(h.text, /Repair — Current step.*Saved before-repair evidence/);
  assert.equal(h.element('time').props.dateTime, repairStartedAt);
  assert.match(h.text, /Private note about a cracked joint/);
  assert.equal(h.element('textarea'), undefined);
  await assert.rejects(fetch(preview));

  h.unmount();
  const reopened = harness('provider', path, answer);
  t.after(reopened.unmount);
  await reopened.settle();
  await reopened.settle();
  assert.equal(reopened.element('img').props.src, evidence.photos[0].url);
  reopened.element('img').props.onError();
  reopened.render();
  reopened.element('button', 'Reload evidence photos').props.onClick();
  reopened.render();
  await reopened.settle();
  assert.equal(reopened.calls.filter(call => call.url.endsWith('/before-repair-evidence')).length, 2);
});

test('customer waits for commencement, then reconciles repair start without requesting private evidence', async t => {
  let committed = false;
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    assert.equal(config.url, `/customer/bookings/${bookingId}`);
    return committed ? repairProgressDetail('customer') : arrivalDetail('customer', 'CONFIRMED');
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Identity confirmed.*Waiting for your provider to start the repair\..*Next.*Repair in progress/);
  assert.equal(h.element('time').props.dateTime, decidedAt);
  assert.match(h.text, /Arrival details.*Reported arrival/);
  assert.doesNotMatch(h.text, /Decision recorded on|Arrived on|Verified by Fixly/);
  assert.match(h.text, /Fixly verification pending/);
  assert.match(h.element('button', 'View provider details').props.className, /underline/);
  assert.match(h.text, /Identity verification — Completed.*Repair — Upcoming/);
  assert.equal(h.element('form'), undefined);
  committed = true;
  h.socketEvents.get('journey:changed')({ bookingId });
  h.render();
  await h.settle();
  assert.match(h.text, /Repair in progress.*Next.*Review service outcome.*Repair — Current step.*Outcome — Upcoming/);
  assert.equal(h.element('time').props.dateTime, repairStartedAt);
  assert.match(h.text, /Arrival details.*Reported arrival/);
  assert.doesNotMatch(h.text, /Arrived on|Your provider has started the repair|Show service location on map/);
  assert.match(h.text, /Fixly verification pending.*View provider details.*Service location/);
  assert.match(h.element('button', 'View provider details').props.className, /underline/);
  assert(h.element('time', new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', hour12: true }).format(new Date(repairStartedAt))));
  assert.doesNotMatch(h.text, /before-repair evidence|Private note/);
});

test('legacy journey repairs display a missing evidence record without offering evidence submission', async t => {
  const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, config =>
    config.url.endsWith('/before-repair-evidence') ? { evidence: null } : repairProgressDetail('provider'));
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /No before-repair evidence was recorded for this repair/);
  assert.equal(h.element('form'), undefined);
});

function outcomeDetail(role, { completed = false, concern = false } = {}) {
  const base = repairProgressDetail(role).booking;
  const status = completed ? 'COMPLETED' : 'IN_PROGRESS';
  return { booking: {
    ...base, status, journeyStage: 'SERVICE_OUTCOME', serviceOutcome: 'UNRESOLVED',
    outcomeReportedAt: new Date(Date.parse(base.startedAt) + 1000).toISOString(),
    completedAt: completed ? new Date(Date.parse(base.startedAt) + 2000).toISOString() : null,
    completionConcernOpen: concern, request: { ...base.request, status },
  } };
}

test('provider validates and retries after-repair evidence and sees both finalized stages on reopen', async t => {
  let reported = false;
  let completed = false;
  const keys = [];
  const privateAfter = { ...evidence, description: 'Private final repair description' };
  const path = `/provider/bookings/${bookingId}/tracking`;
  const answer = config => {
    if (config.url.endsWith('/before-repair-evidence')) return { evidence };
    if (config.url.endsWith('/after-repair-evidence')) return { evidence: privateAfter };
    if (config.method === 'get') return reported ? outcomeDetail('provider', { completed }) : repairProgressDetail('provider');
    assert(config.url.endsWith('/service-outcome'));
    assert.equal(config.data.get('outcome'), 'UNRESOLVED');
    assert.equal(config.data.get('description'), 'Final description');
    assert.equal(config.data.getAll('photos').length, 1);
    keys.push(config.headers.get('Idempotency-Key'));
    config.onUploadProgress({ loaded: 1, total: 2 });
    if (keys.length === 1) throw httpError(503);
    reported = true;
    return { replayed: false, ...outcomeDetail('provider') };
  };
  const h = harness('provider', path, answer);
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Record Service Outcome').props.onClick();
  h.render();
  const submit = () => h.element('form').props.onSubmit({ preventDefault() {} });
  await submit();
  h.render();
  assert.match(h.text, /Add at least one after-repair photo/);
  await capturePhoto(h);
  await submit();
  h.render();
  assert.match(h.text, /Enter a final repair description/);
  h.element('textarea').props.onChange({ target: { value: ' Final description ' } });
  h.render();
  await submit();
  h.render();
  assert.match(h.text, /Select a service outcome/);
  h.element('select').props.onChange({ target: { value: 'UNRESOLVED' } });
  h.render();
  const first = submit();
  h.render();
  assert(h.element('progress'));
  await first;
  await h.settle();
  await h.settle();
  assert(h.element('button', 'Retry Submit Service Outcome'));
  await submit();
  await h.settle();
  await h.settle();
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.match(h.text, /Outcome — Current step/);
  assert.match(h.text, /Reported outcome Unresolved/);
  assert.match(h.text, /Saved before-repair evidence.*Saved after-repair evidence.*Private final repair description/);
  assert.equal(h.element('button', 'Confirm Completion'), undefined);
  completed = true;
  h.socketEvents.get('journey:changed')({ bookingId });
  h.render();
  await h.settle();
  assert(h.element('h2', 'Service completed'));
  h.unmount();
  const reopened = harness('provider', path, answer);
  t.after(reopened.unmount);
  await reopened.settle();
  await reopened.settle();
  assert.match(reopened.text, /Service completed.*Private final repair description/);
  assert.equal(reopened.element('form'), undefined);
});

function checkoutPayment(overrides = {}) {
  return { amount: '1530.50', originalAmount: '1800', status: 'Not Paid', version: 2,
    managed: true, proposal: null, confirmations: [], history: [], ...overrides };
}

test('completed checkout presents revised settlement and an optional independent review', async t => {
  const data = outcomeDetail('customer', { completed: true });
  data.booking.serviceOutcome = 'PARTIALLY_RESOLVED';
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    if (config.url.endsWith('/review')) return { eligible: true, review: null };
    if (!config.url.endsWith('/payment')) return data;
    const warranty = { status: 'AWAITING_PAYMENT', durationDays: 7, coverage: 'WORKMANSHIP_ONLY' };
    if (config.method === 'get') return { payment: checkoutPayment(), warranty };
    assert.deepEqual(JSON.parse(config.data), { action: 'confirm', version: 2, amount: '1530.50' });
    return { payment: checkoutPayment({ version: 3, confirmations: ['CUSTOMER'] }), warranty };
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /Service completed.*Cash payment.*Rate your experience.*Write a review.*Skip for now/);
  assert.equal(h.element('time').props.dateTime, data.booking.completedAt);
  assert.doesNotMatch(h.text, /Repair outcome|Reported outcome|Partially resolved|Are you satisfied/);
  assert.match(h.text, /Cash paymentNot Paid.*PKR 1,530\.50.*7 days · Workmanship only.*Awaiting Payment/);
  assert.doesNotMatch(h.text, /1800|Arrived on|Service location|Your provider|Original accepted bid|Activation:|Remaining:/);
  assert.equal(h.calls.filter(call => call.url.endsWith('/payment')).length, 1);
  await h.element('button', 'Confirm I paid in full').props.onClick();
  await h.settle();
  assert.match(h.text, /Awaiting provider confirmation.*Customer · Confirmed.*Provider · Awaiting confirmation/);
  assert.doesNotMatch(h.text, /Propose a revised amount|Confirm I paid in full/);
  assert.ok(h.element('button', 'Write a review'));
  h.element('button', 'Skip for now').props.onClick();
  h.render();
  assert.doesNotMatch(h.text, /Rate your experience/);
  assert.ok(h.element('summary', 'Report a payment disagreement'));
});

test('a settled booking retains a recorded disagreement and the submitted review', async t => {
  const data = outcomeDetail('customer', { completed: true });
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    if (config.url.endsWith('/review')) return { eligible: false, review: {
      stars: 4, writtenReview: 'Arrived promptly', createdAt: date, photos: [], tags: [],
    } };
    if (config.url.endsWith('/payment')) return { payment: checkoutPayment({
      status: 'Paid', confirmations: ['PROVIDER', 'CUSTOMER'],
      history: [{ version: 3, role: 'CUSTOMER', action: 'dispute', reason: 'Incorrect change' }],
    }) };
    return data;
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /Cash paymentPaid.*Settled amount PKR 1,530\.50.*Customer · Confirmed.*Provider · Confirmed/);
  assert.match(h.text, /Payment history.*Reported disagreement.*Incorrect change/);
  assert.doesNotMatch(h.text, /Confirm I paid|Awaiting confirmation|Propose a revised amount|Report a payment disagreement|Rate your experience/);
  h.element('button', 'View Review').props.onClick();
  await h.settle();
  assert.match(h.text, /Arrived promptly/);
});

test('completed zero settlement requires the remaining confirmation without requesting cash', async t => {
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    if (config.url.endsWith('/review')) return { eligible: false, review: null };
    if (!config.url.endsWith('/payment')) return outcomeDetail('customer', { completed: true });
    if (config.method === 'get') return { payment: checkoutPayment({ amount: '0', confirmations: ['PROVIDER'] }) };
    assert.deepEqual(JSON.parse(config.data), { action: 'confirm', version: 2, amount: '0' });
    return { payment: checkoutPayment({ amount: '0', status: 'Paid', version: 3, confirmations: ['PROVIDER', 'CUSTOMER'] }) };
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /No cash transfer is due.*Customer · Awaiting confirmation.*Provider · Confirmed/);
  assert.doesNotMatch(h.text, /Confirm I paid|Propose a revised amount|Rate your experience/);
  await h.element('button', 'Confirm zero settlement').props.onClick();
  await h.settle();
  assert.match(h.text, /Cash paymentPaid.*Settled amount PKR 0.*Report a payment disagreement/);
  assert.doesNotMatch(h.text, /Confirm zero settlement/);
});

test('an open concern preserves access to zero settlement and disagreements through booking details', async t => {
  const data = outcomeDetail('customer', { concern: true });
  data.booking.serviceOutcome = 'RESOLVED';
  data.booking.provider.administrativelyVerified = true;
  const tracking = harness('customer', `/bookings/${bookingId}/tracking`, () => data);
  await tracking.settle();
  assert.match(tracking.text, /Reported outcome Resolved.*Completion is blocked/);
  assert.doesNotMatch(tracking.text, /Cash payment|PKR|Confirm Completion|Are you satisfied/);
  const path = tracking.element('a', 'Manage payment in booking details').props.to;
  assert.equal(path, `/bookings/${bookingId}`);
  tracking.unmount();
  const h = harness('customer', path, config => {
    if (!config.url.endsWith('/payment')) return data;
    if (config.method === 'get') return { payment: checkoutPayment({ amount: '0', confirmations: ['PROVIDER'] }) };
    assert.deepEqual(JSON.parse(config.data), { action: 'confirm', version: 2, amount: '0' });
    return { payment: checkoutPayment({ amount: '0', status: 'Paid', version: 3, confirmations: ['PROVIDER', 'CUSTOMER'] }) };
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /PKR 0.*No cash transfer is due/);
  assert.doesNotMatch(h.text, /Fixly verification pending|Are you satisfied|Confirm Completion/);
  await h.element('button', 'Confirm zero settlement').props.onClick();
  await h.settle();
  assert.match(h.text, /Cash paymentPaid.*Customer · Confirmed.*Provider · Confirmed.*Report a payment disagreement/);
  assert.doesNotMatch(h.text, /Confirm zero settlement|Propose a revised amount|Service completed/);
});

for (const action of ['accept', 'reject']) {
  test(`checkout can ${action} a provider proposal without confirming payment`, async t => {
    const proposal = { role: 'PROVIDER', amount: '1400', reason: 'Part returned' };
    const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
      if (!config.url.endsWith('/payment')) return outcomeDetail('customer', { completed: true });
      if (config.method === 'get') return { payment: checkoutPayment({ proposal }) };
      assert.deepEqual(JSON.parse(config.data), { action, version: 2 });
      return { payment: checkoutPayment({ version: 3, amount: action === 'accept' ? '1400' : '1530.50' }) };
    });
    t.after(h.unmount);
    await h.settle();
    await h.settle();
    assert.match(h.text, /Provider proposed PKR 1400.*Part returned/);
    assert.doesNotMatch(h.text, /Confirm I paid in full|Propose a revised amount/);
    await h.element('button', action === 'accept' ? 'Accept amount' : 'Reject amount').props.onClick();
    await h.settle();
    assert.match(h.text, action === 'accept' ? /PKR 1,400/ : /PKR 1,530\.50/);
    assert.ok(h.element('button', 'Confirm I paid in full'));
  });
}

test('customer reconciles reported outcome and confirms an unresolved repair without reading evidence', async t => {
  let reported = false;
  let completed = false;
  const path = `/bookings/${bookingId}/tracking`;
  const answer = config => {
    if (config.url.endsWith('/review')) return { eligible: false, review: null };
    if (config.url.endsWith('/payment')) return { payment: checkoutPayment() };
    if (config.method === 'get') {
      assert.equal(config.url, `/customer/bookings/${bookingId}`);
      return reported ? outcomeDetail('customer', { completed }) : repairProgressDetail('customer');
    }
    assert(config.url.endsWith('/confirm-completion'));
    assert.deepEqual(JSON.parse(config.data), {});
    completed = true;
    return { replayed: false, ...outcomeDetail('customer', { completed }) };
  };
  const h = harness('customer', path, answer);
  t.after(h.unmount);
  await h.settle();
  assert.equal(h.element('button', 'Confirm Completion'), undefined);
  reported = true;
  h.socketEvents.get('journey:changed')({ bookingId });
  h.render();
  await h.settle();
  assert.match(h.text, /Outcome — Current step.*Reported outcome Unresolved/);
  assert.doesNotMatch(h.text, /Cash payment|PKR|Warranty|payment disagreement/);
  assert.ok(!h.calls.some(call => call.url.endsWith('/payment')));
  h.element('button', 'Confirm Completion').props.onClick();
  h.render();
  assert.equal(h.dialog.open, true);
  assert.match(h.text, /acknowledges that the service has ended.*partially resolved or unresolved/);
  await h.element('form').props.onSubmit({ preventDefault() {}, currentTarget: { elements: {} } });
  await h.settle();
  assert.equal(h.dialog.open, false);
  assert.deepEqual(h.steps.map(step => text(step.props.children[1])), Array(7).fill('✓'));
  assert.doesNotMatch(h.text, /Reported outcome|Arrived on/);
  assert.match(h.text, /Service completed.*Cash payment/);
  assert.equal(h.element('button', 'Raise a Concern'), undefined);

  h.unmount();
  const reopened = harness('customer', path, answer);
  t.after(reopened.unmount);
  await reopened.settle();
  assert(reopened.element('h2', 'Service completed'));
  assert.equal(reopened.element('form'), undefined);
});

test('customer must give a concern reason and sees completion blocked after refresh', async t => {
  let concern = false;
  const path = `/bookings/${bookingId}/tracking`;
  const answer = config => {
    if (config.method === 'get') return outcomeDetail('customer', { concern });
    assert(config.url.endsWith('/completion-concern'));
    assert.deepEqual(JSON.parse(config.data), { reason: 'Still leaking', description: '' });
    concern = true;
    return { replayed: false, ...outcomeDetail('customer', { concern }) };
  };
  const h = harness('customer', path, answer);
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Raise a Concern').props.onClick();
  h.render();
  assert(h.element('h3', 'Raise a concern about this service?'));
  let validation;
  const reason = { value: ' ', setCustomValidity: value => { validation = value; }, reportValidity() {} };
  const event = { preventDefault() {}, currentTarget: { elements: { reason, description: { value: '' } } } };
  await h.element('form').props.onSubmit(event);
  assert.match(validation, /Enter a reason/);
  assert(h.calls.every(call => call.method === 'get'));
  reason.value = 'Still leaking';
  await h.element('form').props.onSubmit(event);
  await h.settle();
  assert.match(h.text, /Completion is blocked while it is open/);
  assert.equal(h.element('button', 'Confirm Completion'), undefined);
  h.unmount();
  const reopened = harness('customer', path, answer);
  t.after(reopened.unmount);
  await reopened.settle();
  assert.match(reopened.text, /Completion is blocked while it is open/);
  assert.equal(reopened.element('button', 'Raise a Concern'), undefined);
});

for (const after of [false, true]) {
  test(`${after ? 'after' : 'before'}-repair draft and active upload survive repeated booking reconciliation`, async t => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const current = after ? repairProgressDetail('provider') : arrivalDetail('provider', 'CONFIRMED');
    const older = after ? arrivalDetail('provider', 'CONFIRMED') : arrivalDetail('provider');
    const updated = after ? outcomeDetail('provider') : repairProgressDetail('provider');
    let snapshot = current;
    let heldRead;
    let uploadRequest;
    const upload = Promise.withResolvers();
    const h = harness('provider', `/provider/bookings/${bookingId}/tracking`, config => {
      if (config.method === 'post') {
        uploadRequest = config;
        config.onUploadProgress({ loaded: 1, total: 2 });
        return upload.promise;
      }
      if (config.url.endsWith('-repair-evidence')) return { evidence: null };
      if (snapshot instanceof Error) throw snapshot;
      return heldRead?.promise ?? snapshot;
    });
    t.after(h.unmount);
    await h.settle();
    if (after) {
      h.element('button', 'Record Service Outcome').props.onClick();
      h.render();
    }
    const description = 'Unsaved description';
    h.element('textarea').props.onChange({ target: { value: description } });
    if (after) h.element('select').props.onChange({ target: { value: 'RESOLVED' } });
    h.render();
    await capturePhoto(h);
    await cameraReturn(h);
    assert.deepEqual(h.actions, []);
    const label = `${after ? 'After' : 'Before'}-repair preview 1`;
    const preview = h.element('img').props.src;
    async function assertDraft() {
      assert.equal(h.element('img').props.alt, label);
      assert.equal(h.element('img').props.src, preview);
      assert.equal(h.element('textarea').props.value, description);
      if (after) assert.equal(h.element('select').props.value, 'RESOLVED');
      assert.equal(await (await fetch(preview)).text(), 'jpeg fixture');
    }
    async function reconcile(trigger) {
      const reads = h.calls.filter(call => call.url === `/provider/bookings/${bookingId}`).length;
      trigger();
      h.render();
      await h.settle();
      assert.equal(h.calls.filter(call => call.url === `/provider/bookings/${bookingId}`).length, reads + 1);
    }

    heldRead = Promise.withResolvers();
    await reconcile(() => h.document.dispatchEvent(new Event('visibilitychange')));
    assert(h.element('button', 'Refreshing…'));
    await assertDraft();
    heldRead.resolve(current);
    heldRead = null;
    await h.settle();
    await assertDraft();

    snapshot = older;
    await reconcile(() => h.socketEvents.get('journey:changed')({ bookingId }));
    await assertDraft();
    snapshot = httpError(503);
    await reconcile(() => t.mock.timers.tick(15_000));
    assert.match(h.text, /Unable to refresh tracking/);
    await assertDraft();
    snapshot = current;
    await reconcile(() => t.mock.timers.tick(15_000));
    assert.doesNotMatch(h.text, /Unable to refresh tracking/);
    await assertDraft();

    const submission = h.element('form').props.onSubmit({ preventDefault() {} });
    await h.settle();
    const idempotencyKey = uploadRequest.headers.get('Idempotency-Key');
    assert.equal(uploadRequest.data.get('description'), description);
    assert.equal(uploadRequest.data.get('photos').name, 'camera.jpg');
    h.socketEvents.get('connect')();
    await reconcile(() => h.subscriptions.at(-1).callback());
    await assertDraft();
    assert.equal(h.element('progress').props.value, 50);
    assert.equal(h.element('fieldset').props.disabled, true);
    assert.equal(uploadRequest.signal.aborted, false);
    upload.reject(httpError(503));
    await submission;
    await h.settle();
    await h.settle();
    await assertDraft();
    assert(h.element('button', after ? 'Retry Submit Service Outcome' : 'Retry Start Job'));

    await h.element('form').props.onSubmit({ preventDefault() {} });
    assert.equal(uploadRequest.headers.get('Idempotency-Key'), idempotencyKey);
    snapshot = updated;
    await reconcile(() => h.browser.dispatchEvent(new Event('online')));
    assert.equal(h.element('form'), undefined);
    await assert.rejects(fetch(preview));
  });
}

test('customer review draft survives tracking reconciliation and disappears when access is lost', async t => {
  const current = outcomeDetail('customer', { completed: true });
  let snapshot = current;
  const h = harness('customer', `/bookings/${bookingId}/tracking`, config => {
    if (config.url.endsWith('/review')) return { eligible: true, review: null };
    if (snapshot instanceof Error) throw snapshot;
    return snapshot;
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  h.element('button', 'Write a review').props.onClick();
  h.render();
  h.element('input').props.onChange();
  h.element('textarea').props.onChange({ target: { value: 'Unsaved review' } });
  h.render();
  await capturePhoto(h);
  await cameraReturn(h);

  for (snapshot of [outcomeDetail('customer'), current]) {
    h.socketEvents.get('journey:changed')({ bookingId });
    h.render();
    await h.settle();
    assert.equal(h.element('textarea').props.value, 'Unsaved review');
    assert.equal(h.element('input').props.checked, true);
    assert.match(h.text, /camera\.jpg/);
  }
  snapshot = httpError(403);
  h.document.dispatchEvent(new Event('visibilitychange'));
  h.render();
  await h.settle();
  assert.match(h.text, /Your booking access could not be confirmed/);
  assert.equal(h.element('form'), undefined);
});

for (const role of ['customer', 'provider']) {
  test(`${role} can confirm zero settlement from completed booking details`, async t => {
    const path = role === 'provider' ? '/provider/bookings' : '/bookings';
    const other = role === 'provider' ? 'CUSTOMER' : 'PROVIDER';
    const payment = { originalAmount: '1234.56', amount: '0', status: 'Not Paid', version: 3,
      managed: true, history: [], proposal: null, confirmations: [other] };
    const h = harness(role, `${path}/${bookingId}`, config => {
      if (config.url.endsWith('/review')) return { eligible: true, review: null };
      if (!config.url.endsWith('/payment')) return outcomeDetail(role, { completed: true });
      if (config.method === 'get') return { payment };
      assert.deepEqual(JSON.parse(config.data), { action: 'confirm', version: 3, amount: '0' });
      return { paymentSettled: role === 'provider', payment: { ...payment, version: 4, status: 'Paid', confirmations: [other, role.toUpperCase()] } };
    });
    t.after(h.unmount);
    await h.settle();
    await h.settle();
    assert.match(h.text, role === 'customer' ? /Agreed pricePKR 90,071,992,547,409,933\.17.*Final payable amount PKR 0/ : /Agreed price PKR 1,234.56/);
    assert.match(h.text, /Zero settlement. No cash transfer is due/);
    await h.element('button', 'Confirm zero settlement').props.onClick();
    await h.settle();
    assert.match(h.text, role === 'provider' ? /Cash paymentPayment confirmed/ : /Cash paymentPaid/);
    assert.equal(h.element('button', 'Confirm zero settlement'), undefined);
  });
}

for (const role of ['customer', 'provider']) test(role + ' sees emergency context and original estimate through tracking', async t => {
  const path = role === 'customer' ? '/bookings' : '/provider/bookings';
  const { booking } = journeyDetail(role);
  Object.assign(booking.request, { isEmergency: true, emergencyType: 'FLOODING' });
  booking.acceptedBid.etaMinutes = 25;
  const h = harness(role, path, ({ url }) => url === '/' + role + '/bookings' ? page([booking]) : { booking });
  t.after(h.unmount);
  for (const suffix of ['', '/' + bookingId, '/' + bookingId + '/tracking']) {
    if (suffix) { await h.router.navigate(path + suffix); h.render(); }
    await h.settle();
    assert.match(h.text, /Emergency · flooding/);
    if (role === 'provider' && !suffix) continue;
    assert.match(h.text, role === 'provider' && suffix === '/' + bookingId ? /Original arrival estimate 25 minutes/ : /bid time: 25 minutes.*not a live ETA/);
  }
});

test('customer search, counts and status filters include later pages and reset pagination', async t => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ ...summary, id: `40f02ecb-17bf-454d-8d4e-${String(i).padStart(12, '0')}` }));
  const last = { ...summary, status: 'DISPUTED', request: { ...summary.request, serviceArea: 'Rawalpindi' } };
  const h = harness('customer', '/bookings', ({ params }) => params.page === 1 ? page(rows, 1, 21) : page([last], 2, 21));
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /All21Active20Completed0Disputed1/);
  assert.equal(h.element('button', 'Previous').props.disabled, true);
  h.element('button', 'Next').props.onClick();
  h.render();
  assert.equal(h.element('button', 'Next').props.disabled, true);
  h.element('input').props.onChange({ target: { value: ' rawal ' } });
  h.render();
  assert.match(h.text, /All1Active0Completed0Disputed1/);
  assert.match(h.text, /Rawalpindi/);
  h.element('button', 'Clear filters').props.onClick();
  h.render();
  assert.match(h.text, /Page 1 of 2/);
  h.element('select').props.onChange({ target: { value: 'DISPUTED' } });
  h.render();
  assert.match(h.text, /Rawalpindi/);
  assert.doesNotMatch(h.text, /Fixture area/);
  assert.equal(h.calls.length, 2);
});

test('customer booking list rejects partial or duplicate pages without showing stale counts', async t => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ ...summary, id: `40f02ecb-17bf-454d-8d4e-${String(i).padStart(12, '0')}` }));
  let retry = false;
  const h = harness('customer', '/bookings', ({ params }) => params.page === 1
    ? page(rows, 1, 21) : page([retry ? summary : rows[0]], 2, 21));
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Unable to load bookings/);
  assert.doesNotMatch(h.text, /Plumbing|All21/);
  retry = true;
  h.element('button', 'Retry').props.onClick();
  h.render();
  await h.settle();
  assert.match(h.text, /All21/);
});

test('customer booking card distinguishes promised coverage from activation and routes identity checks', async t => {
  const booking = { ...summary, journeyStage: 'ARRIVED', journeyStartedAt: date, arrivedAt: date,
    warranty: { durationDays: 30, status: 'AWAITING_COMPLETION' } };
  const h = harness('customer', '/bookings', () => page([booking]));
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /30-day workmanship warranty · Pending completion/);
  assert.equal(h.element('a', 'Verify provider').props.to, '/bookings/' + bookingId + '/tracking');
  assert.equal(h.element('a', 'Booking details').props.to, '/bookings/' + bookingId);
  assert.equal(h.element('a', 'Submit a complaint').props.to, '/complaints/new?type=BOOKING&id=' + bookingId);
  assert.equal(h.element('a', 'My warranties').props.to, '/warranties');
  assert.equal(h.element('a', 'Chat').props.to, '/messages');
});

test('customer details keep historical terms separate and omit missing warranty and location placeholders', async t => {
  const { booking } = journeyDetail('customer');
  booking.acceptedBid.etaMinutes = 0;
  const h = harness('customer', `/bookings/${bookingId}`, () => ({ booking }));
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Accepted offer details.*Original quote · PKR 90,071,992,547,409,933\.17.*0 minutes/);
  assert.doesNotMatch(h.text, /No warranty|No map pin|Cash payment|No Reviews Yet|Booking status/);
  assert.equal(h.element('a', 'Track service').props.to, `/bookings/${bookingId}/tracking`);
  assert.equal(h.element('a', 'View request attachments').props.to, '/requests?request=' + requestId);
  assert.equal(h.element('details').props.open, undefined);
});

test('customer sees the accepted price separately from the revised cash settlement and warranty', async t => {
  const data = outcomeDetail('customer', { completed: true });
  const h = harness('customer', `/bookings/${bookingId}`, config => {
    if (config.url.endsWith('/review')) return { eligible: false, review: null };
    if (!config.url.endsWith('/payment')) return data;
    return {
      payment: { originalAmount: summary.agreedPrice, amount: '1530.50', status: 'Not Paid', managed: true,
        version: 2, proposal: null, confirmations: [], history: [] },
      warranty: { durationDays: 15, coverage: 'WORKMANSHIP_ONLY', status: 'AWAITING_PAYMENT' },
    };
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /Agreed pricePKR 90,071,992,547,409,933\.17.*15 days · Workmanship only.*Awaiting Payment.*Final payable amount PKR 1,530\.50/);
  assert.doesNotMatch(h.text, /Activation:|Expiry:|Remaining:/);
  assert(h.element('button', 'Confirm I paid PKR 1530.50 in full'));
});

test('account change drops the previous customer booking before a denied read', async t => {
  let denied = false;
  const h = harness('customer', `/bookings/${bookingId}`, () => {
    if (denied) throw httpError(403);
    return journeyDetail('customer');
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Fixture counterpart/);
  denied = true;
  h.ui.store.user = { id: 'other-customer', role: 'CUSTOMER' };
  h.render();
  assert.doesNotMatch(h.text, /Fixture counterpart|Fixture address/);
  await h.settle();
  assert.match(h.text, /access could not be confirmed/);
  assert.doesNotMatch(h.text, /Fixture counterpart|Fixture address/);
});

test('confirmed tracking keeps a saved pin private until the customer opens the static map', async t => {
  const data = journeyDetail('customer');
  Object.assign(data.booking.request, { latitude: 33.7, longitude: 73.05, locationSource: 'MAP_PIN' });
  Object.assign(data.booking.provider, { fullName: 'Test Provider', administrativelyVerified: false });
  const h = harness('customer', `/bookings/${bookingId}/tracking`, () => data);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Track service.*Waiting for your provider to start the journey.*NextOn the way/);
  assert.match(h.text, /Administrative verification pending/);
  assert.doesNotMatch(h.text, /Profile photo unavailable|Mock service map|Service map|Start Sharing|No map pin/);
  assert.equal(h.steps.filter(step => step.props['aria-current']).length, 1);
  h.element('button', 'Show service location on map').props.onClick();
  h.render();
  assert.equal(h.element('div', 'Mock service map').props.point.source, 'MAP_PIN');
  assert.equal(h.element('button', 'Confirm identity'), undefined);
});

test('legacy confirmation and identity mismatch do not promise a normal journey', async t => {
  const path = `/bookings/${bookingId}/tracking`;
  const legacy = harness('customer', path, () => confirmedDetail('customer'));
  await legacy.settle();
  assert.match(legacy.text, /Travel tracking is unavailable/);
  assert.doesNotMatch(legacy.text, /Waiting for your provider to start the journey/);
  legacy.unmount();
  const blocked = harness('customer', path, () => arrivalDetail('customer', 'MISMATCH'));
  t.after(blocked.unmount);
  await blocked.settle();
  assert.match(blocked.text, /Progress paused.*Identity verification — Recorded.*Repair — Unavailable/);
  assert.equal(blocked.steps.some(step => step.props['aria-current']), false);
});

test('provider prioritizes receipt, requires explicit confirmation and uses the current amount and version', async t => {
  const payment = checkoutPayment({ amount: '5000', originalAmount: '5200', confirmations: ['CUSTOMER'] });
  const h = harness('provider', '/provider/bookings/' + bookingId, config => {
    if (!config.url.endsWith('/payment')) return outcomeDetail('provider', { completed: true });
    if (config.method === 'get') return { payment };
    assert.deepEqual(JSON.parse(config.data), { action: 'confirm', amount: '5000', version: 2 });
    return { paymentSettled: true, payment: { ...payment, version: 3, status: 'Paid', confirmations: ['CUSTOMER', 'PROVIDER'] } };
  });
  t.after(h.unmount);
  await h.settle(); await h.settle();
  assert.match(h.text, /Completed [0-9]{1,2} [A-Z][a-z]{2} [0-9]{4}, [0-9]{1,2}:[0-9]{2} [ap]m/);
  assert.match(h.text, /Confirmation required.*PKR 5,000.*Agreed price PKR 5,200.*Confirm cash received.*View service journey/);
  h.element('button', 'Confirm cash received').props.onClick(); h.render();
  assert.match(h.text, /Have you received PKR 5,000 in full/);
  h.element('button', 'Cancel').props.onClick(); h.render();
  assert.equal(h.calls.filter(c => c.method === 'post').length, 0);
  h.element('button', 'Confirm cash received').props.onClick(); h.render();
  await h.element('button', 'Yes, I received the cash').props.onClick(); await h.settle();
  assert.match(h.text, /Payment confirmed/);
  assert.equal(h.element('button', 'Confirm cash received'), undefined);
});

test('provider shows one warranty and one unchanged amount, tracks confirmations, proposals and open disputes', async t => {
  for (const [fields, open, expected] of [
    [{}, false, /Confirmation pending.*Confirm cash received.*Propose a revised amount/],
    [{ confirmations: ['PROVIDER'] }, false, /Awaiting customer confirmation/],
    [{ proposal: { role: 'CUSTOMER', amount: '1400', reason: 'Adjustment' } }, false, /Review proposed amount.*PKR 1,400.*Accept amountReject amount/],
    [{ proposal: { role: 'PROVIDER', amount: '1400', reason: 'Adjustment' } }, false, /Awaiting customer response/],
    [{ confirmations: ['CUSTOMER', 'PROVIDER'], status: 'Paid' }, true, /Payment disagreement open/],
    [{ confirmations: ['CUSTOMER', 'PROVIDER'], status: 'Paid' }, false, /Payment confirmed/],
    [{ managed: false }, false, /Historical payment record/],
  ]) {
    const h = harness('provider', '/provider/bookings/' + bookingId, config => config.url.endsWith('/payment')
      ? { payment: checkoutPayment({ amount: '1800.00', ...fields }), paymentConcernOpen: open, paymentSettled: !open && fields.status === "Paid",
        warranty: { durationDays: 0, status: 'NOT_OFFERED' } } : outcomeDetail('provider', { completed: true }));
    t.after(h.unmount);
    await h.settle(); await h.settle();
    assert.match(h.text, expected);
    assert.equal(h.text.match(/PKR 1,800/g)?.length, 1);
    assert.equal(h.text.match(/No warranty/g)?.length, 1);
    assert.doesNotMatch(h.text, /Booking summary|View agreed price|Agreed price/);
    if (open) assert.doesNotMatch(h.text, /Payment confirmed/);
    if (Object.keys(fields).length) assert.equal(h.element('button', 'Confirm cash received'), undefined);
    h.unmount();
  }
});

test('provider details keep identity mismatch visible without offering a job start', async t => {
  const h = harness('provider', '/provider/bookings/' + bookingId, () => arrivalDetail('provider', 'MISMATCH'));
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Identity mismatch reported.*Continue tracking/);
  assert.doesNotMatch(h.text, /Start job|Start journey|Cash payment/i);
});

test('provider tabs count across pages, reset pagination and keep disputes out of cancelled', async t => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    ...summary, id: '40f02ecb-17bf-454d-8d4e-' + String(i).padStart(12, '0'),
  }));
  const later = [
    { ...summary, status: 'IN_PROGRESS', startedAt: date },
    { ...summary, id: bidId, status: 'DISPUTED' },
    { ...summary, id: requestId, status: 'COMPLETED', completedAt: date },
  ];
  const h = harness('provider', '/provider/bookings', ({ params }) =>
    params.page === 1 ? page(rows, 1, 23) : page(later, 2, 23));
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /All23Active21Completed1Cancelled0/);
  const click = label => { h.element('button', label).props.onClick(); h.render(); };
  click('Next');
  assert.match(h.text, /Disputed.*Page 2 of 2/);
  click('Active21');
  assert.match(h.text, /Page 1 of 2/);
  click('Next');
  assert.match(h.text, /In progress.*Record service outcome/);
  assert.doesNotMatch(h.text, /Disputed|Cash payment/);
  click('Completed1');
  assert.match(h.text, /PlumbingCompleted/);
  assert.doesNotMatch(h.text, /Next|Cash payment/);
  click('Cancelled0');
  assert.match(h.text, /No cancelled bookings/);
  assert.doesNotMatch(h.text, /Next|Previous|Disputed/);
  assert.equal(h.calls.length, 2);
});

test('provider cards require settlement and both confirmations and never submit cash actions', async t => {
  const both = ['CUSTOMER', 'PROVIDER'];
  for (const [confirmations, settled, open, expected] of [
    [[], false, false, 'Review cash payment'],
    [['CUSTOMER'], false, false, 'Cash confirmation required'],
    [['PROVIDER'], false, false, 'Awaiting customer confirmation'],
    [both, false, false, 'Confirmation pending'],
    [both, true, true, 'Payment disagreement open'],
    [both, true, false, 'Payment confirmed'],
  ]) {
    const { booking } = outcomeDetail('provider', { completed: true });
    booking.agreedPrice = '5000.00';
    booking.warranty = { status: 'NOT_OFFERED', durationDays: 0 };
    const h = harness('provider', '/provider/bookings', config => config.url.endsWith('/payment')
      ? { paymentSettled: settled, paymentConcernOpen: open,
        payment: checkoutPayment({ confirmations, status: confirmations.length === 2 ? 'Paid' : 'Not Paid' }) }
      : page([booking]));
    t.after(h.unmount);
    await h.settle();
    await h.settle();
    assert.match(h.text, /PKR 5,000/);
    assert.ok(h.text.includes(expected));
    assert.doesNotMatch(h.text, /Confirm cash received|Warranty|0 days|Next|Previous/);
    const review = open || !confirmations.includes('PROVIDER');
    assert.equal(h.element('a', review ? 'Review payment' : 'View booking').props.to,
      '/provider/bookings/' + booking.id + (review ? '#payable-amount' : ''));
    assert.equal(Boolean(h.element('p', expected)), review);
    assert.ok(h.calls.every(call => call.method === 'get'));
  }
});

test('provider list routes to the current service stage without exposing private details', async t => {
  for (const [data, stage, action] of [
    [journeyDetail('provider', true), 'On the way', 'Report arrival'],
    [arrivalDetail('provider'), 'Awaiting identity check', 'Track service'],
    [arrivalDetail('provider', 'CONFIRMED'), 'Identity confirmed', 'Record repair evidence'],
    [arrivalDetail('provider', 'MISMATCH'), 'Identity mismatch reported', 'Track service'],
    [repairProgressDetail('provider'), 'In progress', 'Record service outcome'],
    [outcomeDetail('provider'), 'Awaiting customer review', 'Track service'],
  ]) {
    const h = harness('provider', '/provider/bookings', config => config.url.endsWith('/payment')
      ? { payment: checkoutPayment({ confirmations: ['PROVIDER'] }) } : page([data.booking]));
    t.after(h.unmount);
    await h.settle();
    await h.settle();
    assert.ok(h.text.includes(stage), stage);
    assert.equal(h.element('a', action).props.to, '/provider/bookings/' + bookingId + '/tracking');
    assert.doesNotMatch(h.text, /Fixture address|Replace the seal|minutes|private-phone/);
    assert.ok(h.calls.every(call => call.method === 'get'));
  }
});

test('provider list distinguishes proposals, zero settlements and historical payments', async t => {
  for (const [fields, expected, review] of [
    [{ proposal: { role: 'CUSTOMER' } }, 'Review proposed amount', true],
    [{ proposal: { role: 'PROVIDER' } }, 'Awaiting customer response', false],
    [{ amount: '0', confirmations: ['CUSTOMER'] }, 'Zero settlement confirmation required', true],
    [{ managed: false }, 'Historical payment record', false],
  ]) {
    const h = harness('provider', '/provider/bookings', config => config.url.endsWith('/payment')
      ? { payment: checkoutPayment(fields) } : page([outcomeDetail('provider', { completed: true }).booking]));
    t.after(h.unmount);
    await h.settle();
    await h.settle();
    assert.ok(h.text.includes(expected));
    assert.equal(Boolean(h.element('a', 'Review payment')), review);
  }
});

test('completed provider journey groups read-only photos and links to payment without revealing the destination', async t => {
  const data = outcomeDetail('provider', { completed: true });
  const photos = [1, 2, 3].map(position => ({ position, url: 'https://example.invalid/signed-' + position }));
  const h = harness('provider', '/provider/bookings/' + bookingId + '/tracking', config => {
    if (config.url.endsWith('-repair-evidence')) return { evidence: { ...evidence, photos } };
    if (config.url.endsWith('/payment')) return { payment: checkoutPayment({ confirmations: ['CUSTOMER'] }), paymentSettled: false };
    return data;
  });
  t.after(h.unmount);
  await h.settle();
  await h.settle();
  assert.match(h.text, /Service journey.*Service completed.*Repair outcomeUnresolved.*Before repair.*After repair/);
  assert.match(h.text, /Final payable amountPKR 1,530.50Cash confirmation required/);
  assert.doesNotMatch(h.text, /Booking reference|Fixture address|Service destination|map pin|Payment history|Confirm cash received|Warranty/);
  assert.equal(h.element('a', 'Review payment').props.to, '/provider/bookings/' + bookingId + '#cash-payment');
  assert.equal(h.element('form'), undefined);
  assert.equal(h.calls.filter(call => call.url.endsWith('-repair-evidence')).length, 2);
  assert.equal(h.calls.filter(call => call.url.endsWith('/payment')).length, 1);
  assert.ok(h.calls.every(call => call.method === 'get'));
});

test('completed provider journey reports settlement independently and omits missing evidence', async t => {
  for (const [fields, settled, open, expected, review] of [
    [{ confirmations: ['PROVIDER'] }, false, false, 'Awaiting customer confirmation', false],
    [{ confirmations: ['PROVIDER', 'CUSTOMER'], status: 'Paid' }, true, false, 'Payment confirmed', false],
    [{ confirmations: ['PROVIDER', 'CUSTOMER'], status: 'Paid' }, false, false, 'Confirmation pending', false],
    [{ confirmations: ['PROVIDER', 'CUSTOMER'], status: 'Paid' }, true, true, 'Payment disagreement open', true],
    [{ proposal: { role: 'CUSTOMER' } }, false, false, 'Review proposed amount', true],
    [{ proposal: { role: 'PROVIDER' } }, false, false, 'Awaiting customer response', false],
    [{ amount: '0' }, false, false, 'Confirm zero settlement', true],
  ]) {
    const h = harness('provider', '/provider/bookings/' + bookingId + '/tracking', config => {
      if (config.url.endsWith('-repair-evidence')) return { evidence: null };
      if (config.url.endsWith('/payment')) return { payment: checkoutPayment(fields), paymentSettled: settled, paymentConcernOpen: open };
      return outcomeDetail('provider', { completed: true });
    });
    t.after(h.unmount);
    await h.settle();
    await h.settle();
    assert.ok(h.text.includes(expected), expected);
    assert.equal(Boolean(h.element('a', 'Review payment')), review);
    assert.doesNotMatch(h.text, /Before repair|After repair|No .*evidence|Payment history/);
    assert.equal(h.element('form'), undefined);
  }
});
