import { backModule, renderBack } from './helpers/customerBack.js';
import { complaintLinkModule } from './helpers/complaintLinkModule.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const dataUrl = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const apiUrl = dataUrl((await read('../src/api/axiosInstance.js')).replace("'axios'", JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const requestApiUrl = dataUrl((await read('../src/api/repairRequestApi.js')).replace('"./axiosInstance.js"', JSON.stringify(apiUrl)));
const utilsUrl = dataUrl((await read('../src/utils/customerRequests.js')).replace("'../api/repairRequestApi.js'", JSON.stringify(requestApiUrl)));
const { loadAllMyRepairRequests, requestPresentation, loadAllMyRepairRequestOffers, sortCustomerOffers, providerScoreText } = await import(utilsUrl);
const hooksUrl = dataUrl('export const useState=v=>globalThis.requestsUI.useState(v);export const useRef=v=>globalThis.requestsUI.useRef(v);export const useEffect=(fn,deps)=>globalThis.requestsUI.useEffect(fn,deps);');
const reduxUrl = dataUrl('export const useSelector=fn=>fn({auth:{user:globalThis.requestsUI.user}});export const useDispatch=()=>globalThis.requestsUI.dispatch;');
const authUrl = dataUrl("export const selectCurrentUser=s=>s.auth.user;export const restoreSession=()=>({type:'restoreSession'});");
const source = await read('../src/pages/customer/CustomerRequestsPage.jsx');
const thumbnail = await read('../src/components/repair-requests/requestThumbnail.jsx');
let pageCode = source.replace("import { renderRequestThumbnail } from '../../components/repair-requests/requestThumbnail.jsx';", thumbnail);
for (const [specifier, target] of Object.entries({ '../../components/common/CustomerBack.jsx': backModule, '../../api/bookingApi.js': dataUrl('export const listBookings=async(_,params)=>globalThis.requestsUI.bookings?.(params) ?? {bookings:[],pagination:{totalPages:0}};export const getBooking=async(_,id)=>globalThis.requestsUI.booking?.(id);'), '../../components/common/ServicePhoto.jsx': dataUrl('export default function ServicePhoto(){return null;}'),  '../../components/complaints/ComplaintLink.jsx': await complaintLinkModule(), '../../components/reviews/ProviderReviewList.jsx': dataUrl('export default () => null;'), react: hooksUrl, 'react-redux': reduxUrl, 'react-router-dom': dataUrl("export const Link='a';export const useLocation=()=>globalThis.requestsUI.location;export const useNavigate=()=>globalThis.requestsUI.navigate;export { generatePath } from " + JSON.stringify(import.meta.resolve('react-router-dom')) + ";"), '../../store/authSlice.js': authUrl, '../../api/repairRequestApi.js': requestApiUrl, '../../utils/customerRequests.js': utilsUrl, '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js') })) pageCode = pageCode.replace(`'${specifier}'`, JSON.stringify(target));
const transformed = await transformWithOxc(pageCode, 'CustomerRequestsPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Page } = await import(dataUrl(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
const rawText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(rawText).join(' ') : node?.props ? rawText(node.props.children) : '';
const text = node => rawText(node).replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
function all(node, predicate) { if (Array.isArray(node)) return node.flatMap(child => all(child, predicate)); if (!node || typeof node !== 'object') return []; return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)]; }
const cards = tree => all(tree, node => node.type === 'article');
const cardIds = tree => cards(tree).map(node => node.key);
const request = (id = 'request-1', status = 'OPEN') => ({ id, categoryId: 'category-1', description: 'Repair a wooden door', category: { id: 'category-1', name: 'Carpenter', description: null }, status, serviceArea: 'Islamabad', detailedAddress: null, isEmergency: false, emergencyType: null, createdAt: '2026-10-27T20:11:32.771Z', submittedAt: '2026-10-27T20:15:32.112Z', biddingDeadline: '2020-01-01T00:00:00Z', bidCount: 0, mediaCount: 1, photoCount: 1, videoCount: 0 });
const pageResult = (requests, page = 1, total = requests.length) => ({ requests, pagination: { page, limit: 100, total, totalPages: Math.ceil(total / 100) } });
const failure = status => Object.assign(new Error('not exposed'), { response: { status } });
const offer = (id = 'bid-1', providerId = 'provider-1') => ({
  id, status: 'PENDING', price: '2500.123456789123456789', etaMinutes: 45, note: null, createdAt: '2026-10-29T10:00:00Z',
  provider: { id: providerId, fullName: 'Actual Carpenter', profilePhotoUrl: null, isVerified: false, completedJobsCount: 12,
    rating: { average: null, count: 0 }, verifiedSkills: ['Carpenter'] },
});
const offersResult = (offers = [], id = 'request-1', page = 1, total = offers.length) => ({
  request: { id, status: 'OPEN', biddingDeadline: null, biddingDeadlinePassed: null, hasJob: false, selectedBidId: null },
  offers, pagination: { page, limit: 100, total, totalPages: Math.ceil(total / 100) }, asOf: '2026-10-29T12:00:00Z',
});

test('optional sorts preserve default input, handle null scores and use deterministic ties and precise prices', () => {
  const row = (id, score, price, rating = null) => {
    const result = offer(id);
    result.price = price;
    result.provider.performance = { status: score === null ? 'NEW_PROVIDER' : 'SCORED', score };
    result.provider.rating = { average: rating, count: rating === null ? 0 : 3 };
    return result;
  };
  const rows = [row('a', null, '9007199254740993.02', 5), row('b', 0, '9007199254740993.01', 4),
    row('c', 80, '1.000000000000000002', 4), row('d', 80, '1.000000000000000001')];
  const ids = list => list.map(item => item.id);
  assert.deepEqual(ids(sortCustomerOffers(rows)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(sortCustomerOffers(rows, 'score')), ['d', 'c', 'b', 'a']);
  assert.deepEqual(ids(sortCustomerOffers(rows, 'price')), ['d', 'c', 'b', 'a']);
  assert.deepEqual(ids(sortCustomerOffers(rows, 'rating')), ['a', 'c', 'b', 'd']);
  rows[2].createdAt = '2026-10-30T10:00:00Z';
  assert.deepEqual(ids(sortCustomerOffers(rows, 'score')), ['c', 'd', 'b', 'a']);
  assert.deepEqual(ids(rows), ['a', 'b', 'c', 'd']);
  assert.equal(rows[0].provider.performance.score, null);
  assert.equal(providerScoreText(rows[0].provider.performance), 'New Provider');
  assert.equal(providerScoreText(rows[1].provider.performance), 'Provider Score: 0/100');
  assert.equal(providerScoreText(undefined), 'Provider Score unavailable');
});

test('score and rating sorts cover later pages, render profile scores and never select a provider', async () => {
  const first = Array.from({ length: 100 }, (_, i) => offer(`bid-${i}`));
  first.forEach(row => { row.provider.performance = { status: 'NEW_PROVIDER', score: null }; });
  const last = offer('last');
  last.provider.performance = { status: 'SCORED', score: 92.5 };
  last.provider.rating = { average: 5, count: 8 };
  last.price = '1';
  const h = offersHarness(async config => config.params.page === 1
    ? offersResult(first, 'request-1', 1, 101) : offersResult([last], 'request-1', 2, 101));
  await h.settle();
  assert.equal(offerCards(h.tree).at(-1).key, 'last');
  assert.match(text(h.tree), /New provider/);
  const select = () => all(h.tree, node => node.type === 'select' && node.props.id === 'offer-sort')[0];
  assert.equal(select().props.value, 'newest');
  assert.ok(all(h.tree, node => node.type === 'label' && node.props.htmlFor === 'offer-sort').length);
  for (const value of ['score', 'price', 'rating']) {
    select().props.onChange({ target: { value } }); h.render();
    assert.equal(offerCards(h.tree)[0].key, 'last');
  }
  assert.equal(h.calls.filter(call => call.url.endsWith('/offers')).length, 2);
  assert.ok(h.calls.every(call => call.method === 'get'));
  h.click('View offer');
  assert.match(text(h.tree), /Provider score: 92.5\/100/);
  h.unmount();
});

test('an offer with no quoted ETA renders without dropping the comparison', async () => {
  const row = { ...offer(), etaMinutes: null };
  const h = offersHarness(async () => offersResult([row]));
  await h.settle();
  assert.match(text(h.tree), /Actual Carpenter/);
  h.click('View offer');
  assert.match(text(h.tree), /Estimated arrival Not provided/);
  h.unmount();
});

function harness(respond = async config => config.url === '/repair-requests' ? pageResult([]) : { request: { ...request(config.url.split('/').at(-1)), media: [] } }, locationState = null, offersRespond = async config => offersResult([], config.url.split('/').at(-2)), search = '') {
  let cursor = 0, tree, queue = [], answer = respond, offersAnswer = offersRespond;
  const slots = [], calls = [], actions = [], alerts = [];
  api.defaults.adapter = async config => {
    calls.push(config);
    const result = await (config.url.endsWith('/offers') ? offersAnswer(config) : answer(config));
    return { data: result, status: config.url.endsWith('/accept') ? result?.httpStatus ?? 201 : 200, statusText: 'OK', headers: {}, config };
  };
  const timers = new Map(), listeners = new Map();
  let timerId = 0;
  globalThis.window = {
    alert: message => alerts.push(message),
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(event, callback) { listeners.set(event, callback); },
    removeEventListener(event) { listeners.delete(event); },
  };
  globalThis.document = { hidden: false, addEventListener: window.addEventListener, removeEventListener: window.removeEventListener };
  const ui = {
    location: { state: locationState, search }, user: { id: 'customer-1', role: 'CUSTOMER' }, dispatch: action => actions.push(action),
    navigate: to => { ui.location = typeof to === 'string' ? { state: null, search: '' } : { state: null, search: to.search }; },
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }]; },
    useRef(initial) { const index = cursor++; return slots[index] ||= { current: initial }; },
    useEffect(callback, deps) { const index = cursor++; const old = slots[index]; if (!old || deps.some((value, i) => value !== old.deps[i])) { old?.cleanup?.(); const effect = { deps }; slots[index] = effect; queue.push(() => { effect.cleanup = callback(); }); } },
  };
  function render() { cursor = 0; queue = []; globalThis.requestsUI = ui; tree = renderBack(Page()); queue.forEach(run => run()); return tree; }
  render();
  return { calls, actions, alerts, timers, listeners, ui, render, get tree() { return tree; }, respond(fn) { answer = fn; }, respondOffers(fn) { offersAnswer = fn; },
    async settle() { await new Promise(resolve => setTimeout(resolve, 0)); render(); },
    click(label, index = 0) { const button = all(tree, node => node.type === 'button' && (text(node).trim() === label || (label === 'Completed / Closed' && text(node).startsWith(label))))[index]; assert.ok(button, `Missing button ${label}`); button.props.onClick({ currentTarget: { closest: () => ({ querySelector: () => ({ focus() {} }) }) } }); render(); },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}

