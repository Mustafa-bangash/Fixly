import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { karachiInputToUtc, revisitActionInput } from '../src/utils/warrantyRevisit.js';
const moduleUrl = source => `data:text/javascript,${encodeURIComponent(source)}`;
const hooks = moduleUrl(['useEffect', 'useRef', 'useState'].map(name => `export const ${name} = (...args) => globalThis.revisitUI.${name}(...args);`).join('\n'));
const apiModule = moduleUrl('export default { get: (...a) => globalThis.revisitApi.get(...a), post: (...a) => globalThis.revisitApi.post(...a) };');
let source = await readFile(new URL('../src/components/warranties/WarrantyRevisitSchedule.jsx', import.meta.url), 'utf8');
for (const [name, target] of Object.entries({ react: hooks, '../../api/axiosInstance.js': apiModule, '../../utils/warrantyClaims.js': import.meta.resolve('../src/utils/warrantyClaims.js'), '../../utils/warrantyRevisit.js': import.meta.resolve('../src/utils/warrantyRevisit.js') })) source = source.replace(`'${name}'`, JSON.stringify(target));
const { code } = await transformWithOxc(source, 'WarrantyRevisitSchedule.jsx', { jsx: { runtime: 'automatic' } });
const { default: Schedule } = await import(moduleUrl(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(n => nodes(n, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(' ').replace(/\s+/g, ' ').trim();
  return tree?.props ? text(tree.props.children) : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
const empty = () => ({ schedule: { eligible: true, pending: null, confirmed: null, actions: ['propose'] }, history: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, serverNow: '2026-12-10T00:00:00.000Z' });
const proposal = (overrides = {}) => ({ id: 'proposal-1', appointmentAt: '2027-01-15T22:00:00.000Z', proposerRole: 'CUSTOMER', status: 'PENDING', createdAt: '2026-12-10T00:00:00.000Z', respondedAt: null, finishedAt: null, previousProposalId: null, ...overrides });
function harness(initial = empty(), responder) {
  let cursor = 0, tree, changes = 0;
  let props = { endpoint: '/provider/warranty-claims', bookingId: 'booking-1', claim: { id: 'claim-1', status: 'ACCEPTED', historical: false }, refresh: 0, onChange: () => { changes++; } };
  const slots = [], effects = [], calls = [];
  globalThis.revisitApi = {
    get: async (path, options) => { calls.push({ method: 'GET', path, options }); return { data: structuredClone(initial) }; },
    post: async (path, body, options) => { calls.push({ method: 'POST', path, body, options }); return { data: await (responder ? responder(body) : { schedule: initial.schedule, serverNow: initial.serverNow }) }; },
  };
  globalThis.revisitUI = {
    useState(value) { const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useRef(value) { return slots[cursor++] ??= { current: value }; },
    useEffect(callback, deps) { const i = cursor++, prior = slots[i]; if (prior && deps.every((d, j) => d === prior.deps[j])) return; prior?.cleanup?.(); const entry = { deps }; slots[i] = entry; effects.push(() => { entry.cleanup = callback(); }); },
  };
  function render(next = {}) { props = { ...props, ...next }; cursor = 0; tree = Schedule(props); for (const effect of effects.splice(0)) effect(); return tree; }
  async function flush() { await new Promise(resolve => setImmediate(resolve)); return render(); }
  render();
  return { render, flush, calls, text: () => text(tree), nodes: predicate => nodes(tree, predicate), button: label => nodes(tree, n => n.type === 'button' && text(n) === label)[0], changes: () => changes };
}
test('Karachi conversion is independent of device timezone and validates calendar dates', () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      assert.equal(karachiInputToUtc('2027-01-16T03:00'), '2027-01-15T22:00:00.000Z');
      assert.equal(karachiInputToUtc('2028-02-29T12:30'), '2028-02-29T07:30:00.000Z');
    }
    for (const value of ['2027-02-29T12:30', '2027-01-01T25:00', '', '2027-01-01T12:30Z']) assert.throws(() => karachiInputToUtc(value));
  } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
test('response bodies target the pending proposal and counter-proposals send UTC', () => {
  assert.deepEqual(revisitActionInput('accept', { id: 'p' }), { action: 'accept', proposalId: 'p' });
  assert.deepEqual(revisitActionInput('counter', { id: 'p' }, '2027-01-16T03:00'), { action: 'counter', proposalId: 'p', appointmentAt: '2027-01-15T22:00:00.000Z' });
  assert.throws(() => revisitActionInput('reject', null));
});
test('proposal form posts UTC and reuses its key after an uncertain response', async () => {
  let fail = true;
  const h = harness(empty(), () => { if (fail) throw new Error('Connection interrupted'); return { schedule: { ...empty().schedule, pending: proposal(), actions: [] } }; });
  await h.flush();
  h.nodes(n => n.type === 'input')[0].props.onChange({ target: { value: '2027-01-16T03:00' } }); h.render();
  h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await h.flush();
  assert.match(h.text(), /Connection interrupted/);
  fail = false;
  h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await h.flush();
  const posts = h.calls.filter(c => c.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].path, '/provider/warranty-claims/booking-1/claims/claim-1/revisit');
  assert.deepEqual(posts[0].body, { action: 'propose', appointmentAt: '2027-01-15T22:00:00.000Z' });
  assert.equal(posts[0].options.headers['Idempotency-Key'], posts[1].options.headers['Idempotency-Key']);
  assert.equal(h.changes(), 1);
  assert.match(h.text(), /Waiting for the other participant/);
});
test('confirmed appointment remains visible while a replacement can be accepted, rejected or countered', async () => {
  const data = empty();
  data.schedule = { eligible: true, pending: proposal(), confirmed: proposal({ id: 'old', status: 'CONFIRMED', appointmentAt: '2027-01-12T07:00:00.000Z' }), actions: ['accept', 'reject', 'counter'] };
  const h = harness(data); await h.flush();
  assert.match(h.text(), /Confirmed appointment/); assert.match(h.text(), /Pending proposal/);
  assert.match(h.text(), /existing confirmed appointment remains/); assert.match(h.text(), /16[- ]Jan[- ]2027/); assert.match(h.text(), /Asia\/Karachi/);
  assert.ok(h.button('Accept proposed time')); assert.ok(h.button('Reject proposed time'));
  h.nodes(n => n.type === 'input')[0].props.onChange({ target: { value: '2027-01-20T14:30' } }); h.render();
  h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await h.flush();
  assert.deepEqual(h.calls.find(c => c.method === 'POST').body, { action: 'counter', proposalId: 'proposal-1', appointmentAt: '2027-01-20T09:30:00.000Z' });
});
test('accept and reject controls send proposal-specific scheduling actions', async () => {
  for (const [label, action] of [['Accept proposed time', 'accept'], ['Reject proposed time', 'reject']]) {
    const data = empty(); data.schedule = { ...data.schedule, pending: proposal(), actions: ['accept', 'reject', 'counter'] };
    const h = harness(data); await h.flush(); h.button(label).props.onClick(); await h.flush();
    assert.deepEqual(h.calls.find(c => c.method === 'POST').body, { action, proposalId: 'proposal-1' });
  }
});
test('withdrawn and historical claims hide stale actions and retain paginated history', async () => {
  const data = empty(); data.history = [proposal({ status: 'CANCELLED', finishedAt: '2026-12-11T00:00:00.000Z' })];
  data.pagination = { page: 1, limit: 20, total: 21, totalPages: 2 };
  const h = harness(data); await h.flush(); h.render({ claim: { id: 'claim-1', status: 'WITHDRAWN' } });
  assert.equal(h.nodes(n => n.type === 'form').length, 0); assert.match(h.text(), /Cancelled after withdrawal/);
  h.button('Next').props.onClick(); h.render(); await h.flush();
  assert.equal(h.calls.filter(c => c.method === 'GET').at(-1).options.params.page, 2);
  h.render({ claim: { id: 'claim-1', status: 'ACCEPTED', historical: true } });
  assert.equal(h.nodes(n => n.type === 'form').length, 0);
});
test('elapsed proposals retain rejection and counter-proposal without acceptance', async () => {
  const data = empty(); data.schedule = { ...data.schedule, pending: proposal(), actions: ['reject', 'counter'] };
  const h = harness(data); await h.flush();
  assert.equal(h.button('Accept proposed time'), undefined); assert.ok(h.button('Reject proposed time')); assert.ok(h.button('Counter-propose'));
});
