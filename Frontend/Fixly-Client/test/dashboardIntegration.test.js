import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const apiUrl = url((await read('../src/api/axiosInstance.js')).replace("'axios'", JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const repairApiUrl = url((await read('../src/api/repairRequestApi.js')).replace('"./axiosInstance.js"', JSON.stringify(apiUrl)));
const utilsUrl = url((await read('../src/utils/customerRequests.js')).replace("'../api/repairRequestApi.js'", JSON.stringify(repairApiUrl)));
const { latestActiveRequest, requestDate } = await import(utilsUrl);
const hooks = url('export const useState=v=>globalThis.dashboardUI.useState(v);export const useEffect=(fn,deps)=>globalThis.dashboardUI.useEffect(fn,deps);');
const redux = url('export const useSelector=fn=>fn({auth:{user:globalThis.dashboardUI.user}});export const useDispatch=()=>globalThis.dashboardUI.dispatch;');
const router = url("export const Link='a';export const useNavigate=()=>globalThis.dashboardUI.navigate;");
const auth = url("export const selectCurrentUser=s=>s.auth.user;export const restoreSession=()=>({type:'restoreSession'});");
const source = await read('../src/pages/customer/CustomerDashboardPage.jsx');
let code = source;
for (const [specifier, target] of Object.entries({ react: hooks, 'react-redux': redux, 'react-router-dom': router, '../../store/authSlice.js': auth, '../../api/repairRequestApi.js': repairApiUrl, '../../utils/customerRequests.js': utilsUrl, '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js'), '../../utils/serviceCategories.js': import.meta.resolve('../src/utils/serviceCategories.js') })) code = code.replace(`'${specifier}'`, JSON.stringify(target));
const transformed = await transformWithOxc(code, 'CustomerDashboardPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Dashboard } = await import(url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
const rawText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(rawText).join(' ') : node?.props ? rawText(node.props.children) : '';
const text = node => rawText(node).replace(/\s+/g, ' ').trim();
function all(node, predicate) { if (Array.isArray(node)) return node.flatMap(child => all(child, predicate)); if (!node || typeof node !== 'object') return []; return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)]; }
const activeCard = tree => all(all(tree, node => node.type === 'aside')[0], node => node.props?.className === 'rounded-xl border border-line bg-white p-5 shadow-2xs')[0];
const viewLink = tree => all(activeCard(tree), node => node.type === 'a' && text(node) === 'View Offers')[0];
const shape = node => all(node, () => true).map(node => [node.type, node.props.className || '']);
const row = (id = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45', status = 'OPEN', submittedAt = '2026-10-27T20:15:32.112Z') => ({ id, status, submittedAt, createdAt: '2026-10-27T20:11:32.771Z', biddingDeadline: '2020-01-01T00:00:00Z', category: { id: 'category', name: 'Carpenter', description: null }, description: 'Repair a wooden door', serviceArea: 'Islamabad', isEmergency: false, bidCount: 0, mediaCount: 1, photoCount: 1, videoCount: 0 });
const page = (requests, number = 1, total = requests.length) => ({ requests, pagination: { page: number, limit: 100, total, totalPages: Math.ceil(total / 100) } });
const failure = status => Object.assign(new Error('private server detail'), { response: { status } });
function harness(answer = async () => page([])) {
  let cursor = 0, tree, effects = [];
  const slots = [], calls = [], actions = [], navigation = [];
  api.defaults.adapter = async config => {
    calls.push(config);
    const data = config.url === '/repair-requests/categories' ? { categories: [{ id: 'category', name: 'Carpenter', description: 'Doors and furniture' }] } : await answer(config);
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
  const ui = { user: { id: 'customer-1', role: 'CUSTOMER', fullName: 'Customer' }, dispatch: action => actions.push(action), navigate: (...args) => navigation.push(args),
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }]; },
    useEffect(callback, deps) { const index = cursor++; const old = slots[index]; if (!old || deps.some((value, i) => value !== old.deps[i])) { old?.cleanup?.(); const effect = { deps }; slots[index] = effect; effects.push(() => { effect.cleanup = callback(); }); } },
  };
  function render() { cursor = 0; effects = []; globalThis.dashboardUI = ui; tree = Dashboard(); effects.forEach(run => run()); return tree; }
  render();
  return { calls, actions, navigation, ui, render, get tree() { return tree; }, async settle() { await new Promise(resolve => setTimeout(resolve, 0)); render(); }, unmount() { slots.forEach(slot => slot?.cleanup?.()); } };
}