test('populated list uses real fields, counts, dates and compact card layout', async () => {
  const row = { ...request(), bidCount: 2, videoCount: 1, mediaCount: 2 };
  const h = harness(async () => pageResult([row]));
  assert.match(text(h.tree), /Loading requests/); await h.settle();
  for (const value of ['Carpenter', 'Islamabad', 'Bidding Closed', '2 offers received', 'Submitted ']) assert.ok(text(h.tree).includes(value), value);
  assert.equal(h.calls[0].withCredentials, true); assert.deepEqual(h.calls[0].params, { page: 1, limit: 100 });
  assert.ok(all(h.tree, node => node.type === 'article').length);
  h.unmount();
});
test('empty list retains tabs, existing empty container and history navigation', async () => {
  const h = harness(); await h.settle(); assert.match(text(h.tree), /No active requests/);
  h.click('Expired 0'); assert.match(text(h.tree), /No expired requests yet/);
  h.click('Completed / Closed'); assert.match(text(h.tree), /No completed or closed requests/);
  assert.ok(all(h.tree, node => node.type === 'a' && node.props.to === '/history').length); h.unmount();
});
test('all statuses group correctly, multiple cards render and drafts are not submitted', async () => {
  const statuses = ['DRAFT', 'OPEN', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED'];
  const h = harness(async () => pageResult(statuses.map(status => request(`id-${status}`, status)))); await h.settle();
  assert.match(text(h.tree), /Active 4\b/);
  assert.deepEqual(cardIds(h.tree), statuses.slice(1, 5).map(status => `id-${status}`));
  assert.equal(text(h.tree).includes('id-DRAFT'), false); assert.equal(text(h.tree).includes('id-COMPLETED'), false);
  h.click('Completed / Closed'); assert.deepEqual(cardIds(h.tree), statuses.slice(5).map(status => `id-${status}`)); h.unmount();
});
test('all API pages load and records beyond page one are not hidden', async () => {
  const first = Array.from({ length: 100 }, (_, i) => request(`id-${i}`));
  const h = harness(async config => config.params.page === 1 ? pageResult(first, 1, 101) : pageResult([request('last-record')], 2, 101)); await h.settle();
  assert.equal(h.calls.length, 2); assert.ok(cardIds(h.tree).includes('last-record')); assert.match(text(h.tree), /Active 101\b/); h.unmount();
});
test('partial pagination failure shows an error instead of an incomplete list and supports retry', async () => {
  const h = harness(async config => { if (config.params.page === 2) throw new Error('offline'); return pageResult(Array.from({ length: 100 }, (_, i) => request(`id-${i}`)), 1, 101); });
  await h.settle(); assert.match(text(h.tree), /Unable to load requests/); assert.equal(text(h.tree).includes('id-1'), false);
  h.respond(async () => pageResult([request('retried')])); h.click('Try again'); assert.match(text(h.tree), /Loading requests/); await h.settle(); assert.deepEqual(cardIds(h.tree), ['retried']); h.unmount();
});
test('selected ID loads actual inline details and approved safe media links', async () => {
  const rows = [request('first'), request('second')];
  const h = harness(async config => config.url === '/repair-requests' ? pageResult(rows) : { request: { ...request('second'), isEmergency: true, biddingDeadline: '2099-01-01', videoCount: 1, mediaCount: 2, description: 'Actual second description', media: [{ id: 'photo', mediaType: 'PHOTO', fileUrl: 'https://res.cloudinary.com/test/image/upload/photo.jpg' }, { id: 'video', mediaType: 'VIDEO', fileUrl: 'https://res.cloudinary.com/test/video/upload/video.mp4' }] } });
  await h.settle(); h.click('View request', 1); assert.match(text(h.tree), /Loading request details/); await h.settle();
  assert.ok(h.calls.some(call => call.url === '/repair-requests/second')); assert.match(text(h.tree), /Actual second description/); assert.match(text(h.tree), /Emergency/); assert.match(text(h.tree), /Waiting for offers/);
  assert.match(text(h.tree), /1 photo · 1 video/);
  assert.equal(all(h.tree, node => node.type === 'video').length, 1);
  assert.equal(all(h.tree, node => node.props.id === 'offer-sort').length, 0);
  const links = all(h.tree, node => node.type === 'a' && node.props.target === '_blank'); assert.equal(links.length, 2); assert.ok(links.every(node => node.props.rel === 'noopener noreferrer'));
  h.click('Back to My Requests'); assert.match(text(h.tree), /My Requests/); h.unmount();
});
test('ownership 404 never displays cached details and can retry', async () => {
  const h = harness(async config => { if (config.url === '/repair-requests') return pageResult([request()]); throw failure(404); });
  await h.settle(); h.click('View request'); await h.settle(); assert.match(text(h.tree), /unavailable or does not belong/); assert.equal(text(h.tree).includes('Request details'), false);
  h.respond(async () => ({ request: { ...request(), media: [] } })); h.click('Try again'); await h.settle(); assert.match(text(h.tree), /Request details/); h.unmount();
});
test('expired sessions restore the existing auth boundary and role failures show safe errors', async () => {
  for (const status of [401, 403]) {
    const h = harness(async () => { throw failure(status); }); await h.settle();
    assert.match(text(h.tree), status === 401 ? /session has expired/ : /customer accounts only/);
    assert.equal(h.actions.length, status === 401 ? 1 : 0); assert.equal(text(h.tree).includes('not exposed'), false); h.unmount();
  }
});
test('detail authentication and network errors never show successful details', async () => {
  for (const status of [401, 403, 400, 500]) {
    const h = harness(async config => { if (config.url === '/repair-requests') return pageResult([request()]); throw failure(status); });
    await h.settle(); h.click('View request'); await h.settle(); assert.ok(all(h.tree, node => node.props?.role === 'alert').length); assert.equal(text(h.tree).includes('Request details'), false); h.unmount();
  }
});
test('missing optional fields and elapsed deadlines do not invent status or schedules', async () => {
  const row = { ...request(), serviceArea: null, submittedAt: null, biddingDeadline: null };
  const result = requestPresentation(row); assert.equal(result.status, 'OPEN'); assert.equal(result.preferredSchedule, 'Not available'); assert.equal(result.area, 'Not available'); assert.equal(result.biddingClosesIn, 'No bidding deadline');
  assert.equal(requestPresentation(request()).status, 'OPEN');
  const h = harness(async config => config.url === '/repair-requests' ? pageResult([row]) : { request: { ...row, media: [] } }); await h.settle(); h.click('View request'); await h.settle(); assert.doesNotMatch(text(h.tree), /Not available/); assert.equal(text(h.tree).includes('Invalid Date'), false); h.unmount();
});
test('prototype workflows unrelated to cancellation cannot report success', () => {
  for (const view of ['job_tracking', 'payment', 'rating', 'thank_you']) assert.equal(source.includes(`setCurrentView('${view}')`), false);
  for (const fake of ['INITIAL_PROVIDERS', 'FX-2188', '0300-1234567', 'Usman Tariq', 'Your complaint has been submitted']) assert.equal(source.includes(fake), false);
});
test('full-width listing retains the offer layout without simulated booking views', () => {
  assert.ok(source.includes('mx-auto max-w-[1080px] space-y-4'));
  assert.ok(source.includes('line-clamp-2'));
  const classes = [
    'grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]',
    'min-w-0 space-y-4 rounded-xl border border-line bg-white p-4 text-sm leading-relaxed sm:p-5',
  ];
  for (const className of classes) assert.ok(source.includes(`className="${className}"`), className);
  for (const section of ['VIEW 1:', 'VIEW 2:', 'VIEW 3:', 'MODAL 3:']) assert.ok(source.includes(section), section);
  assert.doesNotMatch(source, /Live Job Tracking|Your rating and payment confirmation have been recorded|jobStage/);
});
test('account changes immediately hide old records and ignore late responses', async () => {
  let resolve;
  const h = harness(() => new Promise(done => { resolve = done; }));
  await h.settle(); h.ui.user = { id: 'customer-2', role: 'CUSTOMER' }; h.respond(async () => pageResult([request('new-owner')])); h.render();
  resolve(pageResult([request('old-owner')])); await h.settle();
  assert.deepEqual(cardIds(h.tree), ['new-owner']); assert.equal(h.calls[0].signal.aborted, true); h.unmount();
});
test('malformed, duplicate or changing pagination cannot silently hide records', async () => {
  for (const mode of ['duplicate', 'changed', 'malformed']) {
    api.defaults.adapter = async config => {
      const rows = Array.from({ length: 100 }, (_, i) => request(`id-${i}`));
      const result = mode === 'malformed' ? { requests: rows } : config.params.page === 1 ? pageResult(rows, 1, 101) : pageResult([request('id-0')], 2, mode === 'changed' ? 102 : 101);
      return { data: result, status: 200, statusText: 'OK', headers: {}, config };
    };
    await assert.rejects(loadAllMyRepairRequests());
  }
});

test('late detail responses cannot replace the newly selected request', async () => {
  let finishFirst;
  const h = harness(async config => {
    if (config.url === '/repair-requests') return pageResult([request('first'), request('second')]);
    if (config.url.endsWith('/first')) return new Promise(resolve => { finishFirst = resolve; });
    return { request: { ...request('second'), description: 'Latest selected request', media: [] } };
  });
  await h.settle(); h.click('View request'); await h.settle();
  h.click('Back to My Requests'); h.click('View request', 1); await h.settle();
  finishFirst({ request: { ...request('first'), description: 'Stale selection', media: [] } }); await h.settle();
  assert.match(text(h.tree), /Latest selected request/); assert.equal(text(h.tree).includes('Stale selection'), false);
  assert.equal(h.calls.find(call => call.url.endsWith('/first')).signal.aborted, true); h.unmount();
});

test('invalid detail payloads fail safely and request IDs are encoded by the API client', async () => {
  const h = harness(async config => config.url === '/repair-requests' ? pageResult([request()]) : { request: { ...request(), media: [null] } });
  await h.settle(); h.click('View request'); await h.settle(); assert.match(text(h.tree), /Unable to load request details/); h.unmount();
  const { getMyRepairRequest } = await import(requestApiUrl);
  let sent;
  api.defaults.adapter = async config => { sent = config; return { data: {}, status: 200, statusText: 'OK', headers: {}, config }; };
  await getMyRepairRequest('id/with?query'); assert.equal(sent.url, '/repair-requests/id%2Fwith%3Fquery'); assert.equal(sent.withCredentials, true);
});


test('UUID stays internal for keys and detail API calls and is absent from customer-visible references', async () => {
  const uuid = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
  const row = request(uuid);
  const h = harness(async config => config.url === '/repair-requests'
    ? pageResult([row]) : { request: { ...row, media: [] } });
  await h.settle();
  assert.deepEqual(cardIds(h.tree), [uuid]);
  assert.equal(text(h.tree).includes(uuid), false);
  const reference = all(cards(h.tree)[0], node => node.type === 'span' && node.props.className === 'font-bold text-navy text-sm');
  assert.equal(reference.length, 0);
  assert.equal(text(h.tree).includes('FX-'), false);
  assert.match(text(h.tree), /Carpenter/); assert.match(text(h.tree), /Repair a wooden door/);
  assert.match(text(h.tree), /Islamabad/); assert.match(text(h.tree), /Bidding Closed/);
  h.click('View request'); await h.settle();
  assert.ok(h.calls.some(call => call.url === `/repair-requests/${uuid}`));
  assert.equal(text(h.tree).includes(uuid), false);
  assert.match(text(h.tree), /Provider offers/);
  assert.doesNotMatch(text(h.tree), /1 photos|0 videos/);
  assert.equal(/>\s*\{currentRequest\.id\}/.test(source), false);
  h.unmount();
});


test('dashboard router state opens the existing inline details with an internal request ID', async () => {
  const uuid = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
  const h = harness(async config => config.url === '/repair-requests'
    ? pageResult([request(uuid)]) : { request: { ...request(uuid), media: [] } }, { requestId: uuid });
  assert.match(text(h.tree), /Loading request details/); await h.settle();
  assert.equal(h.calls.find(call => call.url !== '/repair-requests').url, `/repair-requests/${uuid}`);
  assert.match(text(h.tree), /Request details/); assert.equal(text(h.tree).includes(uuid), false);
  h.click('Back to My Requests'); assert.match(text(h.tree), /My Requests/);
  h.unmount();
});


const offersHarness = (answer = async () => offersResult([offer()])) => harness(
  async config => config.url === '/repair-requests' ? pageResult([request(), request('request-2')]) : { request: { ...request(config.url.split('/').at(-1)), media: [] } },
  { requestId: 'request-1' }, answer,
);
const offerCards = tree => all(tree, node => node.props?.role === 'article');

test('offers use selected request URL, shared cookies, bounded pagination and no writes', async () => {
  const h = offersHarness(); await h.settle();
  const call = h.calls.find(call => call.url.endsWith('/offers'));
  assert.equal(call.url, '/repair-requests/request-1/offers'); assert.equal(call.withCredentials, true);
  assert.deepEqual(call.params, { page: 1, limit: 100, sort: 'newest' }); assert.ok(call.signal);
  assert.ok(h.calls.every(call => call.method === 'get')); h.unmount();
});
test('real offer fields fill original cards and details without UUID references', async () => {
  const row = offer('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
  row.provider.rating = { average: 4.75, count: 8 }; row.provider.isVerified = true; row.note = 'I can repair the door.';
  const h = offersHarness(async () => offersResult([row])); await h.settle();
  assert.equal(offerCards(h.tree).length, 1); assert.equal(offerCards(h.tree)[0].key, row.id);
  for (const value of ['Actual Carpenter', '4.75', '8 reviews', '12 jobs completed', 'PKR 2,500.123456789123456789', 'Carpenter']) assert.ok(text(h.tree).includes(value), value);
  assert.equal(text(h.tree).includes(row.id), false); assert.equal(text(h.tree).includes(row.provider.id), false);
  h.click('View offer');
  for (const value of ['Estimated arrival 45 minutes', row.note, '12 jobs completed', '4.75 · 8 reviews']) assert.ok(text(h.tree).includes(value), value);
  assert.equal(text(h.tree).includes(row.id), false); assert.equal(text(h.tree).includes(row.provider.id), false);
  assert.ok(all(h.tree, node => node.type === 'button' && text(node) === 'Select provider').every(node => node.props.disabled));
  assert.ok(all(h.tree, node => node.type === 'button' && text(node).startsWith('Hire ')).every(node => node.props.disabled));
  assert.equal(h.alerts.length, 0); h.click('Back to offers'); assert.equal(offerCards(h.tree).length, 1); h.unmount();
});
test('loading and empty offers stay in the existing containers', async () => {
  let finish;
  const h = offersHarness(() => new Promise(resolve => { finish = resolve; })); await h.settle();
  assert.match(text(h.tree), /Loading offers/); assert.equal(offerCards(h.tree).length, 0);
  finish(offersResult()); await h.settle(); assert.match(text(h.tree), /Provider offers \(0\) Bidding closed/);
  assert.match(text(h.tree), /Request details/); h.unmount();
});
for (const status of [400, 401, 403, 404, 500, null]) test(`offers failure ${status ?? 'network'} is safe and retryable`, async () => {
  const h = offersHarness(async () => { throw status ? failure(status) : new Error('private diagnostics'); }); await h.settle();
  assert.equal(offerCards(h.tree).length, 0); assert.ok(all(h.tree, node => node.props?.role === 'alert').length);
  assert.equal(text(h.tree).includes('private diagnostics'), false); assert.equal(text(h.tree).includes('not exposed'), false);
  assert.equal(h.actions.length, status === 401 ? 1 : 0);
  h.respondOffers(async () => offersResult([offer()])); h.click('Try again'); assert.match(text(h.tree), /Loading offers/); await h.settle();
  assert.equal(offerCards(h.tree).length, 1); h.unmount();
});
test('verification badge matches provider state and absent ratings remain neutral', async () => {
  const h = offersHarness(async () => offersResult([offer(), { ...offer('bid-2'), provider: { ...offer().provider, isVerified: true, rating: { average: 4, count: 2 } } }])); await h.settle();
  const badges = all(h.tree, node => node.type === 'span' && text(node) === '✓ Fixly verified');
  assert.equal(badges.length, 1); assert.match(text(offerCards(h.tree)[1]), /Fixly verified/); assert.match(text(h.tree), /No reviews yet/);
  h.click('View offer'); assert.match(text(h.tree), /Customer reviews/); assert.equal(text(h.tree).includes('★ No reviews yet'), false); h.unmount();
});
test('missing provider display fields and notes use truthful neutral values', async () => {
  const row = offer(); row.provider.fullName = null; row.provider.verifiedSkills = [];
  const h = offersHarness(async () => offersResult([row])); await h.settle(); assert.match(text(h.tree), /Provider name unavailable/);
  h.click('View offer'); assert.doesNotMatch(text(h.tree), /Approved skills|Message from provider/);
  assert.match(text(h.tree), /Warranty not specified.*Customer reviews/);
  assert.doesNotMatch(text(h.tree), /Punctuality|Work History|Not available/);
  h.unmount();
});
test('multiple bids by one provider stay distinct and all visible statuses are preserved', async () => {
  const rows = ['PENDING', 'ACCEPTED', 'REJECTED'].map((status, i) => ({ ...offer(`bid-${i}`), status }));
  const h = offersHarness(async () => offersResult(rows)); await h.settle();
  assert.deepEqual(offerCards(h.tree).map(card => card.key), rows.map(row => row.id));
  assert.doesNotMatch(text(offerCards(h.tree)[0]), /Pending/);
  for (const card of offerCards(h.tree)) {
    const [menu] = all(card, node => node.type === 'details');
    const [trigger] = all(menu, node => node.type === 'summary');
    assert.equal(trigger.props['aria-label'], 'More actions for Actual Carpenter');
    const [complaint] = all(menu, node => node.props.type === 'BID');
    assert.equal(complaint.props.id, card.key);
    assert.equal(complaint.props.role, 'customer');
  }
  for (const label of ['Accepted', 'Not selected']) assert.ok(text(h.tree).includes(label));
  h.click('View offer');
  assert.doesNotMatch(text(h.tree), /Pending/);
  h.unmount();
});
test('unexpected WITHDRAWN and malformed offers fail closed', async () => {
  for (const row of [{ ...offer(), status: 'WITHDRAWN' }, { ...offer(), price: 2500 }, { ...offer(), provider: null }]) {
    const h = offersHarness(async () => offersResult([row])); await h.settle(); assert.match(text(h.tree), /Unable to load offers/); assert.equal(offerCards(h.tree).length, 0); h.unmount();
  }
});
test('all offer pages load before displaying cards; no fake global badges appear', async () => {
  const first = Array.from({ length: 100 }, (_, i) => offer(`bid-${i}`));
  const h = offersHarness(async config => config.params.page === 1 ? offersResult(first, 'request-1', 1, 101) : offersResult([offer('last-bid')], 'request-1', 2, 101)); await h.settle();
  assert.equal(offerCards(h.tree).length, 101); assert.equal(offerCards(h.tree).at(-1).key, 'last-bid');
  assert.deepEqual(h.calls.filter(call => call.url.endsWith('/offers')).map(call => call.params.page), [1, 2]);
  for (const badge of ['Earliest', 'Top rated']) assert.equal(text(h.tree).includes(badge), false); h.unmount();
});
test('partial page failures and changing, duplicate or malformed pages show no partial offers', async () => {
  const first = Array.from({ length: 100 }, (_, i) => offer(`bid-${i}`));
  for (const mode of ['network', 'duplicate', 'changed', 'missing', 'context']) {
    const h = offersHarness(async config => {
      if (config.params.page === 1) return offersResult(first, 'request-1', 1, 101);
      if (mode === 'network') throw new Error('offline');
      const result = offersResult(mode === 'missing' ? [] : [offer(mode === 'duplicate' ? 'bid-0' : 'last')], 'request-1', 2, mode === 'changed' ? 102 : 101);
      if (mode === 'context') result.request.status = 'CANCELLED';
      return result;
    }); await h.settle(); assert.equal(offerCards(h.tree).length, 0); assert.match(text(h.tree), /Unable to load offers/); h.unmount();
  }
});
test('account switch and logout clear offers and selected provider without stale identity', async () => {
  const h = offersHarness(); await h.settle(); h.click('View offer'); assert.match(text(h.tree), /Actual Carpenter/);
  h.ui.user = null; h.render(); assert.equal(text(h.tree).includes('Actual Carpenter'), false);
  h.respondOffers(async () => offersResult([])); h.ui.user = { id: 'customer-2' }; h.render(); await h.settle();
  assert.equal(text(h.tree).includes('Actual Carpenter'), false); h.unmount();
});
test('late offer responses from previous customer are ignored', async () => {
  let finish;
  const h = offersHarness(() => new Promise(resolve => { finish = resolve; })); await h.settle();
  h.respondOffers(async () => offersResult([{ ...offer(), provider: { ...offer().provider, fullName: 'Current Provider' } }]));
  h.ui.user = { id: 'customer-2' }; h.render(); finish(offersResult([offer()])); await h.settle();
  assert.match(text(h.tree), /Current Provider/); assert.equal(text(h.tree).includes('Actual Carpenter'), false); h.unmount();
});
test('late offer responses cannot overwrite a newly selected request', async () => {
  let finish;
  const h = offersHarness(config => config.url.includes('request-1/') ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(offersResult([{ ...offer(), provider: { ...offer().provider, fullName: 'Second Provider' } }], 'request-2')));
  await h.settle(); h.click('Back to My Requests'); h.click('View request', 1); await h.settle();
  finish(offersResult([offer()])); await h.settle(); assert.match(text(h.tree), /Second Provider/); assert.equal(text(h.tree).includes('Actual Carpenter'), false); h.unmount();
});
test('unmount aborts offers and encoded request IDs remain internal to API calls', async () => {
  const { getMyRepairRequestOffers } = await import(requestApiUrl);
  let config;
  api.defaults.adapter = async sent => { config = sent; return { data: {}, status: 200, statusText: 'OK', headers: {}, config: sent }; };
  await getMyRepairRequestOffers('id/with?query', { status: 'REJECTED', sort: 'etaAsc', page: 2, limit: 20 });
  assert.equal(config.url, '/repair-requests/id%2Fwith%3Fquery/offers'); assert.equal(config.withCredentials, true);
  assert.deepEqual(config.params, { page: 2, limit: 20, status: 'REJECTED', sort: 'etaAsc' });
  const h = offersHarness(); const call = h.calls.find(call => call.url.endsWith('/offers')); h.unmount(); assert.equal(call.signal.aborted, true);
});
test('offer details present labeled terms and omit unsupported workflows', async () => {
  const h = offersHarness(); await h.settle(); h.click('View offer');
  assert.deepEqual(all(h.tree, node => node.type === 'dt').map(text), ['Quoted price', 'Estimated arrival', 'Warranty']);
  for (const claim of ['Days Coverage', 'background checked', 'on time', 'Visit Fee:', 'Payment Recorded']) assert.equal(text(h.tree).includes(claim), false);
  assert.equal(h.calls.some(call => call.url.includes('conversation')), false); assert.ok(h.calls.every(call => call.method === 'get')); h.unmount();
});
test('offer loader respects cancellation before any API call', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(loadAllMyRepairRequestOffers('request-1', controller.signal), /cancelled/);
});

test('real photo stays inside existing avatars and unsafe URLs fall back to initials', async () => {
  for (const url of ['https://res.cloudinary.com/example/image/upload/photo.jpg', 'javascript:alert(1)']) {
    const row = offer(); row.provider.profilePhotoUrl = url;
    const h = offersHarness(async () => offersResult([row])); await h.settle();
    const images = all(h.tree, node => node.type === 'img');
    assert.equal(images.length, url.startsWith('https:') ? 1 : 0);
    if (images.length) assert.equal(images[0].props.src, url);
    h.click('View offer'); assert.equal(all(h.tree, node => node.type === 'img').length, images.length); h.unmount();
  }
});
test('historical offers display recorded status without enabling booking', async () => {
  const row = { ...offer(), status: 'ACCEPTED' };
  const result = offersResult([row]); result.request.status = 'EXPIRED'; result.request.biddingDeadline = '2020-01-01T00:00:00Z'; result.request.biddingDeadlinePassed = true;
  const h = offersHarness(async () => result); await h.settle(); assert.match(text(h.tree), /Accepted/); h.click('View offer');
  assert.equal(selectionButton(h), undefined);
  assert.equal(text(h.tree).includes('Appointment'), false); h.unmount();
});


test('cancellation requires confirmation, deduplicates submissions and refreshes retained offers and requests', async () => {
  let row = { ...request('request-2'), description: 'Repair the second door', biddingDeadline: '2099-01-01T00:00:00Z', canCancel: true, bidCount: 1, media: [] };
  const other = { ...request(), biddingDeadline: null, canCancel: true };
  const response = Promise.withResolvers();
  const h = harness(config => {
    if (config.method === 'post') return response.promise;
    return config.url === '/repair-requests' ? pageResult([other, row]) : { request: row };
  }, null, async () => offersResult([offer()], row.id));
  try {
    await h.settle();
    assert.deepEqual(cardIds(h.tree), [other.id, row.id]);
    h.click('Cancel Request', 1);
    const dialog = () => all(h.tree, node => node.props?.role === 'dialog')[0];
    assert.match(text(dialog()), /Repair the second door/);
    assert.match(text(dialog()), /conversations will become read-only/);
    assert.match(text(h.tree), /My Requests/);
    assert.ok(h.calls.every(call => call.url === '/repair-requests'));
    h.click('Keep Request');
    assert.equal(dialog(), undefined);
    assert.ok(h.calls.every(call => call.method === 'get'));

    h.click('Cancel Request', 1);
    const confirm = all(dialog(), node => node.type === 'button' && text(node) === 'Cancel Request')[0];
    confirm.props.onClick();
    confirm.props.onClick();
    h.render();
    assert.equal(all(dialog(), node => node.type === 'button' && text(node) === 'Cancelling…')[0].props.disabled, true);
    await h.settle();
    const posts = h.calls.filter(call => call.method === 'post');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, '/repair-requests/request-2/cancel');
    assert.equal(posts[0].withCredentials, true);
    assert.doesNotMatch(text(h.tree), /Repair request cancelled\./);
    row = { ...row, status: 'CANCELLED', canCancel: false };
    response.resolve({ request: row, alreadyCancelled: false });
    await h.settle();
    assert.match(text(h.tree), /Repair request cancelled\./);
    await h.settle();
    assert.deepEqual(cardIds(h.tree), [other.id]);
    assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Cancel Request').length, 1);
    assert.equal(h.calls.filter(call => call.url.endsWith('/offers')).length, 0);
    h.click('Completed / Closed');
    assert.deepEqual(cardIds(h.tree), [row.id]);
    assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Cancel Request').length, 0);
    assert.match(text(h.tree), /Cancelled.*View details/);
    h.click('View details');
    await h.settle();
    assert.match(text(offerCards(h.tree)[0]), /Pending at cancellation/);
    h.click('View offer');
    assert.equal(all(h.tree, node => node.type === 'button' && text(node).startsWith('Hire ')).length, 0);
  } finally {
    h.unmount();
  }
});

