import { setImmediate } from 'node:timers';
import { backModule } from './helpers/customerBack.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { warrantyTrackingActions } from '../src/utils/warrantyRepair.js';
const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = url(['useEffect', 'useRef', 'useState'].map(name => `export const ${name} = (...a) => globalThis.warrantyUI.${name}(...a);`).join('\n'));
const api = url('export default { post: (...a) => globalThis.warrantyUI.withdraw(...a) };');
const trackingApi = url(`export const readWarrantyRepair = (...a) => globalThis.warrantyUI.read(...a);
export const writeWarrantyRepair = (...a) => globalThis.warrantyUI.write(...a);
export const uploadWarrantyEvidence = (...a) => globalThis.warrantyUI.upload(...a);
export const warrantyLocationTransport = {kind: 'warranty', channel: 'warranty-location'};`);
let source = await readFile(new URL('../src/pages/bookings/WarrantyRepairTrackingPage.jsx', import.meta.url), 'utf8');
const replacements = {'../../components/common/CustomerBack.jsx': backModule, 
  '../../components/warranties/WarrantyDisputes.jsx': url('export default function Disputes(props) { return {type: "warranty-disputes", props}; }'),
  react: hooks, 'react-router-dom': url('export const useParams = () => ({bookingId: "booking", claimId: "claim"}); export const Link = "a"; export const useLocation=()=>({});'),
  'react-redux': url('export const useSelector = () => ({id: "customer"});'),
  '../../store/authSlice.js': url('export const selectCurrentUser = x => x;'),
  '../../hooks/useBookingJourneyUpdates.js': url('export const useBookingJourneyUpdates = (...a) => globalThis.warrantyUI.subscriptions.push(a);'),
  '../../api/warrantyRepairApi.js': trackingApi, '../../api/axiosInstance.js': api,
  '../../utils/warrantyClaims.js': import.meta.resolve('../src/utils/warrantyClaims.js'), '../../utils/warrantyRepair.js': import.meta.resolve('../src/utils/warrantyRepair.js'),
  './LiveServiceTracking.jsx': url('export default function Live(props) { return {type:"live-map",props}; }'),
  './BeforeRepairEvidence.jsx': url('export function RepairEvidenceForm(props) { return {type:"evidence-form",props}; }'),
};
for (const [name, target] of Object.entries(replacements)) source = source.replace(`'${name}'`, JSON.stringify(target));
const { code } = await transformWithOxc(source, 'WarrantyRepairTrackingPage.jsx', { jsx: { runtime: 'automatic' } });
const { default: Tracking } = await import(url(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
function nodes(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, predicate));
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return nodes(node.type(node.props), predicate);
  return [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ').replace(/\s+/g, ' ').trim();
  if (typeof node?.type === 'function') return text(node.type(node.props));
  return node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function fixture(stage = 'ON_THE_WAY') {
  return { claimStatus: 'ACCEPTED', claim: { id: 'claim', description: 'Recurring defect' }, provider: { fullName: 'Assigned provider', administrativelyVerified: true }, request: { serviceArea: 'Islamabad' }, coverage: 'Covered workmanship, travel, inspection and labour are free.',
    appointment: { id: 'appointment', appointmentAt: '2027-01-15T22:00:00Z' },
    journey: stage ? { id: 'journey', stage, evidence: [], parts: [], startedAt: ['REPAIR_STARTED', 'SERVICE_OUTCOME', 'COMPLETED'].includes(stage) ? '2027-01-16T03:00:00Z' : null,
      serviceOutcome: stage === 'SERVICE_OUTCOME' || stage === 'COMPLETED' ? 'RESOLVED' : null, successfullyResolved: stage === 'COMPLETED' } : null };
}
function harness(data, role = 'customer', respond) {
  let cursor = 0, tree;
  const slots = [], effects = [], calls = [], subscriptions = [];
  globalThis.warrantyUI = {
    subscriptions,
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], n => { slots[i] = typeof n === 'function' ? n(slots[i]) : n; }]; },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (old && deps.every((d, j) => d === old.deps[j])) return; old?.cleanup?.(); const entry = { deps }; slots[i] = entry; effects.push(() => { entry.cleanup = fn(); }); },
    read: async (...a) => { calls.push({ method: 'read', args: a }); return structuredClone(data); },
    write: async (...a) => { calls.push({ method: 'write', args: a }); return respond ? respond(a[3]) : { journey: data.journey, claimStatus: data.claimStatus }; },
    upload: async (...a) => { calls.push({ method: 'upload', args: a }); return { journey: data.journey }; },
    withdraw: async (...a) => { calls.push({ method: 'withdraw', args: a }); return {}; },
  };
  function render() { cursor = 0; tree = Tracking({ role }); for (const effect of effects.splice(0)) effect(); return tree; }
  async function flush() { await new Promise(resolve => setImmediate(resolve)); return render(); }
  render();
  return { render, flush, calls, subscriptions, nodes: p => nodes(tree, p), text: () => text(tree), button: name => nodes(tree, n => n.type === 'button' && text(n) === name)[0] };
}
test('tracking actions preserve withdrawal until start and never close unsuccessful outcomes', () => {
  for (const stage of ['ON_THE_WAY', 'ARRIVED', 'IDENTITY_CONFIRMED', 'IDENTITY_MISMATCH']) assert.ok(warrantyTrackingActions('customer', fixture(stage)).includes('withdraw'));
  assert.ok(!warrantyTrackingActions('customer', fixture('REPAIR_STARTED')).includes('withdraw'));
  for (const outcome of ['UNRESOLVED', 'PARTIALLY_RESOLVED']) {
    const data = fixture('SERVICE_OUTCOME'); data.journey.serviceOutcome = outcome;
    assert.ok(!warrantyTrackingActions('customer', data).includes('confirm-completion'));
  }
  const concern = fixture('SERVICE_OUTCOME'); concern.journey.concernAt = '2027-01-01T00:00:00Z';
  assert.deepEqual(warrantyTrackingActions('customer', concern), []);
});
test('provider begins the separate journey against the confirmed appointment and subscribes to isolated updates', async () => {
  const data = fixture(null); data.canStartJourney = true;
  const h = harness(data, 'provider'); await h.flush();
  h.button('On the Way').props.onClick(); await h.flush();
  assert.deepEqual(h.calls.find(c => c.method === 'write').args[3], { action: 'start-journey', appointmentId: 'appointment' });
  assert.equal(typeof h.calls.find(c => c.method === 'write').args[4], 'string');
  const travel = harness(fixture(), 'provider'); await travel.flush();
  assert.equal(travel.nodes(n => n.type === 'live-map')[0].props.transport.kind, 'warranty');
  assert.ok(travel.subscriptions.some(s => s[0] === 'journey' && s[2] === 'warranty-journey'));
});
test('identity confirmation and mismatch reports use customer-scoped tracking actions', async () => {
  const h = harness(fixture('ARRIVED')); await h.flush();
  h.button('Confirm provider identity').props.onClick(); await h.flush();
  assert.deepEqual(h.calls.find(c => c.method === 'write').args[3], { action: 'identity', decision: 'CONFIRMED' });
  const mismatch = harness(fixture('IDENTITY_MISMATCH')); await mismatch.flush();
  assert.equal(mismatch.nodes(n => n.type === 'evidence-form').length, 0);
  assert.ok(mismatch.button('Withdraw claim and cancel revisit'));
});
test('provider reuses the secure evidence form through warranty-only upload endpoints', async () => {
  for (const [stage, after] of [['IDENTITY_CONFIRMED', false], ['REPAIR_STARTED', true]]) {
    const h = harness(fixture(stage), 'provider'); await h.flush();
    const form = h.nodes(n => n.type === 'evidence-form')[0];
    await form.props.onSubmitEvidence('signal', { key: 'photo-key', photos: ['photo'] });
    const call = h.calls.find(c => c.method === 'upload');
    assert.deepEqual(call.args.slice(0, 4), ['booking', 'claim', after, 'signal']);
  }
});
test('resolved outcomes wait for explicit customer completion, while concerns and unsuccessful repairs stay open', async () => {
  const h = harness(fixture('SERVICE_OUTCOME')); await h.flush();
  assert.match(h.text(), /Waiting for customer completion/);
  h.button('Confirm successful repair and close claim').props.onClick(); await h.flush();
  assert.deepEqual(h.calls.find(c => c.method === 'write').args[3], { action: 'confirm-completion' });
  const data = fixture('SERVICE_OUTCOME'); data.journey.serviceOutcome = 'UNRESOLVED';
  const unresolved = harness(data); await unresolved.flush();
  assert.equal(unresolved.button('Confirm successful repair and close claim'), undefined);
  assert.match(unresolved.text(), /remains open for Increment 5/);
});
test('separate parts agreement controls never present covered labour as a payment', async () => {
  const data = fixture('REPAIR_STARTED'); data.journey.parts = [{ id: 'quote', amount: '100.00', description: 'Valve', status: 'PENDING' }];
  const h = harness(data); await h.flush();
  assert.match(h.text(), /labour are free/); assert.match(h.text(), /does not record a payment/);
  h.button('Agree to parts cost').props.onClick(); await h.flush();
  assert.deepEqual(h.calls.find(c => c.method === 'write').args[3], { action: 'accept-parts', agreementId: 'quote' });
});
test('withdrawal uses the existing claim lifecycle and terminal journeys suppress all actions', async () => {
  const h = harness(fixture('ON_THE_WAY')); await h.flush();
  h.button('Withdraw claim and cancel revisit').props.onClick(); await h.flush();
  assert.deepEqual(h.calls.find(c => c.method === 'withdraw').args, ['/customer/warranties/booking/claims/claim', { action: 'withdraw' }]);
  for (const stage of ['WITHDRAWN', 'COMPLETED']) assert.deepEqual(warrantyTrackingActions('customer', fixture(stage)), []);
});