test('dashboard card displays real category, effective status, zero bids and submission date without a UUID', async () => {
  const request = row(); const h = harness(async () => page([request]));
  assert.match(text(activeCard(h.tree)), /Loading requests/); await h.settle();
  const card = text(activeCard(h.tree));
  for (const value of ['Carpenter', 'Bidding Closed', '0 bids received', requestDate(request.submittedAt)]) assert.ok(card.includes(value), value);
  for (const fake of [request.id, 'FX-', 'AC Cooling', '3 service providers']) assert.equal(card.includes(fake), false);
  const call = h.calls.find(call => call.url === '/repair-requests'); assert.equal(call.withCredentials, true); assert.deepEqual(call.params, { page: 1, limit: 100 });
  assert.equal(viewLink(h.tree).props.state.requestId, request.id); assert.equal(viewLink(h.tree).props.to, '/requests'); h.unmount();
});
test('most recent submitted active request wins independently of creation order', async () => {
  const older = { ...row('older', 'IN_PROGRESS', '2026-10-25T00:00:00Z'), createdAt: '2026-10-28T00:00:00Z' };
  const newest = { ...row('newest', 'CONFIRMED', '2026-10-27T00:00:00Z'), category: { name: 'Plumbing' }, bidCount: 4 };
  const h = harness(async () => page([older, newest])); await h.settle();
  assert.equal(viewLink(h.tree).props.state.requestId, 'newest'); assert.match(text(activeCard(h.tree)), /Plumbing/); assert.match(text(activeCard(h.tree)), /4 bids received/); h.unmount();
});
test('identical timestamps use deterministic descending ID and do not mutate input', () => {
  const a = row('a'), b = row('b'); const requests = [a, b];
  assert.equal(latestActiveRequest(requests), b); assert.equal(latestActiveRequest([b, a]), b); assert.deepEqual(requests, [a, b]);
});
test('all four active statuses are eligible; drafts and closed statuses never win', () => {
  for (const status of ['OPEN', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS']) {
    const active = row('active', status); const excluded = ['DRAFT', 'COMPLETED', 'CANCELLED', 'EXPIRED'].map(status => row(status, status, '2099-01-01T00:00:00Z'));
    assert.equal(latestActiveRequest([...excluded, active]), active); assert.equal(latestActiveRequest(excluded), null);
  }
});
test('missing or invalid submission timestamps do not invent dates or supersede valid timestamps', async () => {
  assert.equal(latestActiveRequest([row('missing', 'OPEN', null), row('dated')]).id, 'dated');
  assert.equal(latestActiveRequest([row('invalid', 'OPEN', 'bad'), row('dated')]).id, 'dated');
  const h = harness(async () => page([row('missing', 'OPEN', null)])); await h.settle();
  assert.equal(text(activeCard(h.tree)).includes('Submitted:'), false); assert.equal(text(activeCard(h.tree)).includes('Invalid Date'), false); h.unmount();
});
test('past bidding deadline does not change the persisted OPEN status', async () => {
  const request = row();
  const h = harness(async () => page([request]));
  await h.settle();
  assert.match(text(activeCard(h.tree)), /Bidding Closed/);
  assert.equal(request.status, 'OPEN');
  h.unmount();
});
test('empty list and closed-only list keep the existing card and normal requests navigation', async () => {
  for (const requests of [[], [row('closed', 'COMPLETED')]]) {
    const h = harness(async () => page(requests)); const initialShape = shape(activeCard(h.tree)); await h.settle();
    assert.match(text(activeCard(h.tree)), /No active requests/); assert.equal(viewLink(h.tree).props.state, undefined); assert.equal(viewLink(h.tree).props.to, '/requests'); assert.deepEqual(shape(activeCard(h.tree)), initialShape); h.unmount();
  }
});
test('API network failure shows safe error in existing text and does not clear authentication', async () => {
  const h = harness(async () => { throw new Error('private server detail'); }); await h.settle();
  assert.match(text(activeCard(h.tree)), /Unable to load requests/); assert.equal(text(h.tree).includes('private server detail'), false); assert.deepEqual(h.actions, []); assert.equal(viewLink(h.tree).props.state, undefined); h.unmount();
});
test('401 delegates session handling to existing restoration; forbidden role does not show sample data', async () => {
  for (const status of [401, 403]) {
    const h = harness(async () => { throw failure(status); }); await h.settle();
    assert.match(text(activeCard(h.tree)), status === 401 ? /session has expired/ : /customer accounts only/);
    assert.equal(h.actions.length, status === 401 ? 1 : 0); assert.equal(viewLink(h.tree).props.state, undefined); h.unmount();
  }
});
test('selection considers all pages, including the newest submitted request on page two', async () => {
  const first = Array.from({ length: 100 }, (_, i) => row(`old-${i}`, 'OPEN', '2025-01-01T00:00:00Z'));
  const h = harness(async config => config.params.page === 1 ? page(first, 1, 101) : page([row('page-two', 'OPEN', '2026-10-28T00:00:00Z')], 2, 101));
  await h.settle(); assert.equal(h.calls.filter(call => call.url === '/repair-requests').length, 2); assert.equal(viewLink(h.tree).props.state.requestId, 'page-two'); h.unmount();
});
test('partial pagination failure never displays an incomplete or stale active request', async () => {
  const h = harness(async config => { if (config.params.page === 2) throw failure(500); return page(Array.from({ length: 100 }, (_, i) => row(`first-${i}`)), 1, 101); });
  await h.settle(); assert.match(text(activeCard(h.tree)), /Unable to load requests/); assert.equal(viewLink(h.tree).props.state, undefined); h.unmount();
});
test('account changes hide the previous customer card immediately and ignore cancelled responses', async () => {
  let finish;
  const h = harness(() => new Promise(resolve => { finish = resolve; })); await h.settle();
  const firstFinish = finish;
  h.ui.user = { id: 'customer-2', role: 'CUSTOMER' }; h.render();
  assert.match(text(activeCard(h.tree)), /Loading requests/);
  finish(page([{ ...row('new-owner'), category: { name: 'Painter' } }]));
  firstFinish(page([{ ...row('old-owner'), category: { name: 'Plumbing' } }])); await h.settle();
  assert.match(text(activeCard(h.tree)), /Painter/); assert.equal(viewLink(h.tree).props.state.requestId, 'new-owner'); assert.equal(h.calls.find(call => call.url === '/repair-requests').signal.aborted, true); h.unmount();
});
test('original dashboard card hierarchy, icons, labels, styling and unrelated actions remain intact', async () => {
  const h = harness(async () => page([row()])); const initialShape = shape(activeCard(h.tree)); await h.settle(); assert.deepEqual(shape(activeCard(h.tree)), initialShape);
  const expected = [
    ['div', 'rounded-xl border border-line bg-white p-5 shadow-2xs'],
    ['div', 'flex items-center justify-between border-b border-line pb-3'],
    ['h3', 'text-base font-bold text-navy'],
    ['span', 'rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand'],
    ['div', 'mt-4 space-y-2'], ['div', 'flex items-start gap-3'],
    ['div', 'flex h-10 w-10 items-center justify-center rounded-lg bg-navy-light text-xl'],
    ['div', ''], ['h4', 'text-sm font-bold text-navy'], ['p', 'text-xs text-muted'],
    ['p', 'text-xs font-medium text-brand mt-1'], ['div', 'mt-4 pt-3 border-t border-line flex gap-2'],
    ['a', 'flex-1 rounded-lg bg-brand py-2 text-center text-xs font-bold text-white hover:bg-[#1648a0] transition-colors'],
    ['a', 'rounded-lg border border-line px-3 py-2 text-center text-xs font-semibold text-navy hover:bg-navy-light transition-colors'],
  ];
  assert.deepEqual(shape(activeCard(h.tree)), expected);
  assert.match(text(activeCard(h.tree)), /❄️/); assert.match(text(activeCard(h.tree)), /Active Request/); assert.match(text(activeCard(h.tree)), /View Offers/); assert.match(text(activeCard(h.tree)), /Chat/);
  assert.ok(all(h.tree, node => node.props?.className === 'grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-8 items-start').length);
  assert.match(text(h.tree), /Seasonal Maintenance Tip/); assert.match(text(h.tree), /Why Fixly/);
  const service = all(h.tree, node => node.type === 'button' && node.props.className?.includes('group flex flex-col'))[0]; service.props.onClick(); assert.deepEqual(h.navigation[0], ['/repair-requests/new?categoryId=category']);
  const chat = all(activeCard(h.tree), node => node.type === 'a' && text(node) === 'Chat')[0]; assert.equal(chat.props.to, '/messages'); h.unmount();
});


test('dashboard selects the latest active request after excluding elapsed unbooked bidding', async () => {
  const expired = { ...row('expired', 'OPEN', '2026-10-28T00:00:00Z'), hasAcceptedBidOrBooking: false };
  const booked = { ...row('booked', 'CONFIRMED'), hasAcceptedBidOrBooking: true };
  const h = harness(async () => page([expired, booked]));
  try {
    await h.settle();
    assert.equal(viewLink(h.tree).props.state.requestId, 'booked');
    assert.match(text(activeCard(h.tree)), /Booked/);
  } finally {
    h.unmount();
  }
});