test('cancellation visibility and failures follow server eligibility without reporting false success', async () => {
  for (const status of ['CANCELLED', 'COMPLETED', 'CONFIRMED', 'EXPIRED', 'OPEN']) {
    const row = { ...request('request-1', status), canCancel: false, media: [] };
    const h = harness(config => config.url === '/repair-requests' ? pageResult([row]) : { request: row });
    await h.settle();
    if (['CANCELLED', 'COMPLETED', 'EXPIRED'].includes(status)) h.click('Completed / Closed');
    assert.deepEqual(cardIds(h.tree), [row.id]);
    assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Cancel Request').length, 0);
    h.unmount();
  }
  for (const status of [undefined, 401, 409, 500]) {
    let row = { ...request(), biddingDeadline: null, canCancel: true, media: [] };
    const h = harness(config => {
      if (config.method === 'post') {
        if (status === 409) row = { ...row, status: 'CONFIRMED', canCancel: false };
        throw failure(status);
      }
      return config.url === '/repair-requests' ? pageResult([row]) : { request: row };
    });
    await h.settle();
    h.click('Cancel Request');
    h.click('Cancel Request', 1);
    await h.settle();
    assert.doesNotMatch(text(h.tree), /Repair request cancelled\./);
    assert.match(text(h.tree), status === 401 ? /session has expired/ : status === 409 ? /can no longer be cancelled/ : /Unable to confirm cancellation/);
    assert.equal(h.actions.length, status === 401 ? 1 : 0);
    assert.equal(all(h.tree, node => node.props?.role === 'dialog').length, status === 409 ? 0 : 1);
    h.unmount();
  }
});