test('location API and logout recovery use the warranty resource without calling booking endpoints', async () => {
  const calls = [], priorWindow = globalThis.window, priorFetch = globalThis.fetch;
  const id = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45', lease = '8a646535-b673-4e57-ab11-6a865cae5d1c';
  let stored = JSON.stringify({ role: 'provider', bookingId: id, userId: 'provider', lease, revision: 1, resourceKind: 'warranty' });
  globalThis.window = { dispatchEvent() {}, sessionStorage: { getItem: () => stored, removeItem() { stored = null; } } };
  globalThis.warrantyLocationFake = { defaults: { baseURL: 'https://fixly.invalid/api' },
    get: async path => { calls.push(path); return { data: { route: null } }; },
    put: async path => { calls.push(path); return { data: {} }; },
    post: async path => { calls.push(path); return { data: {} }; } };
  globalThis.fetch = async path => { calls.push(path); return {}; };
  try {
    let code = await readFile(new URL('../src/api/liveLocationApi.js', import.meta.url), 'utf8');
    code = code.replace("'./axiosInstance.js'", JSON.stringify(url('export default globalThis.warrantyLocationFake;'))).replace("'../utils/locationConsentRecovery.js'", JSON.stringify(import.meta.resolve('../src/utils/locationConsentRecovery.js')));
    const actual = await import(url(code));
    await actual.locationSnapshot('provider', id, undefined, 'warranty');
    await actual.changeSharing('provider', id, { enabled: true }, 'warranty');
    await actual.publishPosition('provider', id, {}, undefined, 'warranty');
    actual.stopLocationSharingOnLogout();
    assert.ok(calls.every(path => path.includes(`/provider/warranty-tracking/${id}/location`)));
    assert.ok(!calls.some(path => path.includes('/bookings/')));
    assert.equal(stored, null);
  } finally { globalThis.window = priorWindow; globalThis.fetch = priorFetch; delete globalThis.warrantyLocationFake; }
});

test('Under Dispute hides every repair mutation and stops rendering the live sharing interface', async () => {
  for (const stage of ['ON_THE_WAY', 'ARRIVED', 'IDENTITY_CONFIRMED', 'REPAIR_STARTED', 'SERVICE_OUTCOME']) {
    const data = fixture(stage); data.claimStatus = 'ESCALATED';
    assert.deepEqual(warrantyTrackingActions('customer', data), []);
    assert.deepEqual(warrantyTrackingActions('provider', data), []);
    const h = harness(data, 'provider'); await h.flush();
    assert.equal(h.nodes(n => n.type === 'live-map').length, 0);
    assert.equal(h.nodes(n => n.type === 'evidence-form').length, 0);
    assert.match(h.text(), /Under Dispute/);
  }
});
