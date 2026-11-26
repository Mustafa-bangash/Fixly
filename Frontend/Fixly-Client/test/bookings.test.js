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

const mocks = {
  react: url(`export const useState = (...args) => globalThis.bookingUI.useState(...args);
    export const useRef = (...args) => globalThis.bookingUI.useRef(...args);
    export const useEffect = (...args) => globalThis.bookingUI.useEffect(...args);`),
  'react-redux': url(`export const useSelector = select => select(globalThis.bookingUI.store);
    export const useDispatch = () => globalThis.bookingUI.dispatch;`),
  'react-router-dom': url(`export const Link = 'a'; export const useParams = () => globalThis.bookingUI.params;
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

let source = await read('../src/pages/bookings/BookingsPage.jsx');
for (const [specifier, target] of Object.entries(mocks)) {
  source = source.replace(`'${specifier}'`, JSON.stringify(target));
}
const { code } = await transformWithOxc(source, 'BookingsPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Page } = await import(url(code.replace(/from (["'])react\/jsx-runtime\1/g,
  `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));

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

function expand(node) {
  if (Array.isArray(node)) return node.map(expand);
  if (!node?.props) return node;
  if (typeof node.type === 'function') return expand(node.type(node.props));
  return { ...node, props: { ...node.props, children: expand(node.props.children) } };
}