test('eligible request details retain Compare Offers behavior without a duplicate cancellation action', async () => {
  const row = { ...request(), biddingDeadline: null, canCancel: true, media: [] };
  const h = harness(config => config.url === '/repair-requests' ? pageResult([row]) : { request: row });
  await h.settle();
  h.click('View request');
  await h.settle();
  assert.match(text(h.tree), /Request details/);
  assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Cancel Request').length, 0);
  h.unmount();
});


test('effective bidding status uses the exact deadline boundary and preserves lifecycle status', () => {
  const deadline = '2026-11-20T12:00:00+05:00';
  const cutoff = Date.parse('2026-11-20T07:00:00Z');
  const open = { ...request(), biddingDeadline: deadline, canCancel: true };
  assert.equal(requestPresentation(open, cutoff - 1).statusLabel, 'Open');
  for (const asOf of [cutoff, cutoff + 1]) {
    const display = requestPresentation(open, asOf);
    assert.equal(display.status, 'OPEN');
    assert.equal(display.statusLabel, 'Bidding Closed');
    assert.equal(display.canCancel, false);
    assert.equal(display.biddingClosesIn, null);
  }
  assert.equal(requestPresentation(open, cutoff - 1).canCancel, true);
  assert.equal(requestPresentation({ ...open, biddingDeadline: null }, cutoff).canCancel, true);
  for (const [status, label] of [
    ['BIDDING_CLOSED', 'Bidding Closed'], ['CANCELLED', 'Cancelled'],
    ['CONFIRMED', 'Booked'], ['IN_PROGRESS', 'In Progress'],
    ['COMPLETED', 'Completed'], ['EXPIRED', 'Expired'],
  ]) {
    assert.equal(requestPresentation({ ...open, status }, cutoff + 1).statusLabel, label);
  }
});

