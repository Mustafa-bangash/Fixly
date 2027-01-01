import { backModule } from './helpers/customerBack.js';
import { setImmediate } from 'node:timers';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { caseDate, caseFilters, casePath, caseTitle } from '../src/utils/caseDashboard.js';
const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = url(['useEffect', 'useRef', 'useState'].map(name => `export const ${name} = (...a) => globalThis.caseUI.${name}(...a);`).join('\n'));
const api = url(['listCases', 'getCase', 'withdrawCaseComplaint'].map(name => `export const ${name} = (...a) => globalThis.caseAPI.${name}(...a);`).join('\n'));
const router = url("export const Link='a'; export const useLocation=()=>({}); export const useParams=()=>({}); export const useSearchParams=()=>[globalThis.caseUI.search, value=>globalThis.caseUI.changeSearch(value)];");
async function load(file, asUrl = false) {
  let source = await readFile(new URL(`../src/pages/complaints/${file}`, import.meta.url), 'utf8');
  const replacements = {'../../components/common/CustomerBack.jsx': backModule,  '../../hooks/useCaseUpdates.js': url('export const useCaseUpdates=(id,set)=>{globalThis.caseUI.realtime=()=>set(v=>v+1);};'), react: hooks, 'react-redux': url('export const useSelector=()=>({id:"viewer"});'), 'react-router-dom': router, '../../store/authSlice.js': url('export const selectCurrentUser=()=>null;'), '../../api/caseDashboardApi.js': api, '../../utils/caseDashboard.js': import.meta.resolve('../src/utils/caseDashboard.js'), '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js') };
  if (file === 'CasesDashboardPage.jsx') replacements['./ProviderCasesList.jsx'] = providerListUrl;
  if (file === 'ProviderCasesList.jsx') replacements['../../components/common/ProviderListControls.jsx'] =
    await load('../../components/common/ProviderListControls.jsx', true);
  for (const [name, target] of Object.entries(replacements)) source = source.replace(`'${name}'`, JSON.stringify(target));
  const { code } = await transformWithOxc(source, file, { jsx: { runtime: 'automatic' } });
  const moduleUrl = url(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
  return asUrl ? moduleUrl : import(moduleUrl);
}
const providerListUrl = await load('ProviderCasesList.jsx', true);
const { default: ProviderCasesList } = await import(providerListUrl);
const { CasesList } = await load('CasesDashboardPage.jsx'), { CaseDetails } = await load('CaseDetailsPage.jsx');
function nodes(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, predicate));
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
}
function text(node) { return Array.isArray(node) ? node.map(text).join(' ').replace(/\s+/g, ' ').trim() : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''; }
const fixture = source => ({ id: randomUUID(), source, category: source === 'COMPLAINT' ? 'OTHER' : source === 'BOOKING_DISPUTE' ? 'SERVICE_COMPLETION_CONCERN' : 'UNSUCCESSFUL_REPAIR', description: 'Participant-submitted concern', status: source === 'COMPLAINT' ? 'SUBMITTED' : 'OPEN', createdAt: '2026-12-11T22:15:00Z', canWithdraw: source === 'COMPLAINT', reviewStartedAt: null, evidence: null, bookingId: 'booking', claimId: source === 'WARRANTY_DISPUTE' ? 'claim' : null, timeline: [{ id: 'created', kind: 'CREATED', at: '2026-12-11T22:15:00Z' }], communication: { enabled: false } });
function harness({ list = false, source = 'COMPLAINT', role = 'customer', search = '', failure, withdraw, data: initial } = {}) {
  let cursor = 0, tree, data = initial ?? fixture(source), props = list ? { role, userId: 'viewer' } : { role, source, id: data.id };
  const slots = [], effects = [], calls = [];
  globalThis.caseAPI = {
    listCases: async (...args) => { calls.push({ method: 'list', args }); if (failure) throw failure;
      if (role === 'provider') {
        const { page, limit } = args[0];
        return { cases: data.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: data.length, totalPages: Math.ceil(data.length / limit) } };
      }
      return { cases: Array.isArray(data) ? data : [data], pagination: { total: Array.isArray(data) ? data.length : 1, totalPages: 2 } }; },
    getCase: async (...args) => { calls.push({ method: 'read', args }); if (failure) throw failure; return data; },
    withdrawCaseComplaint: async (...args) => { calls.push({ method: 'withdraw', args }); if (withdraw) return withdraw(...args); data = { ...data, status: 'WITHDRAWN', canWithdraw: false }; return { complaint: data, replayed: false }; },
  };
  globalThis.caseUI = {
    search: new URLSearchParams(search), changeSearch(value) { this.search = new URLSearchParams(value); },
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (old && deps.every((d, j) => d === old.deps[j])) return; old?.cleanup?.(); const entry = { deps }; slots[i] = entry; effects.push(() => { entry.cleanup = fn(); }); },
  };
  function expand(node) {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    if (typeof node.type === 'function') return expand(node.type(node.props));
    return { ...node, props: { ...node.props, children: expand(node.props.children) } };
  }
  const render = (next = {}) => { props = { ...props, ...next }; cursor = 0; tree = list && role === 'provider' ? expand(ProviderCasesList(props)) : (list ? CasesList : CaseDetails)(props); effects.splice(0).forEach(fn => fn()); return tree; };
  render();
  return { render, calls, data: () => data, setData: value => { data = value; }, flush: async () => { await new Promise(resolve => setImmediate(resolve)); return render(); },
    unmount: () => slots.forEach(s => s?.cleanup?.()), text: () => text(tree), nodes: p => nodes(tree, p), button: label => nodes(tree, n => n.type === 'button' && text(n) === label)[0] };
}
test('case titles, source namespaces, filter validation and Pakistan dates', () => {
  assert.equal(caseTitle(fixture('BOOKING_DISPUTE')), 'Service completion concern');
  assert.match(caseTitle(fixture('WARRANTY_DISPUTE')), /partially resolved/);
  assert.equal(casePath('provider', 'COMPLAINT', 'id'), '/provider/cases/COMPLAINT/id');
  assert.equal(caseFilters(new URLSearchParams('status=bad')), null);
  assert.equal(caseFilters(new URLSearchParams('page=0')), null);
  assert.match(caseDate('2026-12-11T22:15:00Z'), /12[- ]Dec[- ]2026/);
  assert.equal(caseDate(null), 'Not recorded');
});
test('unified list differentiates sources, persists filters and paginates', async () => {
  const data = ['COMPLAINT', 'BOOKING_DISPUTE', 'WARRANTY_DISPUTE'].map(fixture), h = harness({ list: true, data });
  assert.match(h.text(), /Loading cases/); await h.flush();
  for (const label of ['Private complaint', 'Booking dispute', 'Warranty dispute']) assert.ok(h.text().includes(label));
  const links = h.nodes(n => n.type === 'a' && text(n) === 'View case details');
  assert.equal(links.length, 3);
  for (const item of data) {
    assert.equal(h.text().includes(item.id), false);
    assert.ok(links.some(link => link.props.to.endsWith('/' + item.id)));
  }
  h.nodes(n => n.type === 'select')[1].props.onChange({ target: { value: 'ACTIVE' } }); h.render(); await h.flush();
  assert.deepEqual(h.calls.at(-1).args[0], { source: 'ALL', status: 'ACTIVE', page: 1, limit: 20 });
  h.button('Next').props.onClick(); h.render(); await h.flush(); assert.equal(h.calls.at(-1).args[0].page, 2); h.unmount();
});
test('list loading errors, empty and invalid URL filters expose safe retry states', async () => {
  const empty = harness({ list: true, data: [] }); await empty.flush(); assert.match(empty.text(), /No cases match/); empty.unmount();
  const failed = harness({ list: true, failure: new Error('secret') }); await failed.flush(); assert.ok(failed.button('Retry loading cases')); assert.ok(!failed.text().includes('secret')); failed.unmount();
  const invalid = harness({ list: true, search: 'source=NOT_REAL' }); assert.match(invalid.text(), /Invalid case filters/); assert.equal(invalid.calls.length, 0); invalid.unmount();
});
test('complaint detail has private evidence, chronological history and no messaging composer', async () => {
  const data = fixture('COMPLAINT'); data.evidence = { description: 'Private photo', photos: [{ position: 1, url: 'https://private.example/image' }, { position: 2, url: 'javascript:bad' }] };
  data.timeline.push({ id: 'withdrawn', kind: 'WITHDRAWN', at: '2026-12-12T02:00:00Z' });
  const h = harness({ data }); await h.flush();
  assert.equal(h.text().includes(data.id), false);
  assert.match(h.text(), /private to you/); assert.equal(h.nodes(n => n.type === 'img').length, 1);
  assert.deepEqual(h.nodes(n => n.type === 'time').map(n => n.props.dateTime), data.timeline.map(e => e.at));
  assert.equal(h.nodes(n => n.type === 'textarea').length, 0); assert.equal(h.nodes(n => n.type === 'form').length, 0);
  assert.match(h.text(), /Case messaging is not available/);
  h.nodes(n => n.type === 'img')[0].props.onError(); h.render(); assert.match(h.text(), /link expired/); h.unmount();
});
test('withdrawal needs confirmation, uses original lifecycle API and refreshes authoritative status', async () => {
  const h = harness(); await h.flush();
  h.button('Withdraw complaint').props.onClick(); h.render(); assert.equal(h.calls.filter(c => c.method === 'withdraw').length, 0);
  await h.button('Confirm withdrawal').props.onClick(); h.render(); await h.flush();
  const write = h.calls.find(c => c.method === 'withdraw'); assert.ok(write.args[1]);
  assert.match(h.text(), /Complaint withdrawn/); assert.equal(h.button('Withdraw complaint'), undefined); h.unmount();
});
test('unknown withdrawal results retry the same UUID without a new request body', async () => {
  const h = harness({ withdraw: () => { throw new Error('unknown'); } }); await h.flush();
  h.button('Withdraw complaint').props.onClick(); h.render();
  await h.button('Confirm withdrawal').props.onClick(); h.render();
  await h.button('Confirm withdrawal').props.onClick(); h.render();
  const writes = h.calls.filter(c => c.method === 'withdraw'); assert.equal(writes.length, 2); assert.equal(writes[0].args[1], writes[1].args[1]); h.unmount();
});
test('review races and structured disputes never expose unsupported withdrawal actions', async () => {
  const h = harness({ withdraw: () => { throw { response: { status: 409 } }; } }); await h.flush(); h.button('Withdraw complaint').props.onClick(); h.render();
  h.setData({ ...h.data(), status: 'UNDER_REVIEW', reviewStartedAt: '2026-12-12T00:00:00Z', canWithdraw: false });
  await h.button('Confirm withdrawal').props.onClick(); h.render(); await h.flush();
  assert.match(h.text(), /no longer available/); assert.equal(h.button('Withdraw complaint'), undefined); h.unmount();
  for (const source of ['BOOKING_DISPUTE', 'WARRANTY_DISPUTE']) {
    const shared = harness({ source, role: 'provider' }); await shared.flush();
    assert.equal(shared.button('Withdraw complaint'), undefined);
    assert.ok(shared.nodes(n => n.type === 'a').some(n => n.props.to === '/provider/bookings/booking'));
    if (source === 'WARRANTY_DISPUTE') assert.ok(shared.nodes(n => n.type === 'a').some(n => n.props.to === '/provider/warranty-claims'));
    shared.unmount();
  }
});
test('unauthorized details show no private content and stale list requests are aborted', async () => {
  const denied = harness({ failure: { response: { status: 404 } } }); await denied.flush(); assert.match(denied.text(), /Case unavailable/); assert.ok(!denied.text().includes('Participant-submitted concern')); denied.unmount();
  const list = harness({ list: true }); const signal = list.calls[0].args[1];
  list.nodes(n => n.type === 'select')[0].props.onChange({ target: { value: 'COMPLAINT' } }); list.render();
  assert.equal(signal.aborted, true); list.unmount();
});
test('case client preserves read contracts and existing idempotent withdrawal endpoint', async () => {
  let source = await readFile(new URL('../src/api/caseDashboardApi.js', import.meta.url), 'utf8');
  const calls = []; globalThis.caseTransport = { get: async (...args) => { calls.push(args); return { data: { case: { id: 'id' } } }; }, post: async (...args) => { calls.push(args); return { data: {} }; } };
  source = source.replace("'./axiosInstance.js'", JSON.stringify(url('export default {get:(...a)=>globalThis.caseTransport.get(...a),post:(...a)=>globalThis.caseTransport.post(...a)};')));
  const client = await import(url(source)), signal = new AbortController().signal;
  await client.listCases({ page: 2 }, signal); assert.deepEqual(calls.pop(), ['/cases', { params: { page: 2 }, signal }]);
  await client.getCase('COMPLAINT', 'id', signal); assert.deepEqual(calls.pop(), ['/cases/COMPLAINT/id', { signal }]);
  await client.withdrawCaseComplaint('id', 'same-key', signal); assert.deepEqual(calls.pop(), ['/complaints/id/withdraw', {}, { signal, headers: { 'Idempotency-Key': 'same-key' } }]);
});

