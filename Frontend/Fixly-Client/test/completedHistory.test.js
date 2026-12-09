import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const apiUrl = url((await read('../src/api/axiosInstance.js')).replace("'axios'", JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const requestUrl = url((await read('../src/api/repairRequestApi.js')).replace('"./axiosInstance.js"', JSON.stringify(apiUrl)));
const utilsUrl = url((await read('../src/utils/completedHistory.js'))
  .replace("'./reviews.js'", JSON.stringify(import.meta.resolve('../src/utils/reviews.js'))).replace("'../api/repairRequestApi.js'", JSON.stringify(requestUrl)));
const { completedRepairPresentation, warrantyPresentation, historyDate, loadCompletedHistory, HISTORY_TIME_ZONE } = await import(utilsUrl);
const hooks = url('export const useState=v=>globalThis.historyUI.useState(v);export const useEffect=(fn,deps)=>globalThis.historyUI.useEffect(fn,deps);');
const redux = url('export const useSelector=fn=>fn({auth:{user:globalThis.historyUI.user}});export const useDispatch=()=>globalThis.historyUI.dispatch;');
const auth = url("export const selectCurrentUser=s=>s.auth.user;export const restoreSession=()=>({type:'restoreSession'});");
let hookSource = await read('../src/hooks/useCompletedHistory.js');
for (const [specifier, target] of Object.entries({ react: hooks, 'react-redux': redux, '../store/authSlice.js': auth, '../api/repairRequestApi.js': requestUrl, '../utils/completedHistory.js': utilsUrl })) hookSource = hookSource.replace(`'${specifier}'`, JSON.stringify(target));
const hookUrl = url(hookSource);
const source = await read('../src/pages/customer/CustomerHistoryPage.jsx');
let code = source;
for (const [specifier, target] of Object.entries({ '../../components/reviews/BookingReviewActions.jsx': url('export default function BookingReviewActions() { return null; }'), react: hooks, 'react-router-dom': url("export const Link='a';export const useNavigate=()=>globalThis.historyUI.navigate;"), '../../hooks/useCompletedHistory.js': hookUrl, '../../utils/completedHistory.js': utilsUrl, '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js') })) code = code.replace(`'${specifier}'`, JSON.stringify(target));
const transformed = await transformWithOxc(code, 'CustomerHistoryPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Page } = await import(url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
const rawText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(rawText).join(' ') : node?.props ? rawText(node.props.children) : '';
const text = node => rawText(node).replace(/\s+/g, ' ').trim();
function all(node, predicate) { if (Array.isArray(node)) return node.flatMap(child => all(child, predicate)); if (!node || typeof node !== 'object') return []; return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)]; }
const uuid = '11111111-1111-4111-8111-111111111111', secondId = '22222222-2222-4222-8222-222222222222';
const DAY = 86400000;
function fixture(id = uuid) {
  return { id, categoryId: 'category-real', category: { id: 'category-real', name: 'Carpenter' }, description: 'Actual repaired wooden door', status: 'COMPLETED', serviceArea: 'Islamabad', detailedAddress: 'Fixture service address',
    completedJob: { id: `job-${id}`, completedAt: '2026-10-05T12:00:00.000Z', acceptedBidPrice: '9999.99', otherBidPrices: ['2600.5'],
      provider: { fullName: 'Fixture Booked Provider', profilePhotoUrl: 'https://example.test/photo.jpg', isVerified: true, completedJobsCount: 12, ratingAverage: 4.5, ratingCount: 2 },
      payment: { amount: '2500.25', status: 'PAID', method: 'WALLET', walletProvider: 'JAZZCASH', paidAt: '2026-10-06T12:00:00.000Z' },
      customerRating: { stars: 4, writtenReview: 'Saved customer review', createdAt: '2026-10-06T13:00:00Z' },
      warranty: { issuedAt: new Date(Date.now() - 5 * DAY).toISOString(), expiresAt: new Date(Date.now() + 25 * DAY).toISOString(), status: 'ACTIVE' },
    },
  };
}
const resultPage = (requests, page = 1, total = requests.length) => ({ requests, pagination: { page, limit: 100, total, totalPages: Math.ceil(total / 100) } });
const failure = status => Object.assign(new Error('private diagnostic'), { response: { status } });
function harness({ records = [fixture()], respond } = {}) {
  let cursor = 0, tree, effects = [], response = respond, prints = 0;
  const slots = [], calls = [], actions = [], navigation = [], listeners = new Map();
  const fallback = config => config.url === '/repair-requests' ? resultPage(records) : { request: records.find(record => record.id === config.url.split('/').at(-1)) };
  api.defaults.adapter = async config => { calls.push(config); return { data: response ? await response(config, fallback) : fallback(config), status: 200, statusText: 'OK', headers: {}, config }; };
  globalThis.window = { print: () => { prints += 1; }, addEventListener: (event, fn) => listeners.set(event, fn), removeEventListener: (event, fn) => { if (listeners.get(event) === fn) listeners.delete(event); } };
  const ui = { user: { id: 'customer-1', role: 'CUSTOMER' }, dispatch: action => actions.push(action), navigate: (...args) => navigation.push(args),
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }]; },
    useEffect(callback, deps) { const index = cursor++; const old = slots[index]; if (!old || deps.some((value, i) => value !== old.deps[i])) { old?.cleanup?.(); const effect = { deps }; slots[index] = effect; effects.push(() => { effect.cleanup = callback(); }); } },
  };
  function render() { cursor = 0; effects = []; globalThis.historyUI = ui; tree = Page(); effects.forEach(run => run()); return tree; }
  render();
  return { calls, actions, navigation, ui, render, get tree() { return tree; }, get prints() { return prints; }, respond(fn) { response = fn; },
    async settle() { await new Promise(resolve => setTimeout(resolve, 0)); render(); },
    button(label, index = 0) { return all(tree, node => node.type === 'button' && text(node) === label)[index]; },
    click(label, index = 0) { const node = this.button(label, index); assert.ok(node, label); node.props.onClick(); render(); },
    focus() { listeners.get('focus')?.(); render(); },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}