test('request cards and details use the same bidding label and retain existing offers and cancellation eligibility', async () => {
  for (const [status, deadline, label, canCancel] of [
    ['OPEN', '2099-01-01T00:00:00Z', 'Open', true],
    ['OPEN', '2020-01-01T00:00:00Z', 'Bidding Closed', false],
    ['BIDDING_CLOSED', '2020-01-01T00:00:00Z', 'Bidding Closed', false],
    ['CONFIRMED', '2020-01-01T00:00:00Z', 'Booked', false],
    ['CANCELLED', '2020-01-01T00:00:00Z', 'Cancelled', false],
    ['COMPLETED', '2020-01-01T00:00:00Z', 'Completed', false],
  ]) {
    const row = { ...request('request-1', status), biddingDeadline: deadline, canCancel, bidCount: 1, media: [] };
    const h = harness(config => config.url === '/repair-requests' ? pageResult([row]) : { request: row },
      null, async () => offersResult([offer()]));
    try {
      await h.settle();
      if (['CANCELLED', 'COMPLETED'].includes(status)) h.click('Completed / Closed');
      assert.ok(text(cards(h.tree)[0]).includes(label));
      if (['OPEN', 'BIDDING_CLOSED'].includes(status)) assert.match(text(cards(h.tree)[0]), /1 offer received/);
      else assert.doesNotMatch(text(cards(h.tree)[0]), /offer received|Offers close/);
      assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'Cancel Request').length, Number(canCancel));
      h.click(['CANCELLED', 'COMPLETED'].includes(status) ? 'View details' : status === 'CONFIRMED' ? 'View request' : 'Compare offers');
      await h.settle();
      const [badge] = all(h.tree, node => node.type === 'span' && text(node) === label);
      assert.equal(text(badge).split(' · ')[0], label);
      if (status === 'CONFIRMED') assert.doesNotMatch(text(h.tree), /Booking confirmed|Select provider/);
      else assert.match(text(h.tree), /Actual Carpenter/);
    } finally {
      h.unmount();
    }
  }
});


