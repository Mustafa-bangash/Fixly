import { setImmediate } from 'node:timers';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { complaintCategoryLabels, complaintLink, validateComplaintPhotos, complaintFingerprint, complaintRetryKey, clearComplaintRetry } from '../src/utils/complaints.js';
const dataUrl = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = dataUrl(['useEffect', 'useRef', 'useState'].map(name => `export const ${name} = (...a) => globalThis.complaintUI.${name}(...a);`).join('\n'));
const api = dataUrl(['getComplaintCategories', 'getComplaintInteractions', 'submitComplaint'].map(name => `export const ${name} = (...args) => globalThis.complaintAPI.${name}(...args);`).join('\n'));
let source = await readFile(new URL('../src/components/complaints/ComplaintForm.jsx', import.meta.url), 'utf8');
for (const [path, target] of Object.entries({ react: hooks, '../common/ServicePhoto.jsx': dataUrl('export default function ServicePhoto(){return null;}'), '../../api/complaintApi.js': api, '../../utils/complaints.js': import.meta.resolve('../src/utils/complaints.js'), '../photos/CameraPhotoCapture.jsx': dataUrl('export default function Camera(){ return null; }') })) source = source.replace(`'${path}'`, JSON.stringify(target));
const { code } = await transformWithOxc(source, 'ComplaintForm.jsx', { jsx: { runtime: 'automatic' } });
const { default: ComplaintForm, PhotoPreview } = await import(dataUrl(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
function nodes(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, predicate));
  if (!node || typeof node !== 'object') return [];
  return [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ').replace(/\s+/g, ' ').trim();
  return node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
const photo = () => new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' });
function harness({ type = 'PLATFORM', id = '', role = 'CUSTOMER', respond, interactions, metadataFailure = false, Component = ComplaintForm, componentProps } = {}) {
  let cursor = 0, tree, changed = 0;
  const slots = [], effects = [], calls = [];
  const listeners = new Map();
  globalThis.window = { addEventListener: (name, cb) => listeners.set(name, cb), removeEventListener: name => listeners.delete(name) };
  globalThis.complaintAPI = {
    getComplaintCategories: async () => { if (metadataFailure) throw new Error('offline'); return { categories: Object.keys(complaintCategoryLabels).filter(code => code !== 'ADDITIONAL_CHARGES' || role === 'CUSTOMER').map(code => ({ code, contexts: code.startsWith('PLATFORM_') ? ['PLATFORM'] : code === 'OTHER' ? ['PLATFORM', 'BID', 'BOOKING', 'CONVERSATION'] : ['BID', 'BOOKING', 'CONVERSATION'] })) }; },
    getComplaintInteractions: async (...args) => { calls.push({ kind: 'picker', args }); return interactions ?? { interactions: [{ type, id, label: 'Historical repair', otherPartyName: 'Other participant' }], hasMore: false }; },
    submitComplaint: async (...args) => { calls.push({ kind: 'submit', args }); return respond ? respond(...args) : { complaint: { id: randomUUID() }, replayed: false }; },
  };
  globalThis.complaintUI = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (old && deps.every((d, j) => d === old.deps[j])) return; old?.cleanup?.(); const entry = { deps }; slots[i] = entry; effects.push(() => { entry.cleanup = fn(); }); },
  };
  const props = componentProps ?? { role: role.toLowerCase(), userId: randomUUID(), initialType: type, initialId: id, onNew: () => changed++ };
  function render() {
    cursor = 0; tree = Component(props);
    nodes(tree, n => n.type === 'img' && n.props.ref).forEach(n => { n.props.ref.current = { src: '' }; });
    effects.splice(0).forEach(fn => fn()); return tree;
  }
  render();
  return { render, calls, props, listeners, changed: () => changed,
    flush: async () => { await new Promise(resolve => setImmediate(resolve)); return render(); },
    unmount: () => slots.forEach(slot => slot?.cleanup?.()),
    nodes: p => nodes(tree, p), text: () => text(tree), button: label => nodes(tree, n => n.type === 'button' && text(n) === label)[0] };
}
function fill(h, category = 'OTHER', description = 'Please review this concern.') {
  const select = h.nodes(n => n.type === 'select').at(-1);
  select.props.onChange({ target: { value: category } });
  h.nodes(n => n.type === 'textarea')[0].props.onChange({ target: { value: description } }); h.render();
}
const submit = h => h.nodes(n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
test('shared routes, evidence limits and opaque payload-specific retry keys', async () => {
  assert.match(complaintLink('PROVIDER', 'BID', 'one'), /^\/provider\/complaints\/new\?type=BID&id=one$/);
  assert.match(complaintLink('customer', 'PLATFORM'), /^\/complaints\/new\?type=PLATFORM$/);
  assert.equal(validateComplaintPhotos([photo()]), '');
  assert.ok(validateComplaintPhotos(Array(6).fill(photo())));
  assert.ok(validateComplaintPhotos([new File(['x'], 'x.txt', { type: 'text/plain' })]));
  assert.ok(validateComplaintPhotos([new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'x.png', { type: 'image/png' })]));
  const input = { category: 'OTHER', description: 'Private', context: { type: 'PLATFORM' } };
  const fingerprint = await complaintFingerprint(input, [photo()]);
  assert.equal(fingerprint, await complaintFingerprint(input, [photo()]));
  assert.notEqual(fingerprint, await complaintFingerprint({ ...input, description: 'Different' }, [photo()]));
  const actor = randomUUID(), key = complaintRetryKey(actor, fingerprint);
  assert.equal(complaintRetryKey(actor, fingerprint), key);
  assert.notEqual(complaintRetryKey(randomUUID(), fingerprint), key);
  clearComplaintRetry(actor, fingerprint); assert.notEqual(complaintRetryKey(actor, fingerprint), key);
});
test('general form is accessible, private and does not request an interaction', async () => {
  const h = harness(); assert.match(h.text(), /Loading complaint form/); await h.flush();
  assert.equal(h.calls.length, 0);
  assert.match(h.text(), /reported user will not be notified/);
  assert.equal(h.nodes(n => n.type === 'textarea')[0].props.maxLength, 1000);
  assert.equal(h.nodes(n => n.type === 'textarea')[0].props.required, true);
  assert.deepEqual(h.nodes(n => n.type === 'select').at(-1).props.children[1].map(n => n.props.value), ['PLATFORM_TECHNICAL', 'PLATFORM_POLICY_SUPPORT', 'OTHER']);
  assert.equal(h.button('Submit complaint').props.disabled, true);
  fill(h); await submit(h); await h.flush();
  assert.equal(h.calls[0].args[0].context.type, 'PLATFORM');
  assert.equal(h.calls[0].args[0].reportedUserId, undefined);
  assert.match(h.text(), /Complaint submitted/);
  assert.doesNotMatch(h.text(), /Reference:/);
  h.button('Submit a separate complaint').props.onClick(); assert.equal(h.changed(), 1); h.unmount();
});
test('customer/provider categories and server-validated booking/bid/conversation selection', async () => {
  for (const [role, type] of [['CUSTOMER', 'BOOKING'], ['PROVIDER', 'BID'], ['PROVIDER', 'CONVERSATION']]) {
    const id = randomUUID(), h = harness({ role, type, id }); await h.flush();
    if (role === 'CUSTOMER') assert.equal(h.text().includes(id.slice(0, 8)), false);
    const codes = h.nodes(n => n.type === 'select').at(-1).props.children[1].map(n => n.props.value);
    assert.equal(codes.includes('ADDITIONAL_CHARGES'), role === 'CUSTOMER');
    assert.equal(codes.includes('PLATFORM_TECHNICAL'), false);
    assert.deepEqual(h.calls[0].args[0], { type, page: 1, limit: 20, id });
    fill(h, 'SERVICE_CONDUCT'); await submit(h); await h.flush();
    assert.deepEqual(h.calls.find(c => c.kind === 'submit').args[0].context, { type, id }); h.unmount();
  }
});
test('ineligible deep links and empty histories cannot be submitted', async () => {
  const h = harness({ type: 'CONVERSATION', id: randomUUID(), interactions: { interactions: [], hasMore: false } }); await h.flush(); fill(h);
  assert.match(h.text(), /No eligible interaction/); assert.equal(h.button('Submit complaint').props.disabled, true);
  await submit(h); assert.equal(h.calls.filter(c => c.kind === 'submit').length, 0); h.unmount();
});
test('evidence preview/removal and client file validation', async () => {
  const h = harness(); await h.flush(); fill(h);
  const add = files => { h.nodes(n => n.type === 'input')[0].props.onChange({ target: { files, value: 'selected' } }); h.render(); };
  add([photo()]); assert.equal(h.nodes(n => n.type === PhotoPreview).length, 1);
  add(Array(5).fill(photo())); assert.match(h.text(), /up to five/);
  h.nodes(n => n.type === PhotoPreview)[0].props.onRemove(); h.render(); assert.equal(h.nodes(n => n.type === PhotoPreview).length, 0);
  add([new File(['x'], 'fake.txt', { type: 'text/plain' })]); assert.match(h.text(), /JPEG, PNG or WebP/); h.unmount();
});
test('uncertain and duplicate responses lock payload and retry with the same key and photos', async () => {
  for (const status of [undefined, 409, 503]) {
    let attempt = 0;
    const h = harness({ respond: () => { if (attempt++ === 0) throw Object.assign(new Error('failed'), status && { response: { status } }); return { complaint: { id: randomUUID() }, replayed: true }; } });
    await h.flush(); fill(h);
    const p = photo(); h.nodes(n => n.type === 'input')[0].props.onChange({ target: { files: [p] } }); h.render();
    await submit(h); await h.flush();
    assert.equal(h.nodes(n => n.type === 'fieldset')[0].props.disabled, true);
    assert.ok(h.listeners.has('beforeunload'));
    assert.ok(h.button('Retry same submission'));
    h.nodes(n => n.type === 'textarea')[0].props.onChange({ target: { value: 'Must not replace a pending payload' } }); h.render();
    assert.equal(h.nodes(n => n.type === 'textarea')[0].props.value, 'Please review this concern.');
    await submit(h); await h.flush();
    const attempts = h.calls.filter(c => c.kind === 'submit');
    assert.equal(attempts[0].args[2], attempts[1].args[2]);
    assert.deepEqual(attempts[0].args.slice(0, 2), attempts[1].args.slice(0, 2));
    assert.match(h.text(), /Complaint already saved/); h.unmount();
  }
});
test('double submit is blocked immediately, and definite validation failure permits corrections', async () => {
  let release;
  const h = harness({ respond: () => new Promise(resolve => { release = resolve; }) }); await h.flush(); fill(h);
  const first = submit(h); await submit(h);
  for (let i = 0; i < 100 && !release; i++) { await new Promise(resolve => setTimeout(resolve, 1)); await h.flush(); }
  assert.equal(h.calls.filter(c => c.kind === 'submit').length, 1);
  assert.equal(h.button('Submitting…').props.disabled, true);
  release({ complaint: { id: randomUUID() }, replayed: false }); await first; h.unmount();
  const failed = harness({ respond: () => { throw { response: { status: 400, data: { message: 'Invalid photo.' } } }; } });
  await failed.flush(); fill(failed); await submit(failed); await failed.flush();
  assert.equal(failed.nodes(n => n.type === 'fieldset')[0].props.disabled, false);
  assert.match(failed.text(), /Invalid photo/); failed.unmount();
});
test('photo preview URLs are revoked on removal/unmount', () => {
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL; let revoked;
  URL.createObjectURL = () => 'blob:private-preview'; URL.revokeObjectURL = value => { revoked = value; };
  try {
    const h = harness({ Component: PhotoPreview, componentProps: { photo: photo(), index: 0, onRemove() {} } });
    assert.equal(h.nodes(n => n.type === 'img')[0].props.ref.current.src, 'blob:private-preview');
    h.unmount(); assert.equal(revoked, 'blob:private-preview');
  } finally { URL.createObjectURL = create; URL.revokeObjectURL = revoke; }
});
test('category loading failure provides an accessible retry', async () => {
  const h = harness({ metadataFailure: true }); await h.flush(); assert.match(h.text(), /Unable to load complaint categories/); assert.ok(h.button('Retry loading form')); h.unmount();
});