function harness(role, path, answer) {
  const listPath = role === 'customer' ? ROUTES.customerBookings : ROUTES.providerBookings;
  const router = createMemoryRouter([{ path: listPath }, { path: `${listPath}/:bookingId` }], { initialEntries: [path] });
  let slots = [], effects, cursor, tree, key;
  const calls = [], actions = [];
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  api.defaults.adapter = async config => {
    calls.push(config);
    return { data: await answer(config), status: 200, headers: {}, config };
  };
  function reset() {
    slots.forEach(slot => slot?.cleanup?.());
    slots = [];
  }
  const ui = {
    store: { user: { id: 'account', role: role.toUpperCase() } },
    dispatch: action => actions.push(action),
    useRef(initial) { return slots[cursor++] ||= { current: initial }; },
    useState(initial) {
      const scope = slots, i = cursor++;
      if (!(i in scope)) scope[i] = initial;
      return [scope[i], next => { scope[i] = typeof next === 'function' ? next(scope[i]) : next; }];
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
    ui.params = router.state.matches.at(-1).params;
    const wrapper = Page({ role });
    if (wrapper?.key !== key) reset();
    key = wrapper?.key;
    cursor = 0;
    effects = [];
    tree = expand(wrapper);
    const dialogRef = find(tree, node => node.type === 'dialog')?.props.ref;
    if (dialogRef) dialogRef.current = dialog;
    effects.forEach(effect => effect());
  }
  render();
  return {
    calls, actions, render, ui, router, dialog,
    unmount() { reset(); router.dispose(); },
    async settle() { await flush(); render(); },
    get text() { return text(tree); },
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
    assert.match(h.text, /Booking statusConfirmed/);
    const path = h.element('a', 'View Booking').props.to;
    assert.equal(path, `${listPath}/${bookingId}`);
    await h.router.navigate(path);
    h.render();
    assert.match(h.text, /Loading booking details/);
    await h.settle();
    assert.equal(h.calls[1].url, `${endpoint}/${bookingId}`);
    assert.match(h.text, /Booking statusCompleted.*Fixture counterpart.*Started on.*Completed on.*Replace the seal/);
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
  assert.deepEqual(h.calls.at(-1).params, { page: 1, status: 'DISPUTED' });
  assert.match(h.text, /No bookings match this status/);
  const empty = harness('provider', '/provider/bookings', () => page([], 1, 0));
  t.after(empty.unmount);
  await empty.settle();
  assert.match(empty.text, /You have no confirmed bookings yet/);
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
  assert.match(h.text, /You have no confirmed bookings/);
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

test('an eligible provider confirms Start Job once and sees the server start time before the refresh finishes', async t => {
  const response = Promise.withResolvers();
  const refresh = Promise.withResolvers();
  let reads = 0;
  const h = harness('provider', `/provider/bookings/${bookingId}`, config =>
    config.method === 'post' ? response.promise : ++reads === 1 ? confirmedDetail('provider') : refresh.promise);
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Start Job').props.onClick();
  assert.equal(h.dialog.open, true);
  assert.match(h.text, /The booking will move to In progress/);
  assert.equal(h.calls.length, 1);
  h.element('button', 'Go Back').props.onClick();
  assert.equal(h.dialog.open, false);
  h.element('button', 'Start Job').props.onClick();
  const confirm = h.element('button', 'Confirm Start').props.onClick;
  const request = confirm();
  await confirm();
  h.render();
  assert.equal(h.element('button', 'Starting…').props.disabled, true);
  assert.equal(h.element('button', 'Go Back').props.disabled, true);
  let prevented = false;
  h.element('dialog').props.onCancel({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.match(h.text, /Booking statusConfirmed/);
  assert.doesNotMatch(h.text, /Job started\./);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].url, `/provider/bookings/${bookingId}/start`);
  assert.deepEqual(JSON.parse(h.calls[1].data), {});
  assert.equal(h.calls[1].withCredentials, true);
  response.resolve(startOutcome);
  await request;
  await h.settle();
  assert.match(h.text, /Job started\..*Booking statusIn progress/);
  assert(h.text.includes(new Date(actualStart).toLocaleString()));
  assert.equal(h.element('button', 'Start Job'), undefined);
  assert.equal(h.calls[2].method, 'get');
  refresh.resolve(startedDetail('provider'));
  await h.settle();
  assert.match(h.text, /Booking statusIn progress/);
});

test('customers never see Start Job and see the authoritative status and timestamp on reopen', async t => {
  let started = false;
  const url = `/bookings/${bookingId}`;
  const answer = () => started ? startedDetail('customer') : confirmedDetail('customer');
  const h = harness('customer', url, answer);
  t.after(h.unmount);
  await h.settle();
  assert.match(h.text, /Booking statusConfirmed/);
  assert.equal(h.element('button', 'Start Job'), undefined);
  started = true;
  const refreshed = harness('customer', url, answer);
  t.after(refreshed.unmount);
  await refreshed.settle();
  assert.match(refreshed.text, /Booking statusIn progress/);
  assert(refreshed.text.includes(new Date(actualStart).toLocaleString()));
  assert.equal(refreshed.element('button', 'Start Job'), undefined);
});

test('network failure preserves confirmed state and stale Start Job refreshes from the server', async t => {
  let reads = 0, writes = 0;
  const h = harness('provider', `/provider/bookings/${bookingId}`, async config => {
    if (config.method === 'get') return ++reads === 1 ? confirmedDetail('provider') : startedDetail('provider');
    if (++writes === 1) throw new Error('private connection details');
    throw httpError(409);
  });
  t.after(h.unmount);
  await h.settle();
  for (const status of ['Confirmed', 'In progress']) {
    h.element('button', 'Start Job').props.onClick();
    await h.element('button', 'Confirm Start').props.onClick();
    await h.settle();
    await h.settle();
    assert(h.text.includes(`Booking status${status}`));
    assert.doesNotMatch(h.text, /Job started\.|private connection details/);
  }
  assert.match(h.text, /Check the refreshed booking status/);
  assert.equal(h.calls.filter(call => call.method === 'get').length, 2);
  assert.equal(h.element('button', 'Start Job'), undefined);
});

test('a provider losing authorization on Start Job sees the session error and no stale booking', async t => {
  const h = harness('provider', `/provider/bookings/${bookingId}`, async config => {
    if (config.method === 'post') throw httpError(401);
    return confirmedDetail('provider');
  });
  t.after(h.unmount);
  await h.settle();
  h.element('button', 'Start Job').props.onClick();
  await h.element('button', 'Confirm Start').props.onClick();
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
  assert.match(h.text, /Service destination.*Fixture address.*Fixture park/);
  assert.doesNotMatch(h.text, /Mock service map/);
  h.element('button', 'Show service location on map').props.onClick();
  h.render();
  assert.deepEqual(h.element('div', 'Mock service map').props.point, {
    latitude: 33.7, longitude: 73.05, source: 'GPS', confirmed: true,
  });
});