test('an already-loaded card hides cancellation at its deadline without another request', async t => {
  const cutoff = Date.parse('2026-11-20T07:00:00Z');
  let now = cutoff - 1;
  t.mock.method(Date, 'now', () => now);
  const row = { ...request(), biddingDeadline: '2026-11-20T12:00:00+05:00', canCancel: true, hasAcceptedBidOrBooking: false };
  const h = harness(async () => pageResult([row]));
  try {
    await h.settle();
    assert.match(text(cards(h.tree)[0]), /Open.*Cancel Request/);
    const [timer] = h.timers.values();
    assert.equal(timer.delay, 1);
    now = cutoff;
    timer.callback();
    h.render();
    assert.deepEqual(cardIds(h.tree), []);
    h.click('Expired 1');
    assert.deepEqual(cardIds(h.tree), [row.id]);
    assert.match(text(cards(h.tree)[0]), /Bidding Closed/);
    assert.doesNotMatch(text(cards(h.tree)[0]), /Cancel Request/);
    assert.equal(h.calls.length, 1);
  } finally {
    h.unmount();
  }
});


test('expired tab uses the deadline and booking indicator with exclusive grouping and retained offers', async () => {
  const future = '2099-01-01T00:00:00Z';
  const fixture = (id, status, hasAcceptedBidOrBooking = false) =>
    ({ ...request(id, status), hasAcceptedBidOrBooking, canCancel: false });
  const rows = [
    { ...fixture('future', 'OPEN'), biddingDeadline: future, canCancel: true },
    fixture('elapsed', 'OPEN'),
    fixture('closed-bidding', 'BIDDING_CLOSED'),
    { ...fixture('no-deadline', 'OPEN'), biddingDeadline: null },
    fixture('accepted', 'OPEN', true),
    fixture('booking', 'BIDDING_CLOSED', true),
    fixture('confirmed', 'CONFIRMED', true),
    fixture('cancelled', 'CANCELLED'),
    fixture('completed', 'COMPLETED', true),
    fixture('finalized', 'EXPIRED'),
  ];
  const h = harness(config => config.url === '/repair-requests'
    ? pageResult(rows) : { request: { ...rows[1], media: [] } },
  null, async () => offersResult([offer()], 'elapsed'));
  try {
    await h.settle();
    assert.deepEqual(cardIds(h.tree), ['future', 'no-deadline', 'accepted', 'booking', 'confirmed']);
    assert.match(text(h.tree), /Active 5\b/);
    h.click('Completed / Closed');
    assert.deepEqual(cardIds(h.tree), ['cancelled', 'completed', 'finalized']);
    h.click('Expired 2');
    assert.deepEqual(cardIds(h.tree), ['elapsed', 'closed-bidding']);
    for (const card of cards(h.tree)) {
      assert.match(text(card), /Bidding Closed.*Offers closed/);
      assert.doesNotMatch(text(card), /Cancel Request|Renew Request/);
    }
    h.click('View request');
    await h.settle();
    assert.match(text(h.tree), /Bidding Closed/);
    assert.match(text(h.tree), /Actual Carpenter/);
  } finally {
    h.unmount();
  }
});

test('visibility restoration catches up when a deadline timer was throttled', async t => {
  let now = Date.parse('2026-11-20T07:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const row = { ...request('closed', 'BIDDING_CLOSED'), biddingDeadline: new Date(now + 1000).toISOString(),
    hasAcceptedBidOrBooking: false };
  const h = harness(async () => pageResult([row]));
  try {
    await h.settle();
    assert.deepEqual(cardIds(h.tree), [row.id]);
    assert.equal(h.timers.size, 1);
    now += 1000;
    h.listeners.get('visibilitychange')();
    h.render();
    assert.deepEqual(cardIds(h.tree), []);
    assert.equal(h.timers.size, 0);
    h.click('Expired 1');
    assert.deepEqual(cardIds(h.tree), [row.id]);
    assert.equal(h.calls.length, 1);
  } finally {
    h.unmount();
  }
});

const selectionDeadline = '2020-01-01T00:00:00Z';
const acceptance = (httpStatus = 201) => ({
  httpStatus, request: { id: 'request-1', status: 'CONFIRMED' },
  acceptedBid: { id: 'bid-1', status: 'ACCEPTED' },
  job: { id: 'existing-job', status: 'CONFIRMED', confirmedAt: '2026-11-21T01:00:00Z' },
});

function selectionHarness({ status = 'OPEN', deadline = selectionDeadline, post, confirmed = false, quote = offer() } = {}) {
  let booked = confirmed;
  const h = harness(async config => {
    if (config.method === 'post') return post(() => { booked = true; });
    const row = { ...request('request-1', booked ? 'CONFIRMED' : status), biddingDeadline: deadline, media: [] };
    return config.url === '/repair-requests' ? pageResult([row]) : { request: row };
  }, null, async () => {
    const winner = { ...quote, status: booked ? 'ACCEPTED' : 'PENDING' };
    const competitor = { ...offer('bid-2', 'other'), status: booked ? 'REJECTED' : 'PENDING' };
    competitor.provider.fullName = 'Other Carpenter';
    const data = offersResult(booked ? [competitor, winner] : [winner, competitor]);
    Object.assign(data.request, {
      status: booked ? 'CONFIRMED' : status, hasJob: booked, selectedBidId: booked ? winner.id : null,
      biddingDeadline: deadline, biddingDeadlinePassed: deadline ? true : null,
    });
    return data;
  }, '?request=request-1');
  const commitment = {
    id: 'existing-job', requestId: 'request-1', acceptedBidId: quote.id, status: 'CONFIRMED',
    agreedPrice: '3200.50', warranty: { durationDays: 14, coverage: 'WORKMANSHIP_ONLY', status: 'AWAITING_COMPLETION' },
  };
  h.ui.booking = id => id === commitment.id ? commitment : null;
  h.ui.bookings = () => ({ bookings: [commitment], pagination: { totalPages: 1 } });
  return h;
}
const selectionButton = h => all(h.tree, node => node.type === 'button' && text(node) === 'Select provider')[0];

