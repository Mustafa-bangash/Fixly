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
    export const useEffect = (...args) => globalThis.bookingUI.useEffect(...args);`),
  'react-redux': url(`export const useSelector = select => select(globalThis.bookingUI.store);
    export const useDispatch = () => globalThis.bookingUI.dispatch;`),
  'react-router-dom': url(`export const Link = 'a'; export const useParams = () => globalThis.bookingUI.params;
    export { generatePath } from ${JSON.stringify(import.meta.resolve('react-router-dom'))};`),
  '../../api/bookingApi.js': bookingApi,
  '../../api/providerRequestApi.js': requestApi,
  '../../utils/customerRequests.js': dates,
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
  request: { category: { name: 'Plumbing' }, serviceArea: 'Fixture area' },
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
    effects.forEach(effect => effect());
  }
  render();
  return {
    calls, actions, render, ui, router,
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
    assert.equal(h.text.includes('Fixture address'), role === 'customer');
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
