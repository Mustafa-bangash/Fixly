import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { disputeReasonLabels, disputeStatusLabel } from '../src/utils/warrantyDisputes.js';
const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = url(['useEffect', 'useRef', 'useState'].map(name => `export const ${name} = (...a) => globalThis.disputeUI.${name}(...a);`).join('\n'));
const api = url('export default { get: (...a) => globalThis.disputeApi.get(...a), post: (...a) => globalThis.disputeApi.post(...a) };');
let source = await readFile(new URL('../src/components/warranties/WarrantyDisputes.jsx', import.meta.url), 'utf8');
for (const [name, target] of Object.entries({ react: hooks, '../../api/axiosInstance.js': api, '../../utils/warrantyClaims.js': import.meta.resolve('../src/utils/warrantyClaims.js'), '../../utils/warrantyDisputes.js': import.meta.resolve('../src/utils/warrantyDisputes.js') })) source = source.replace(`'${name}'`, JSON.stringify(target));
const { code } = await transformWithOxc(source, 'WarrantyDisputes.jsx', { jsx: { runtime: 'automatic' } });
const { default: Disputes } = await import(url(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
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
const empty = () => ({ disputes: [], activeDispute: null, claimStatus: 'SUBMITTED', eligibleReasons: ['NO_RESPONSE'], serverNow: '2026-12-10T00:00:00Z', pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
const dispute = () => ({ id: 'dispute', claimId: 'claim', reason: 'NO_RESPONSE', description: 'Provider has not answered.', status: 'OPEN', createdAt: '2026-12-10T22:00:00Z', reviewStartedAt: null, resolvedAt: null, snapshot: { version: 1 }, evidence: null });
function harness(initial = empty(), role = 'customer', respond) {
  let cursor = 0, tree, data = initial, changed = 0;
  let props = { endpoint: role === 'customer' ? '/customer/warranties' : '/provider/warranty-claims', bookingId: 'booking', claimId: 'claim', role, refresh: 0, onChange: () => changed++ };
  const slots = [], effects = [], calls = [];
  globalThis.disputeApi = {
    get: async (...args) => { calls.push({ method: 'GET', args }); return { data: structuredClone(data) }; },
    post: async (...args) => { calls.push({ method: 'POST', args }); return { data: respond ? await respond(...args) : { dispute: dispute(), claimStatus: 'ESCALATED' } }; },
  };
  globalThis.disputeUI = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (old && deps.every((d, j) => d === old.deps[j])) return; old?.cleanup?.(); const entry = { deps }; slots[i] = entry; effects.push(() => { entry.cleanup = fn(); }); },
  };
  function render(next = {}) { props = { ...props, ...next }; cursor = 0; tree = Disputes(props); effects.splice(0).forEach(fn => fn()); return tree; }
  async function flush() { await new Promise(resolve => setImmediate(resolve)); return render(); }
  render();
  return { render, flush, calls, changed: () => changed, update(next) { data = next; render({ refresh: props.refresh + 1 }); },
    nodes: p => nodes(tree, p), text: () => text(tree), button: label => nodes(tree, n => n.type === 'button' && text(n) === label)[0] };
}
function fill(h, reason = 'NO_RESPONSE', description = 'Supporting description') {
  h.nodes(n => n.type === 'select')[0].props.onChange({ target: { value: reason } });
  h.nodes(n => n.type === 'textarea')[0].props.onChange({ target: { value: description } }); h.render();
}
test('all seven reasons and future review statuses have explicit labels', () => {
  assert.equal(Object.keys(disputeReasonLabels).length, 7);
  assert.match(disputeReasonLabels.NO_RESPONSE, /24 hours/);
  assert.equal(disputeStatusLabel('UNDER_REVIEW'), 'Under review');
});
test('only server-eligible reasons are offered and supporting description is required', async () => {
  const h = harness(); await h.flush();
  assert.deepEqual(h.nodes(n => n.type === 'option').map(n => n.props.value), ['', 'NO_RESPONSE']);
  assert.equal(h.nodes(n => n.type === 'textarea')[0].props.required, true);
  assert.equal(h.nodes(n => n.type === 'textarea')[0].props.maxLength, 1000);
  assert.equal(h.button('Escalate warranty claim').props.disabled, true);
  assert.equal(h.nodes(n => n.type === 'input')[0].props.required, undefined);
});
test('multipart submission sends reason, description and optional photos without trusting client status', async () => {
  const h = harness(); await h.flush(); fill(h, 'NO_RESPONSE', '  Please review no response.  ');
  h.nodes(n => n.type === 'input')[0].props.onChange({ target: { files: [new File([new Uint8Array([1, 2])], 'photo.png', { type: 'image/png' })] } }); h.render();
  await h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await h.flush();
  const post = h.calls.find(c => c.method === 'POST');
  assert.equal(post.args[0], '/customer/warranties/booking/claims/claim/disputes');
  assert.equal(post.args[1].get('reason'), 'NO_RESPONSE'); assert.equal(post.args[1].get('description'), 'Please review no response.');
  assert.equal(post.args[1].getAll('photos').length, 1); assert.equal(post.args[1].has('status'), false);
  assert.ok(post.args[2].headers['Idempotency-Key']); assert.equal(h.changed(), 1);
  assert.match(h.text(), /Under Dispute/); assert.equal(h.nodes(n => n.type === 'form').length, 0);
});
test('uncertain submission retries retain the same key and do not require photos', async () => {
  let fail = true;
  const h = harness(empty(), 'customer', () => { if (fail) throw new Error('Network interrupted'); return { dispute: dispute(), claimStatus: 'ESCALATED' }; });
  await h.flush(); fill(h);
  await h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await h.flush();
  assert.match(h.text(), /Unable to verify escalation/);
  fail = false;
  await h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await h.flush();
  const posts = h.calls.filter(c => c.method === 'POST');
  assert.equal(posts[0].args[2].headers['Idempotency-Key'], posts[1].args[2].headers['Idempotency-Key']);
  assert.equal(posts[0].args[1].getAll('photos').length, 0);
});
test('provider sees private dispute details and Karachi dates but cannot submit', async () => {
  const data = empty(); data.activeDispute = dispute(); data.disputes = [data.activeDispute];
  data.activeDispute.evidence = { photos: [{ position: 1, url: 'https://private.invalid/signed' }] };
  const h = harness(data, 'provider'); await h.flush();
  assert.equal(h.nodes(n => n.type === 'form').length, 0); assert.match(h.text(), /Provider has not answered/);
  assert.match(h.text(), /11[- ]Dec[- ]2026/); assert.match(h.text(), /Asia\/Karachi/);
  assert.equal(h.nodes(n => n.type === 'img')[0].props.src, 'https://private.invalid/signed');
  assert.ok(h.calls[0].args[0].startsWith('/provider/warranty-claims/'));
});
test('ineligible state updates remove the form and oversized selections are rejected locally', async () => {
  const h = harness(); await h.flush();
  const target = { files: [new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })], value: 'selected' };
  h.nodes(n => n.type === 'input')[0].props.onChange({ target }); h.render();
  assert.equal(target.value, ''); assert.match(h.text(), /5 MB or smaller/);
  h.update({ ...empty(), eligibleReasons: [], claimStatus: 'ACCEPTED' }); await h.flush();
  assert.equal(h.nodes(n => n.type === 'form').length, 0); assert.match(h.text(), /No escalation reason is currently eligible/);
});
test('active dispute remains visible on older history pages and review status is display-only', async () => {
  const data = empty(); data.activeDispute = { ...dispute(), status: 'UNDER_REVIEW', reviewStartedAt: '2026-12-11T00:00:00Z' };
  data.pagination = { page: 1, limit: 20, total: 21, totalPages: 2 };
  const h = harness(data, 'provider'); await h.flush();
  assert.match(h.text(), /Under review/); h.button('Next').props.onClick(); h.render(); await h.flush();
  assert.equal(h.calls.filter(c => c.method === 'GET').at(-1).args[1].params.page, 2);
  assert.match(h.text(), /Under Dispute/); assert.equal(h.nodes(n => n.type === 'form').length, 0);
});
test('revoked authorization clears previously loaded private details', async () => {
  const data = empty(); data.activeDispute = dispute();
  const h = harness(data); await h.flush(); assert.match(h.text(), /Provider has not answered/);
  globalThis.disputeApi.get = async () => { throw { response: { status: 404, data: { message: 'Claim not found' } } }; };
  h.render({ refresh: 1 }); await h.flush(); assert.match(h.text(), /Claim not found/); assert.doesNotMatch(h.text(), /Provider has not answered/);
});