test('retry identity survives a module reload without persisting complaint contents', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage'), storage = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } });
  try {
    const userId = randomUUID(), input = { category: 'OTHER', description: 'Do not store this private description', context: { type: 'PLATFORM' } };
    const fingerprint = await complaintFingerprint(input, [photo()]), key = complaintRetryKey(userId, fingerprint);
    const fresh = await import(`../src/utils/complaints.js?fresh=${randomUUID()}`);
    assert.equal(fresh.complaintRetryKey(userId, fingerprint), key);
    assert.ok(![...storage.values()].join('').includes(input.description));
    assert.ok(![...storage.values()].join('').includes('photo.png'));
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor); else delete globalThis.sessionStorage;
  }
});
test('interaction pagination and selection reset prevent stale submission', async () => {
  const id = randomUUID(), h = harness({ type: 'BID', interactions: { interactions: [{ id, type: 'BID', label: 'Offer', otherPartyName: 'Customer' }], hasMore: true } });
  await h.flush();
  h.nodes(n => n.type === 'select')[1].props.onChange({ target: { value: id } }); h.render(); fill(h);
  assert.equal(h.button('Submit complaint').props.disabled, false);
  h.button('More interactions').props.onClick(); h.render();
  assert.equal(Boolean(h.button('Submit complaint').props.disabled), true);
  await h.flush(); assert.equal(h.calls.filter(c => c.kind === 'picker').at(-1).args[0].page, 2); h.unmount();
});