for (const [days, warranty, minutes, eta] of [
  [30, '30 days · Workmanship only', 45, '45 minutes'],
  [0, 'No warranty', null, 'Not provided'],
  [null, 'Warranty not specified', 0, '0 minutes'],
  [undefined, 'Warranty not specified', 1, '1 minute'],
]) test(`offer terms stay consistent through confirmation for warranty ${days} and ETA ${minutes}`, async () => {
  const quote = { ...offer(), warrantyDays: days, etaMinutes: minutes, price: '98765432101234567890.012345' };
  quote.provider.fullName = 'Long provider name '.repeat(8).trim();
  const h = selectionHarness({ status: 'BIDDING_CLOSED', quote });
  await h.settle();
  const check = node => {
    assert.ok(text(node).includes(quote.provider.fullName));
    assert.match(text(node), /Carpenter/);
    assert.deepEqual(all(node, item => item.type === 'dd').map(text), [
      'PKR 98,765,432,101,234,567,890.012345',
      minutes === null ? eta : eta + ' Provider estimate only. Arrival time may vary.',
      warranty,
    ]);
    assert.equal(text(node).match(/Estimated arrival/g)?.length, 1);
    assert.equal(text(node).match(/Provider estimate only. Arrival time may vary/g)?.length ?? 0, Number(minutes !== null));
    assert.doesNotMatch(text(node), /Not available|Other Carpenter/);
  };
  check(offerCards(h.tree)[0]);
  h.click('View offer');
  check(h.tree);
  h.click('Select provider');
  const [dialog] = all(h.tree, n => n.type === 'dialog');
  check(dialog);
  for (const attr of ['aria-labelledby', 'aria-describedby']) {
    assert.ok(dialog.props[attr]);
    assert.equal(all(dialog, n => n.props.id === dialog.props[attr]).length, 1);
  }
  h.click('Cancel');
  assert.ok(h.calls.every(call => call.method === 'get'));
  h.unmount();
});

test('confirmation dialog shows the quote and Cancel performs no write', async () => {
  const h = selectionHarness({ status: 'BIDDING_CLOSED' });
  await h.settle();
  h.click('View offer');
  assert.equal(selectionButton(h).props.disabled, false, 'elapsed deadline still permits selection');
  const actions = all(h.tree, node => node.type === 'button' && /^(Select provider|Hire )/.test(text(node)));
  assert.equal(actions.length, 1);
  const [summary] = all(h.tree, node => node.type === 'aside');
  assert.match(text(summary), /Offer summary.*Select provider Open inbox/);
  assert.equal(all(summary, node => node.type === 'a')[0].props.to, '/messages');
  assert.equal(all(h.tree, node => node.type === 'button' && /Back to offers/.test(text(node))).length, 1);
  assert.match(text(h.tree), /Offer details.*Approved skills.*Carpenter.*Offer summary.*Customer reviews/);
  h.click('Select provider');
  const [dialog] = all(h.tree, node => node.type === 'dialog');
  assert.match(text(dialog), /Confirm Provider Selection.*Actual Carpenter Carpenter.*PKR 2,500\.123456789123456789.*Estimated arrival 45 minutes.*Warranty not specified/);
  h.click('Cancel');
  assert.equal(all(h.tree, node => node.type === 'dialog').length, 0);
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
  h.unmount();
});

for (const httpStatus of [201, 200]) test(`selection ${httpStatus} is deduplicated and refreshes confirmed offers`, async () => {
  const pending = Promise.withResolvers();
  const h = selectionHarness({ post: async booked => {
    await pending.promise;
    booked();
    return acceptance(httpStatus);
  } });
  await h.settle();
  h.click('View offer');
  h.click('Select provider');
  const button = all(h.tree, node => node.type === 'button' && text(node) === 'Confirm Selection')[0];
  const first = button.props.onClick();
  await button.props.onClick();
  h.render();
  const loading = all(h.tree, node => node.type === 'button' && text(node) === 'Confirming…')[0];
  assert.equal(loading.props.disabled, true);
  const posts = h.calls.filter(call => call.method === 'post');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, '/repair-requests/request-1/offers/bid-1/accept');
  assert.equal(posts[0].withCredentials, true);
  assert.deepEqual(JSON.parse(posts[0].data), {});
  pending.resolve();
  await first;
  h.render();
  assert.match(text(h.tree), /Booking confirmed/);
  assert.equal(all(h.tree, node => node.type === 'a' && text(node) === 'View booking')[0]?.props.to, '/bookings/existing-job');
  await h.settle();
  assert.match(text(h.tree), /Booking confirmed.*Actual Carpenter/);
  assert.match(text(h.tree), /Not selected/);
  assertSelectedOffer(h);
  assert.equal(h.calls.filter(call => call.url.endsWith('/offers')).length, 2);
  h.click('View offer');
  assert.equal(selectionButton(h), undefined);
  h.unmount();
});

function assertSelectedOffer(h) {
  const [card] = all(h.tree, node => node.props['aria-label'] === 'Your provider');
  assert.match(text(card), /Actual Carpenter.*View provider details/);
  assert.doesNotMatch(text(card), /Other Carpenter|Estimated arrival|Quoted price|jobs completed|Selected provider/);
  assert.doesNotMatch(text(h.tree), /Sort offers|Before booking|Select provider/);
  const [history] = all(h.tree, node => node.type === 'details' && text(node).includes('Other offers'));
  assert.ok(!history.props.open);
  assert.match(text(history), /Other offers \(1\).*Other Carpenter.*Not selected/);
  assert.deepEqual(all(h.tree, node => node.props.type === 'BID').map(node => node.props.id), ['bid-1', 'bid-2']);
}

test('a confirmed direct link restores the winner and blocks another selection', async () => {
  const h = selectionHarness({ confirmed: true });
  const page = h.ui.bookings;
  h.ui.bookings = params => params.page === 1 ? { bookings: [], pagination: { totalPages: 2 } } : page();
  await h.settle();
  assert.match(text(h.tree), /Loading booking details/);
  await h.settle();
  assert.match(text(h.tree), /Agreed price PKR 3,200.50 Warranty 14 days · Workmanship only/);
  assert.equal(all(h.tree, node => node.type === 'a' && text(node) === 'View booking')[0].props.to, '/bookings/existing-job');
  assert.match(text(h.tree), /Booking confirmed.*Actual Carpenter/);
  assertSelectedOffer(h);
  h.click('View offer');
  assert.equal(selectionButton(h), undefined);
  assert.match(text(h.tree), /already been assigned to another provider/);
  assert.equal(all(h.tree, node => node.type === 'div' && node.props.className?.includes('ring-emerald-700')).length, 0);
  h.click('Back to offers');
  assertSelectedOffer(h);
  h.click('View provider details');
  assert.match(text(h.tree), /Actual Carpenter.*Quoted price/);
  assert.equal(all(h.tree, node => node.type?.name === 'SelectedProviderBadge').length, 1);
  assert.equal(selectionButton(h), undefined);
  h.click('Back to offers');
  h.click('Back to My Requests');
  h.click('View request');
  await h.settle();
  assertSelectedOffer(h);
  assert.equal(h.calls.some(call => call.method === 'post'), false);
  h.unmount();
});

test('null deadlines and terminal request states prevent selection', async () => {
  for (const config of [{ deadline: null }, { status: 'CANCELLED' }, { status: 'EXPIRED' }]) {
    const h = selectionHarness(config);
    await h.settle();
    h.click('View offer');
    assert.equal(selectionButton(h), undefined);
    h.unmount();
  }
});

