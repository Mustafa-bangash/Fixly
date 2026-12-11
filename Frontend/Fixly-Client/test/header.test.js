import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const source = await readFile(new URL('../src/layouts/Header.jsx', import.meta.url), 'utf8');
const hooks = url('export const useState=v=>globalThis.headerUI.useState(v);');
const redux = url('export const useSelector=fn=>fn(globalThis.headerUI.state);export const useDispatch=()=>globalThis.headerUI.dispatch;');
const router = url("export const Link='a';export const useNavigate=()=>globalThis.headerUI.navigate;export const useLocation=()=>globalThis.headerUI.location;");
const auth = url("export const selectCurrentUser=s=>s.auth.user;export const selectIsAuthenticated=s=>s.auth.isAuthenticated;export const selectLogoutError=s=>s.auth.logoutError;export const logoutSession=()=>({type:'auth/logoutSession'});");
let code = source;
for (const [specifier, target] of Object.entries({ '../components/notifications/CaseNotificationLink.jsx': url('export default ()=>null;'), react: hooks, 'react-redux': redux, 'react-router-dom': router, '../store/authSlice.js': auth, '../utils/routes.js': import.meta.resolve('../src/utils/routes.js') })) code = code.replace(`'${specifier}'`, JSON.stringify(target));
const transformed = await transformWithOxc(code, 'Header.jsx', { jsx: { runtime: 'automatic' } });
const { default: Header } = await import(url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
const rawText = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(rawText).join(' ') : node?.props && !node.props.hidden ? rawText(node.props.children) : '';
const text = node => rawText(node).replace(/\s+/g, ' ').trim();
function all(node, predicate) { if (Array.isArray(node)) return node.flatMap(child => all(child, predicate)); if (!node || typeof node !== 'object') return []; return [...(predicate(node) ? [node] : []), ...all(node.props?.children, predicate)]; }
function harness({ user = { id: 'customer-1', role: 'CUSTOMER', fullName: 'Real Customer', email: 'real@example.test' }, authenticated = true, logoutFails = false } = {}) {
  let cursor = 0, tree;
  const slots = [], actions = [], navigation = [];
  const ui = { state: { auth: { user, isAuthenticated: authenticated, logoutError: '' } }, location: { pathname: '/dashboard' },
    navigate: (...args) => navigation.push(args),
    dispatch(action) { actions.push(action); return { unwrap: async () => { if (logoutFails) { ui.state.auth.logoutError = 'Unable to log out. Please try again.'; throw new Error('offline'); } ui.state.auth.isAuthenticated = false; ui.state.auth.user = null; } }; },
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }]; },
  };
  function render() { cursor = 0; globalThis.headerUI = ui; tree = Header(); return tree; }
  render();
  return { ui, actions, navigation, render, get tree() { return tree; },
    button(label, index = 0) { return all(tree, node => node.type === 'button' && text(node) === label)[index]; },
    async click(label, index = 0) { const button = this.button(label, index); assert.ok(button, `Missing ${label}`); await button.props.onClick(); render(); },
  };
}