test('dashboard and case details reconcile after a recipient-only update signal', async () => {
  const h = harness({ list: true }); await h.flush(); const before = h.calls.length;
  globalThis.caseUI.realtime(); h.render(); await h.flush(); assert.equal(h.calls.length, before + 1); h.unmount();
  const detail = harness(); await detail.flush(); const reads = detail.calls.length;
  detail.setData({ ...detail.data(), status: 'UNDER_REVIEW', canWithdraw: false });
  globalThis.caseUI.realtime(); detail.render(); await detail.flush(); assert.equal(detail.calls.length, reads + 1); assert.equal(detail.button('Withdraw complaint'), undefined); detail.unmount();
});

test('provider tabs count later pages, combine disputes and retain subtype and status filters', async () => {
  const data = Array.from({ length: 100 }, () => fixture('COMPLAINT'));
  data.push({ ...fixture('BOOKING_DISPUTE'), serviceName: 'Plumbing' }, { ...fixture('WARRANTY_DISPUTE'), status: 'RESOLVED' });
  const h = harness({ list: true, role: 'provider', data });
  assert.match(h.text(), /Loading cases/);
  await h.flush();
  assert.deepEqual(h.calls.map(call => call.args[0].page), [1, 2]);
  assert.match(h.text(), /All cases 102 Complaints 100 Disputes 2/);
  assert.equal(h.nodes(n => n.type === 'a' && text(n) === 'View case').length, 20);
  h.button('Next').props.onClick(); h.render();
  assert.match(h.text(), /Page 2 of 6/);
  h.button('Disputes 2').props.onClick(); h.render();
  assert.match(h.text(), /Service completion concern.*Plumbing.*Repair partially resolved/);
  assert.doesNotMatch(h.text(), /Page 1|Participant-submitted concern|Reference:/);
  assert.ok(!h.text().includes(data[100].id));
  const links = h.nodes(n => n.type === 'a' && text(n) === 'View case');
  assert.equal(links[0].props.to, casePath('provider', data[100].source, data[100].id));
  const select = (label, value) => {
    h.nodes(n => n.props?.['aria-label'] === label)[0].props.onChange({ target: { value } });
    h.render();
  };
  select('Dispute type', 'WARRANTY_DISPUTE');
  assert.doesNotMatch(h.text(), /Service completion concern/);
  select('Case status', 'OPEN');
  assert.match(h.text(), /No matching cases/);
  h.button('Clear filters').props.onClick(); h.render();
  assert.match(h.text(), /Page 1 of 6/);
  h.unmount();
});

test('provider empty cases omit controls and errors are recoverable', async () => {
  const h = harness({ list: true, role: 'provider', data: [] });
  await h.flush();
  assert.match(h.text(), /No cases yet Your submitted complaints and disputes will appear here/);
  assert.match(h.text(), /Private complaints are visible only to you and authorized Fixly staff/);
  assert.equal(h.nodes(n => ['select', 'nav'].includes(n.type)).length, 0);
  assert.equal(h.nodes(n => n.type === 'a')[0].props.to, '/provider/complaints/new');
  h.unmount();
  const failed = harness({ list: true, role: 'provider', failure: new Error('private payload') });
  await failed.flush();
  assert.doesNotMatch(failed.text(), /private payload/);
  failed.button('Retry loading cases').props.onClick(); failed.render();
  assert.equal(failed.calls.length, 2);
  failed.unmount();
});