test('conflicts and uncertain results reconcile without false success or automatic retries', async () => {
  for (const [status, pattern] of [
    [400, /selection could not be submitted/], [401, /session has expired/], [403, /do not have permission/],
    [404, /request or offer is no longer available/], [409, /provider is no longer available for selection/],
    [null, /couldn't confirm the result/],
  ]) {
    const h = selectionHarness({ post: async () => {
      if (!status) throw new Error('PRIVATE');
      const error = failure(status);
      error.response.data = { message: status === 409 ? 'This provider is no longer eligible for this request.' : 'PRIVATE' };
      throw error;
    } });
    await h.settle();
    h.click('View offer');
    h.click('Select provider');
    h.click('Confirm Selection');
    await h.settle();
    await h.settle();
    assert.match(text(h.tree), pattern);
    assert.doesNotMatch(text(h.tree), /Booking confirmed|PRIVATE/);
    assert.equal(h.calls.filter(call => call.method === 'post').length, 1);
    assert.equal(h.calls.filter(call => call.url.endsWith('/offers')).length, [404, 409, null].includes(status) ? 2 : 1);
    if (status === 401) assert.ok(h.actions.some(action => action.type === 'restoreSession'));
    h.unmount();
  }
});

test('a conflicting selection refreshes and displays the committed winner', async () => {
  const h = selectionHarness({ post: async booked => {
    booked();
    throw failure(409);
  } });
  await h.settle();
  h.click('View offer', 1);
  h.click('Select provider');
  h.click('Confirm Selection');
  await h.settle();
  await h.settle();
  assert.match(text(h.tree), /Booking confirmed.*Actual Carpenter/);
  h.unmount();
});

test('an emergency alert query switches the selected offers when the customer route stays mounted', async () => {
  const h=harness(async config=>config.url==='/repair-requests'
    ?pageResult([request('request-1'),request('request-2')])
    :{request:{...request(config.url.split('/').at(-1)),media:[]}},null,
    async config=>offersResult([],config.url.split('/').at(-2)),'?request=request-1');
  await h.settle();
  h.ui.location={state:null,search:'?request=request-2'};
  h.render();await h.settle();await h.settle();
  assert.ok(h.calls.some(call=>call.url==='/repair-requests/request-2/offers'));
  assert.ok(h.calls.some(call=>call.url==='/repair-requests/request-2'));
  assert.equal(h.calls.some(call=>call.method!=='get'),false);
  h.unmount();
});

test('emergency feedback distinguishes initial discovery from both bidding outcomes using server time', () => {
  const row = { ...request(), isEmergency: true, canCancel: true };
  const initial = requestPresentation({ ...row, emergencyFeedback: 'NO_INITIAL_MATCH' });
  assert.match(initial.emergencyMessage, /may still discover/);
  assert.equal(initial.statusLabel, 'Open');
  const closed = requestPresentation({ ...row, status: 'BIDDING_CLOSED', emergencyFeedback: 'NO_BIDS' });
  assert.match(closed.emergencyMessage, /no pending offers.*cancel.*Request New Service/);
  assert.equal(closed.canCancel, true);
  assert.match(requestPresentation({ ...row, emergencyFeedback: 'REVIEW_BIDS' }).emergencyMessage, /select an eligible provider/);
  assert.equal(requestPresentation({ ...row, status: 'CANCELLED', emergencyFeedback: 'NO_BIDS' }).emergencyMessage, null);
});

test('search includes later pages, combines with status and keeps historical offers reachable', async () => {
  const first = Array.from({ length: 100 }, (_, i) => request('old-' + i));
  const last = { ...request('new', 'CONFIRMED'), description: 'Fix kitchen shelves', bidCount: 3 };
  const h = harness(async config => config.params.page === 1 ? pageResult(first, 1, 101) : pageResult([last], 2, 101));
  const change = (type, value) => {
    all(h.tree, node => node.type === type)[0].props.onChange({ target: { value } });
    h.render();
  };
  try {
    await h.settle();
    change('input', '  KITCHEN ');
    assert.deepEqual(cardIds(h.tree), ['new']);
    assert.match(text(cards(h.tree)[0]), /View booking.*Chat.*View request/);
    assert.doesNotMatch(text(cards(h.tree)[0]), /offers received|Offers close/);
    change('select', 'Bidding Closed');
    assert.match(text(h.tree), /No matching requests/);
    change('input', 'Carpenter');
    assert.equal(cards(h.tree).length, 100);
    h.click('Clear filters');
    assert.equal(cards(h.tree).length, 101);
  } finally {
    h.unmount();
  }
});

test('expired and historical actions preserve details and inbox access without implying a new chat', async () => {
  const elapsed = { ...request('elapsed'), hasAcceptedBidOrBooking: false };
  const h = harness(async () => pageResult([elapsed, request('done', 'COMPLETED'), request('cancel', 'CANCELLED')]));
  try {
    await h.settle();
    h.click('Expired 1');
    const [expired] = cards(h.tree);
    assert.match(text(expired), /Bidding Closed.*Offers closed on.*View request.*View messages/);
    assert.doesNotMatch(text(expired), /Submitted|Chat/);
    h.click('Completed / Closed 2');
    for (const card of cards(h.tree)) {
      assert.match(text(card), /Submitted.*View details.*View messages/);
      assert.equal(all(card, node => node.props?.to === '/messages').length, 1);
      assert.doesNotMatch(text(card), /Offers closed|Chat/);
    }
    const filter = all(h.tree, node => node.type === 'select')[0];
    filter.props.onChange({ target: { value: 'Cancelled' } });
    h.render();
    assert.deepEqual(cardIds(h.tree), ['cancel']);
  } finally {
    h.unmount();
  }
});

test('offer summaries appear once and labels respect bidding and messaging limits', async () => {
  const rows = [0, 1, 3].map(bidCount => ({ ...request('open-' + bidCount), biddingDeadline: '2099-01-01', bidCount }));
  rows.push({ ...request('legacy'), biddingDeadline: null, bidCount: 1 },
    { ...request('closed', 'BIDDING_CLOSED'), bidCount: 2 },
    { ...request('busy', 'IN_PROGRESS'), bidCount: 4 });
  const h = harness(async () => pageResult(rows));
  try {
    await h.settle();
    const summaries = cards(h.tree).map(text);
    assert.match(summaries[0], /No offers yet.*View request Chat/);
    assert.match(summaries[1], /1 offer received.*Compare offers Chat/);
    assert.match(summaries[2], /3 offers received.*Compare offers Chat/);
    assert.equal(summaries[2].match(/offers received/g).length, 1);
    assert.match(summaries[3], /1 offer received.*View request Chat/);
    assert.match(summaries[4], /2 offers received.*Compare offers View messages/);
    assert.doesNotMatch(summaries[5], /offers received|No offers/);
    assert.equal(h.calls.length, 1);
  } finally {
    h.unmount();
  }
});

test('direct card selection confirms the chosen bid and protects the winner', async () => {
  const h = selectionHarness({ status: 'BIDDING_CLOSED', post: booked => {
    booked();
    return acceptance(201);
  } });
  await h.settle();
  h.click('Select provider', 1);
  assert.match(text(all(h.tree, node => node.type === 'dialog')[0]), /Other Carpenter/);
  h.click('Cancel');
  assert.ok(h.calls.every(call => call.method === 'get'));
  h.click('Select provider');
  await all(h.tree, node => node.type === "button" && text(node) === "Confirm Selection")[0].props.onClick();
  h.render();
  await h.settle();
  assertSelectedOffer(h);
  assert.equal(selectionButton(h), undefined);
  h.unmount();
});

test('a mismatched commitment cannot supply terms or a booking link and can be retried', async () => {
  const h = selectionHarness({ confirmed: true });
  const good = h.ui.bookings;
  h.ui.bookings = () => ({ bookings: [{ ...good().bookings[0], acceptedBidId: 'wrong' }], pagination: { totalPages: 1 } });
  await h.settle();
  await h.settle();
  assert.match(text(h.tree), /Unable to load all booking details/);
  assert.doesNotMatch(text(h.tree), /Agreed price|View booking|Select provider/);
  h.ui.bookings = good;
  h.click('Try again');
  await h.settle();
  await h.settle();
  assert.match(text(h.tree), /Agreed price PKR 3,200.50/);
  h.unmount();
});