test('real history list opts in explicitly and displays completion, provider, amount and category', async () => {
  const h = harness(); assert.match(text(h.tree), /Loading repair history/); await h.settle();
  for (const value of ['Carpenter', 'Actual repaired wooden door', 'Fixture Booked Provider', '2500.25', 'JazzCash', historyDate(fixture().completedJob.completedAt)]) assert.ok(text(h.tree).includes(value), value);
  assert.deepEqual(h.calls[0].params, { history: 'completed', page: 1, limit: 100 }); assert.equal(h.calls[0].withCredentials, true); assert.equal(h.calls[0].method, 'get'); h.unmount();
});
test('empty history keeps table headers and shows no sample fallback records', async () => {
  const h = harness({ records: [] }); await h.settle(); assert.match(text(h.tree), /No completed repairs yet/); assert.match(text(h.tree), /Job Details/); assert.equal(h.button('View Details'), undefined);
  for (const fake of ['FX-', 'Bilal Ahmed', 'Usman Tariq', 'Washing machine', 'AC Repair']) assert.equal(text(h.tree).includes(fake), false); h.unmount();
});
test('all history pages are fetched without silently hiding records', async () => {
  const first = Array.from({ length: 100 }, (_, i) => fixture(`id-${i}`)); const last = fixture('last'); last.description = 'Last page actual repair';
  const h = harness({ respond: config => config.params.page === 1 ? resultPage(first, 1, 101) : resultPage([last], 2, 101) }); await h.settle();
  assert.equal(h.calls.length, 2); assert.equal(all(h.tree, node => node.type === 'button' && text(node) === 'View Details').length, 101); assert.match(text(h.tree), /Last page actual repair/); h.unmount();
});
test('partial pagination failure shows an error instead of an incomplete history and retries on focus', async () => {
  const h = harness({ respond: config => { if (config.params.page === 2) throw failure(500); return resultPage(Array.from({ length: 100 }, (_, i) => fixture(`id-${i}`)), 1, 101); } }); await h.settle();
  assert.match(text(h.tree), /Unable to load repair history/); assert.equal(h.button('View Details'), undefined);
  h.respond(() => resultPage([fixture()])); h.focus(); await h.settle(); assert.ok(h.button('View Details')); h.unmount();
});
test('non-completed requests and missing completed jobs are never displayed as completed work', async () => {
  for (const status of ['DRAFT', 'OPEN', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS', 'CANCELLED', 'EXPIRED']) {
    const record = fixture(); record.status = status; const h = harness({ records: [record] }); await h.settle(); assert.match(text(h.tree), /Unable to load repair history/); assert.equal(h.button('View Details'), undefined); h.unmount();
  }
  const record = fixture(); record.completedJob = null; const h = harness({ records: [record] }); await h.settle(); assert.equal(h.button('View Details'), undefined); h.unmount();
});
test('detail uses selected request UUID internally with the completed-history selector', async () => {
  const h = harness(); await h.settle(); h.click('View Details'); assert.match(text(h.tree), /Loading repair details/); assert.equal(h.button('Print Receipt').props.disabled, true); await h.settle();
  assert.equal(h.calls.at(-1).url, `/repair-requests/${uuid}`); assert.deepEqual(h.calls.at(-1).params, { history: 'completed' });
  assert.equal(all(h.tree, node => node.type?.name === 'BookingReviewActions')[0].props.bookingId, `job-${uuid}`); assert.match(text(h.tree), /Fixture service address, Islamabad/); h.click('Close'); assert.equal(h.button('Print Receipt'), undefined); h.unmount();
});
test('internal request and job UUIDs remain hidden in the table and both modals', async () => {
  const h = harness(); await h.settle(); assert.equal(text(h.tree).includes(uuid), false); assert.equal(text(h.tree).includes('FX-'), false);
  h.click('View Details'); await h.settle(); assert.equal(text(h.tree).includes(uuid), false); assert.equal(text(h.tree).includes(`job-${uuid}`), false);
  h.click('Claim Warranty'); assert.equal(text(h.tree).includes(uuid), false); assert.equal(text(h.tree).includes('FX-'), false); h.unmount();
});
test('verified and unverified provider displays use actual backend verification', async () => {
  for (const verified of [true, false]) {
    const record = fixture(); record.completedJob.provider.isVerified = verified; const h = harness({ records: [record] }); await h.settle(); h.click('View Details'); await h.settle();
    assert.equal(text(h.tree).includes('✓ Fixly Verified'), verified); assert.equal(text(h.tree).includes('Not verified'), !verified); assert.match(text(h.tree), /12 jobs completed/); h.unmount();
  }
});
test('missing provider information uses truthful fallbacks and blank initials without sample identity', async () => {
  const record = fixture(); record.completedJob.provider = null; const h = harness({ records: [record] }); await h.settle(); assert.match(text(h.tree), /Unavailable/); h.click('View Details'); await h.settle();
  assert.match(text(h.tree), /Verification unavailable/); assert.equal(text(h.tree).includes('Fixly Verified'), false);
  assert.equal(all(h.tree, node => node.props?.className?.includes('h-12'))[0].props.children, ''); h.unmount();
});
test('paid payment can print the actual recorded page; no receipt is synthesized from a quote', async () => {
  const h = harness(); await h.settle(); h.click('View Details'); await h.settle();
  assert.match(text(h.tree), /Amount Paid/); assert.match(text(h.tree), /2500.25/); assert.equal(text(h.tree).includes('9999.99'), false);
  assert.equal(h.button('Print Receipt').props.disabled, false); h.click('Print Receipt'); assert.equal(h.prints, 1); h.unmount();
});
test('unpaid, disputed and missing payments never claim Amount Paid and cannot print a paid receipt', async () => {
  for (const status of ['PENDING', 'DISPUTED', 'missing']) {
    const record = fixture(); record.completedJob.payment = status === 'missing' ? null : { ...record.completedJob.payment, status, paidAt: null };
    const h = harness({ records: [record] }); await h.settle(); h.click('View Details'); await h.settle();
    assert.equal(text(h.tree).includes('Amount Paid'), false); assert.equal(text(h.tree).includes('(Paid)'), false); assert.equal(text(h.tree).includes('9999.99'), false);
    assert.equal(h.button('Print Receipt').props.disabled, true); h.click('Print Receipt'); assert.equal(h.prints, 0);
    assert.match(text(h.tree), /Not Paid/); h.unmount();
  }
});
test('a PAID record with a missing paidAt or amount cannot produce a paid receipt', () => {
  for (const change of [{ paidAt: null }, { amount: null }]) { const record = fixture(); Object.assign(record.completedJob.payment, change); assert.equal(completedRepairPresentation(record).receiptAvailable, false); }
});
test('customer review and provider aggregate are distinct; missing ratings do not create stars', async () => {
  const record = fixture(); const mapped = completedRepairPresentation(record); assert.equal(mapped.providerRatingText, '★ 4.5 · 2 reviews');
  record.completedJob.customerRating = null; record.completedJob.provider.ratingAverage = null; record.completedJob.provider.ratingCount = 0;
  const h = harness({ records: [record] }); await h.settle(); h.click('View Details'); await h.settle(); assert.match(text(h.tree), /No Reviews Yet/); assert.equal(text(h.tree).includes('★'), false); h.unmount();
});
test('active warranty uses real dates and the original claim modal but cannot submit', async () => {
  const h = harness(); await h.settle(); h.click('View Details'); await h.settle(); assert.match(text(h.tree), /Active ·/); assert.match(text(h.tree), /days remaining out of/);
  h.click('Claim Warranty'); assert.match(text(h.tree), /Submit Warranty Claim/); assert.equal(h.button('Submit Warranty Claim').props.disabled, true);
  let prevented = false; const count = h.calls.length;
  all(h.tree, node => node.type === 'form')[0].props.onSubmit({ preventDefault() { prevented = true; } }); h.render();
  assert.equal(prevented, true); assert.equal(h.calls.length, count); assert.equal(text(h.tree).includes('registered'), false); assert.equal(text(h.tree).includes('Submitting...'), false); h.click('Cancel'); h.unmount();
});
test('expired, claimed and missing warranties have distinct truthful states', async () => {
  for (const status of ['EXPIRED', 'CLAIMED', 'missing']) {
    const record = fixture(); record.completedJob.warranty = status === 'missing' ? null : { ...record.completedJob.warranty, status };
    const h = harness({ records: [record] }); await h.settle(); h.click('View Details'); await h.settle();
    assert.match(text(h.tree), status === 'missing' ? /No warranty recorded/ : status === 'CLAIMED' ? /Warranty claimed/ : /Warranty expired/); assert.equal(h.button('Claim Warranty'), undefined); h.unmount();
  }
});
test('warranty partial days round up consistently and dates render in Asia/Karachi', () => {
  const issued = '2026-10-01T00:00:00Z', expires = '2026-10-02T12:00:00Z';
  const warranty = warrantyPresentation({ issuedAt: issued, expiresAt: expires, status: 'ACTIVE' }, Date.parse('2026-10-02T00:01:00Z'));
  assert.equal(warranty.days, 2); assert.equal(warranty.remaining, 1); assert.equal(warranty.active, true); assert.equal(HISTORY_TIME_ZONE, 'Asia/Karachi');
  const expected = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date('2026-10-28T23:30:00Z'));
  assert.equal(historyDate('2026-10-28T23:30:00Z'), expected);
});
test('past or future dates do not silently convert persisted ACTIVE warranty status to EXPIRED', () => {
  const warranty = { issuedAt: '2026-10-01T00:00:00Z', expiresAt: '2026-10-02T00:00:00Z', status: 'ACTIVE' };
  const past = warrantyPresentation(warranty, Date.parse('2026-10-03T00:00:00Z')); assert.equal(past.active, false); assert.equal(past.remaining, 0); assert.match(past.summary, /Recorded ACTIVE/); assert.equal(past.summary.includes('expired'), false);
  const future = warrantyPresentation(warranty, Date.parse('2026-09-30T00:00:00Z')); assert.equal(future.active, false); assert.equal(future.remaining, 1); assert.match(future.short, /not started/);
  assert.match(warrantyPresentation({ ...warranty, expiresAt: null }).summary, /dates unavailable/);
});
test('late detail responses cannot overwrite a newly selected completed repair', async () => {
  let finish;
  const second = fixture(secondId); second.description = 'Second repaired door'; second.completedJob.provider.fullName = 'Second Booked Provider';
  const h = harness({ records: [fixture(), second], respond: (config, fallback) => config.url === `/repair-requests/${uuid}` ? new Promise(resolve => { finish = resolve; }) : fallback(config) });
  await h.settle(); h.click('View Details'); await h.settle(); h.click('Close'); h.click('View Details', 1); await h.settle();
  finish({ request: fixture() }); await h.settle(); assert.match(text(h.tree), /Second Booked Provider/); assert.match(text(h.tree), /Second repaired door/);
  assert.equal(h.calls.find(call => call.url.endsWith(uuid)).signal.aborted, true); h.unmount();
});
test('detail failures and inaccessible records keep Close usable and never expose cached paid details', async () => {
  for (const status of [401, 403, 404, 500]) {
    const h = harness({ respond: (config, fallback) => { if (config.url !== '/repair-requests') throw failure(status); return fallback(config); } }); await h.settle(); h.click('View Details'); await h.settle();
    assert.match(text(h.tree), status === 401 ? /session has expired/ : status === 500 ? /Unable to load repair details/ : /unavailable or does not belong/);
    assert.equal(text(h.tree).includes('Amount Paid'), false); assert.equal(h.button('Print Receipt').props.disabled, true); assert.equal(h.actions.length, status === 401 ? 1 : 0); h.click('Close'); h.unmount();
  }
});
test('list network/authentication errors show safe states and preserve session behavior', async () => {
  for (const status of [401, 403, 404, 500]) {
    const h = harness({ respond: () => { throw failure(status); } }); await h.settle(); assert.ok(all(h.tree, node => node.props?.role === 'alert').length); assert.equal(text(h.tree).includes('private diagnostic'), false); assert.equal(h.actions.length, status === 401 ? 1 : 0); h.unmount();
  }
});
test('switching accounts hides history, detail and warranty modal contents from the previous account', async () => {
  const h = harness(); await h.settle(); h.click('View Details'); await h.settle(); h.click('Claim Warranty');
  h.ui.user = { id: 'customer-2', role: 'CUSTOMER' }; h.respond(() => resultPage([])); h.render(); assert.equal(text(h.tree).includes('Fixture Booked Provider'), false); assert.equal(text(h.tree).includes('Submit Warranty Claim'), false); await h.settle(); h.unmount();
});
test('unmount cancels reads and close/reopen refetches instead of displaying previous detail data', async () => {
  const h = harness(); await h.settle(); h.click('View Details'); await h.settle(); h.click('Close'); h.click('View Details'); assert.match(text(h.tree), /Loading repair details/); assert.equal(text(h.tree).includes('Amount Paid'), false); h.unmount(); assert.ok(h.calls.every(call => call.signal.aborted));
});
test('navigation uses the existing creation route and real category without creating a request', async () => {
  const h = harness(); await h.settle(); const link = all(h.tree, node => node.type === 'a' && text(node) === 'Book Another Service')[0]; assert.equal(link.props.to, '/repair-requests/new');
  h.click('View Details'); await h.settle(); h.click('Same problem again? Book Service'); assert.deepEqual(h.navigation, [['/repair-requests/new?categoryId=category-real']]); assert.ok(h.calls.every(call => call.method === 'get')); h.unmount();
});
test('malformed, duplicate or changing pagination never silently returns partial history', async () => {
  for (const mode of ['missing', 'duplicate', 'changed']) {
    api.defaults.adapter = async config => ({ status: 200, statusText: 'OK', headers: {}, config, data: mode === 'missing' ? { requests: [] } : config.params.page === 1 ? resultPage(Array.from({ length: 100 }, (_, i) => fixture(`id-${i}`)), 1, 101) : resultPage([fixture('id-0')], 2, mode === 'changed' ? 102 : 101) });
    await assert.rejects(loadCompletedHistory());
  }
});
test('read API encodes IDs and only opts history consumers into completed mode', async () => {
  const { getCompletedRepair, getMyRepairRequests, getMyRepairRequest } = await import(requestUrl); const calls = [];
  api.defaults.adapter = async config => { calls.push(config); return { data: {}, status: 200, statusText: 'OK', headers: {}, config }; };
  await getCompletedRepair('id/with?query'); await getMyRepairRequests(); await getMyRepairRequest(uuid);
  assert.equal(calls[0].url, '/repair-requests/id%2Fwith%3Fquery'); assert.deepEqual(calls[0].params, { history: 'completed' }); assert.equal(calls[1].params.history, undefined); assert.equal(calls[2].params, undefined);
});
test('original History columns, responsive classes, modal sections and button positions remain intact', async () => {
  const classes = [
    'mx-auto max-w-[960px] space-y-6', 'hidden sm:grid grid-cols-[1.5fr_1.2fr_1fr_1fr_1.1fr_auto] gap-4 p-4 border-b border-line bg-page/50 text-xs font-bold text-muted uppercase',
    'p-4 sm:p-5 flex flex-col sm:grid sm:grid-cols-[1.5fr_1.2fr_1fr_1fr_1.1fr_auto] gap-3 sm:gap-4 items-start sm:items-center hover:bg-slate-50 transition-colors',
    'w-full max-w-[650px] rounded-2xl bg-white p-6 shadow-xl space-y-5 my-8', 'rounded-xl bg-page p-4 border border-line flex items-center justify-between',
    'rounded-lg border border-line px-4 py-2 text-xs font-semibold text-navy hover:bg-slate-50',
    'w-full max-w-[500px] rounded-2xl bg-white p-6 shadow-xl space-y-4',
  ];
  for (const value of classes) assert.ok(source.includes(`className="${value}"`), value);
  for (const section of ['Warranty Coverage Card', 'Provider Info Card', 'Job Details Grid', 'Modal for Warranty Claim']) assert.ok(source.includes(section));
  const h = harness(); await h.settle(); assert.equal(all(h.tree, node => node.type === 'img').length, 0); assert.equal(all(h.tree, node => node.type === 'span' && ['Job Details', 'Provider', 'Date', 'Price', 'Status & Warranty', 'Action'].includes(text(node))).length, 6); h.unmount();
});

test('zero cash settlement records Paid without a transfer receipt', () => {
  const record = fixture();
  Object.assign(record.completedJob.payment, { method: 'CASH', amount: '0.00', status: 'PAID' });
  const view = completedRepairPresentation(record);
  assert.equal(view.paymentStatus, 'Paid');
  assert.equal(view.paymentMethod, 'Zero settlement');
  assert.equal(view.receiptAvailable, false);
});