test('role-guarded routes and contextual entry points use the shared submission interface', async () => {
  const { complaintLinkModule } = await import('./helpers/complaintLinkModule.js');
  const { default: ComplaintLink } = await import(await complaintLinkModule());
  for (const role of ['customer', 'provider']) {
    const id = randomUUID(), node = ComplaintLink({ role, type: 'BOOKING', id });
    assert.equal(node.props.to, complaintLink(role, 'BOOKING', id));
  }
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /element: <CustomerOnlyRoute \/>[\s\S]*path: ROUTES.customerComplaintSubmission, element: <ComplaintSubmissionPage/);
  assert.match(app, /element: <ProviderOnlyRoute \/>[\s\S]*path: ROUTES.providerComplaintSubmission, element: <ComplaintSubmissionPage/);
  for (const [file, type] of [['bookings/CustomerTracking.jsx', 'BOOKING'], ['provider/ProviderBidsPage.jsx', 'BID'], ['customer/CustomerRequestsPage.jsx', 'BID'], ['customer/CustomerMessagesPage.jsx', 'CONVERSATION']]) {
    assert.match(await readFile(new URL(`../src/pages/${file}`, import.meta.url), 'utf8'), new RegExp(`<ComplaintLink[^>]*type="${type}"`));
  }
});

