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
const { latestActiveRequest } = await import(utilsUrl);
const providerApi = url((await read('../src/api/providerRequestApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const bookingApi = url((await read('../src/api/bookingApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)).replace("'./providerRequestApi.js'", JSON.stringify(providerApi)));
const hooks = url('export const useState=v=>globalThis.dashboardUI.useState(v);export const useEffect=(fn,deps)=>globalThis.dashboardUI.useEffect(fn,deps);');
const redux = url('export const useSelector=fn=>fn({auth:{user:globalThis.dashboardUI.user}});export const useDispatch=()=>globalThis.dashboardUI.dispatch;');
const router = url("export const Link='a';export const useLocation=()=>({});export const generatePath=(path,{bookingId})=>path.replace(':bookingId',bookingId);export const useNavigate=()=>globalThis.dashboardUI.navigate;");
const auth = url("export const selectCurrentUser=s=>s.auth.user;export const restoreSession=()=>({type:'restoreSession'});");
const source = await read('../src/pages/customer/CustomerDashboardPage.jsx');
let code = source;
for (const [specifier, target] of Object.entries({ '../../api/providerRequestApi.js': providerApi, '../../api/bookingApi.js': bookingApi, '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'),  react: hooks, 'react-redux': redux, 'react-router-dom': router, '../../store/authSlice.js': auth, '../../api/repairRequestApi.js': repairApiUrl, '../../utils/customerRequests.js': utilsUrl, '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js'), '../../utils/serviceCategories.js': import.meta.resolve('../src/utils/serviceCategories.js') })) code = code.replace(`'${specifier}'`, JSON.stringify(target));
const transformed = await transformWithOxc(code, 'CustomerDashboardPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Dashboard } = await import(url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
const rawText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(rawText).join(' ') : node?.props ? rawText(node.props.children) : '';
const text = node => rawText(node).replace(/\s+/g, ' ').trim();
function all(node, predicate) { if (Array.isArray(node)) return node.flatMap(child => all(child, predicate)); if (!node || typeof node !== 'object') return []; return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)]; }
const activeCard = tree => all(tree, node => node.props?.['aria-labelledby'] === 'active-title')[0];
const viewLink = tree => all(activeCard(tree), node => node.type === 'a' && node.props.state?.requestId)[0];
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