test('alerts contain no sample providers, fabricated requests, prices or unsupported counts', async () => {
  const h = harness(); assert.ok(h.button('Alerts')); assert.equal(/Alerts\s*\(/.test(text(h.tree)), false);
  await h.click('Alerts'); assert.match(text(h.tree), /View case notifications/);
  for (const fake of ['Bilal Ahmed', 'PKR', 'FX-2188', 'sent a bid', 'receiving quotes', 'Alerts (0)', 'Alerts (2)']) assert.equal(text(h.tree).includes(fake), false, fake);
  assert.equal(source.includes('useState(['), false);
});
test('existing alert dropdown opens, toggles closed and closes with its original close button', async () => {
  const h = harness(); assert.equal(text(h.tree).includes('Recent Alerts'), false);
  await h.click('Alerts'); assert.match(text(h.tree), /Recent Alerts/);
  await h.click('Alerts'); assert.equal(text(h.tree).includes('Recent Alerts'), false);
  await h.click('Alerts'); await h.click('✕'); assert.equal(text(h.tree).includes('Recent Alerts'), false);
});
test('profile and alerts retain their mutually exclusive dropdown behavior', async () => {
  const h = harness(); await h.click('Alerts'); await h.click('R Real ▾');
  assert.equal(text(h.tree).includes('Recent Alerts'), false); assert.match(text(h.tree), /View & Edit Profile/);
  await h.click('Alerts'); assert.match(text(h.tree), /Recent Alerts/); assert.equal(text(h.tree).includes('View & Edit Profile'), false);
});
test('Messages navigation keeps its destination but the unsupported unread dot is hidden', () => {
  const h = harness(); const link = all(h.tree, node => node.type === 'a' && text(node) === 'Messages')[0]; assert.equal(link.props.to, '/messages');
  const dot = all(link, node => node.type === 'span')[0]; assert.equal(dot.props.hidden, true); assert.equal(dot.props.style.display, 'none');
});
test('authenticated customer identity is read from the existing session', async () => {
  const h = harness(); await h.click('R Real ▾'); assert.match(text(h.tree), /Real Customer/); assert.match(text(h.tree), /real@example.test/); assert.equal(text(h.tree).includes('customer@fixly.pk'), false);
  const profile = all(h.tree, node => node.type === 'a' && text(node) === 'View & Edit Profile')[0]; assert.equal(profile.props.to, '/profile'); profile.props.onClick(); h.render(); assert.equal(text(h.tree).includes('View & Edit Profile'), false);
});
test('missing email and missing identity never produce a fabricated email address', async () => {
  for (const user of [{ fullName: 'Real Customer' }, null]) {
    const h = harness({ user }); await h.click(user ? 'R Real ▾' : 'U Profile ▾');
    assert.equal(text(h.tree).includes('@'), false); assert.equal(source.includes('customer@fixly.pk'), false);
    const email = all(h.tree, node => node.type === 'p' && node.props.className === 'text-[11px] text-muted truncate')[0]; assert.equal(email.props.children, '');
  }
});
test('desktop logout still uses the existing action and returns home only on success', async () => {
  const h = harness(); await h.click('R Real ▾'); await h.click('Log Out');
  assert.deepEqual(h.actions, [{ type: 'auth/logoutSession' }]); assert.deepEqual(h.navigation, [['/']]); assert.equal(h.ui.state.auth.isAuthenticated, false); assert.match(text(h.tree), /Sign In/);
});
test('failed logout preserves identity, remains on the page and shows the shared error', async () => {
  const h = harness({ logoutFails: true }); await h.click('R Real ▾'); await h.click('Log Out');
  assert.equal(h.ui.state.auth.isAuthenticated, true); assert.equal(h.ui.state.auth.user.email, 'real@example.test'); assert.deepEqual(h.navigation, []); assert.match(text(h.tree), /Unable to log out/);
});
test('mobile navigation and logout destinations remain unchanged', async () => {
  const h = harness(); await h.click('☰ Menu');
  for (const target of ['/dashboard', '/requests', '/messages', '/history', '/emergency', '/profile']) assert.ok(all(h.tree, node => node.type === 'a' && node.props.to === target && typeof node.props.onClick === 'function').length, target);
  const mobileRequests = all(h.tree, node => node.type === 'a' && node.props.to === '/requests' && node.props.onClick)[0]; mobileRequests.props.onClick(); h.render(); assert.equal(h.button('Log Out'), undefined);
  await h.click('☰ Menu'); await h.click('Log Out'); assert.deepEqual(h.navigation, [['/']]);
});
test('public navigation and header layout retain existing classes and controls', async () => {
  const h = harness({ authenticated: false, user: null }); assert.equal(h.button('Alerts'), undefined);
  for (const target of ['/', '/how-it-works', '/login', '/signup', '/provider/signup']) assert.ok(all(h.tree, node => node.type === 'a' && node.props.to === target).length, target);
  const classes = ['sticky top-0 z-20 border-b border-line bg-white shadow-xs', 'mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-5 py-3', 'hidden phone:flex items-center gap-2', 'phone:hidden rounded-md border border-line px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light', 'absolute right-0 mt-2 w-72 rounded-xl border border-line bg-white p-3 shadow-lg z-30', 'space-y-2 text-xs text-ink', 'p-2 rounded-lg bg-page border border-line/60'];
  for (const value of classes) assert.ok(source.includes(`className="${value}"`), value);
  await h.click('☰ Menu'); assert.ok(all(h.tree, node => node.props?.className?.includes('phone:hidden flex flex-col')).length);
});