test('confirmed submission receipt can open its authorized case detail', async () => {
  let viewed;
  const h = harness({ componentProps: { userId: randomUUID(), onNew() {}, onView: id => { viewed = id; } } });
  await h.flush(); fill(h); await submit(h); await h.flush();
  h.button('View complaint details').props.onClick(); assert.ok(viewed); h.unmount();
});

test('provider summaries hide technical references and changing the interaction requires a new selection', async () => {
  for (const type of ['BOOKING', 'BID', 'CONVERSATION']) {
    const id = randomUUID(), next = randomUUID();
    const interactions = [id, next].map(value => ({
      id: value, type, serviceName: 'Plumbing', otherPartyName: 'Sana Ahmed',
      occurredAt: '2026-12-24T09:30:00Z', label: 'Long private description',
    }));
    const h = harness({ role: 'PROVIDER', type, id, interactions: { interactions, hasMore: false } });
    await h.flush();
    assert.match(h.text(), /Complaint relates to.*Plumbing.*Sana Ahmed.*Change.*Complaint category.*What happened/);
    assert.doesNotMatch(h.text(), /Long private description|Page 1|Interaction reference/);
    assert.ok(!h.text().includes(id.slice(0, 8)));
    fill(h, 'SAFETY_CONCERN');
    h.button('Change').props.onClick();
    await h.flush(); await h.flush();
    assert.equal(h.button('Submit complaint').props.disabled, true);
    h.nodes(n => n.type === 'select')[1].props.onChange({ target: { value: next } });
    h.render();
    assert.equal(h.calls.filter(c => c.kind === 'submit').length, 0);
    assert.equal(h.button('Submit complaint').props.disabled, false);
    await submit(h); await h.flush();
    assert.deepEqual(h.calls.at(-1).args[0].context, { type, id: next });
    assert.doesNotMatch(h.text(), /Reference:/);
    h.unmount();
  }
});

test('provider platform complaint validates the description and submits only explicitly selected photos', async () => {
  const h = harness({ role: 'PROVIDER' });
  await h.flush();
  for (const description of ['  ', 'x'.repeat(1001), 'bad\0text']) {
    fill(h, 'PLATFORM_TECHNICAL', description);
    assert.equal(h.button('Submit complaint').props.disabled, true);
  }
  fill(h, 'PLATFORM_TECHNICAL', 'x'.repeat(1000));
  const file = photo();
  h.nodes(n => n.type === 'input')[0].props.onChange({ target: { files: [file] } });
  h.render();
  assert.equal(h.calls.length, 0);
  assert.ok(h.nodes(n => n.type === PhotoPreview)[0].props.compact);
  await submit(h); await h.flush();
  assert.deepEqual(h.calls[0].args[1], [file]);
  assert.deepEqual(h.calls[0].args[0].context, { type: 'PLATFORM' });
  h.unmount();
});