test('dashboard card displays real category, effective status, next action and short date without a UUID', async () => {
  const request = row(); const h = harness(async () => page([request]));
  assert.match(text(activeCard(h.tree)), /Loading requests/); await h.settle();
  const card = text(activeCard(h.tree));
  for (const value of ['Carpenter', 'Bidding Closed', 'View request', new Date(request.submittedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })]) assert.ok(card.includes(value), value);
  for (const fake of [request.id, 'bids received', ':', 'FX-', 'AC Cooling', '3 service providers']) assert.equal(card.includes(fake), false);
  const call = h.calls.find(call => call.url === '/repair-requests'); assert.equal(call.withCredentials, true); assert.deepEqual(call.params, { page: 1, limit: 100 });
  assert.equal(viewLink(h.tree).props.state.requestId, request.id); assert.equal(viewLink(h.tree).props.to, '/requests'); h.unmount();
});
test('most recent submitted active request wins independently of creation order', async () => {
  const older = { ...row('older', 'IN_PROGRESS', '2026-10-25T00:00:00Z'), createdAt: '2026-10-28T00:00:00Z' };
  const newest = { ...row('newest', 'CONFIRMED', '2026-10-27T00:00:00Z'), category: { name: 'Plumbing' }, bidCount: 4 };
  const h = harness(async () => page([older, newest])); await h.settle();
  assert.equal(viewLink(h.tree), undefined); assert.match(text(activeCard(h.tree)), /Plumbing/); assert.doesNotMatch(text(activeCard(h.tree)), /bids|offers/i); assert.match(text(activeCard(h.tree)), /View booking/); h.unmount();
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
test('empty list and closed-only list offer service creation without stale actions', async () => {
  for (const requests of [[], [row('closed', 'COMPLETED')]]) {
    const h = harness(async () => page(requests)); assert.equal(viewLink(h.tree), undefined); await h.settle();
    assert.equal(activeCard(h.tree), undefined);
    assert.equal(viewLink(h.tree), undefined);
    assert.ok(all(h.tree, node => node.props?.to === '/repair-requests/new').length);
    h.unmount();
  }
});
test('API network failure shows safe error in existing text and does not clear authentication', async () => {
  const h = harness(async () => { throw new Error('private server detail'); }); await h.settle();
  assert.match(text(activeCard(h.tree)), /Unable to load requests/); assert.equal(text(h.tree).includes('private server detail'), false); assert.deepEqual(h.actions, []); assert.equal(viewLink(h.tree), undefined); h.unmount();
});
test('401 delegates session handling to existing restoration; forbidden role does not show sample data', async () => {
  for (const status of [401, 403]) {
    const h = harness(async () => { throw failure(status); }); await h.settle();
    assert.match(text(activeCard(h.tree)), status === 401 ? /session has expired/ : /customer accounts only/);
    assert.equal(h.actions.length, status === 401 ? 1 : 0); assert.equal(viewLink(h.tree), undefined); h.unmount();
  }
});
test('selection considers all pages, including the newest submitted request on page two', async () => {
  const first = Array.from({ length: 100 }, (_, i) => row(`old-${i}`, 'OPEN', '2025-01-01T00:00:00Z'));
  const h = harness(async config => config.params.page === 1 ? page(first, 1, 101) : page([row('page-two', 'OPEN', '2026-10-28T00:00:00Z')], 2, 101));
  await h.settle(); assert.equal(h.calls.filter(call => call.url === '/repair-requests').length, 2); assert.equal(viewLink(h.tree).props.state.requestId, 'page-two'); h.unmount();
});
test('partial pagination failure never displays an incomplete or stale active request', async () => {
  const h = harness(async config => { if (config.params.page === 2) throw failure(500); return page(Array.from({ length: 100 }, (_, i) => row(`first-${i}`)), 1, 101); });
  await h.settle(); assert.match(text(activeCard(h.tree)), /Unable to load requests/); assert.equal(viewLink(h.tree), undefined); h.unmount();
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
test('dashboard exposes search, service selection and contextual request actions', async () => {
  const request = { ...row(), hasAcceptedBidOrBooking: false, biddingDeadline: '2099-01-01', bidCount: 1 };
  const h = harness(async config => config.url.endsWith('/offers') ? {
    asOf: request.createdAt, request: { ...request, hasJob: false, selectedBidId: null, biddingDeadlinePassed: false },
    pagination: page([request]).pagination,
    offers: [{ id: 'bid', status: 'PENDING', price: '100', etaMinutes: null, note: null, createdAt: request.createdAt,
      provider: { id: 'p', fullName: null, profilePhotoUrl: null, isVerified: true, completedJobsCount: 0, rating: { count: 0, average: null }, verifiedSkills: [] } }],
  } : page([request]));
  await h.settle();
  assert.equal(text(viewLink(h.tree)), 'View offers');
  assert.doesNotMatch(text(activeCard(h.tree)), /bid received/);
  assert.match(text(h.tree), /Explore services/);
  assert.ok(all(h.tree, node => node.props?.['aria-label'] === 'Search services').length);
  const service = all(h.tree, node => node.type === 'button' && text(node).includes('Carpenter'))[0];
  service.props.onClick();
  assert.deepEqual(h.navigation[0], ['/repair-requests/new?categoryId=category', { state: { serviceSearch: '' } }]);
  const search = value => {
    all(h.tree, node => node.type === 'input')[0].props.onChange({ target: { value } });
    h.render();
  };
  search(' furniture ');
  assert.equal(activeCard(h.tree), undefined);
  assert.match(text(h.tree), /Carpenter/);
  search('nothing');
  assert.match(text(h.tree), /No matching services/);
  search('');
  assert.equal(text(viewLink(h.tree)), 'View offers');
  h.unmount();
});

test('draft recovery uses the existing draft parameter', async () => {
  const draft = row(undefined, 'DRAFT');
  const h = harness(async () => page([draft]));
  await h.settle();
  assert.ok(all(h.tree, node => node.props?.to === '/repair-requests/new?draft=' + draft.id && text(node) === 'Continue request').length);
  h.unmount();
});

test('matching booking takes precedence over historical bids', async () => {
  for (const travelling of [false, true]) {
    const request = { ...row(undefined, 'CONFIRMED'), bidCount: 4 };
    const id = 'bbbbbbbb-aaaa-4444-8888-111111111111';
    const h = harness(async config => config.url === '/customer/bookings' ? {
      bookings: [{ id, requestId: request.id, request, status: request.status, agreedPrice: '100', confirmedAt: request.createdAt,
        journeyStage: travelling ? 'ON_THE_WAY' : 'CONFIRMED', journeyStartedAt: travelling ? request.submittedAt : null }],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    } : page([request]));
    await h.settle();
    const link = all(activeCard(h.tree), node => node.props?.to === '/bookings/' + id + (travelling ? '/tracking' : ''))[0];
    assert.equal(text(link), travelling ? 'Track booking' : 'View booking');
    assert.doesNotMatch(text(activeCard(h.tree)), /bids|offers/i);
    h.unmount();
  }
});

test('dashboard selects the latest active request after excluding elapsed unbooked bidding', async () => {
  const expired = { ...row('expired', 'OPEN', '2026-10-28T00:00:00Z'), hasAcceptedBidOrBooking: false };
  const booked = { ...row('booked', 'CONFIRMED'), hasAcceptedBidOrBooking: true };
  const h = harness(async () => page([expired, booked]));
  try {
    await h.settle();
    assert.ok(all(activeCard(h.tree), node => node.props?.to === '/bookings' && text(node) === 'View booking').length);
    assert.match(text(activeCard(h.tree)), /Booked/);
  } finally {
    h.unmount();
  }
});

test('retry replaces the error with loading and restores a zero-bid request link', async () => {
  let offline = true;
  const h = harness(async () => {
    if (offline) throw new Error('offline');
    return page([row('recovered')]);
  });
  await h.settle();
  offline = false;
  all(activeCard(h.tree), node => node.type === 'button' && text(node) === 'Retry')[0].props.onClick();
  h.render();
  assert.match(text(activeCard(h.tree)), /Loading requests/);
  await h.settle();
  assert.equal(text(viewLink(h.tree)), 'View request');
  assert.equal(viewLink(h.tree).props.state.requestId, 'recovered');
  h.unmount();
});
