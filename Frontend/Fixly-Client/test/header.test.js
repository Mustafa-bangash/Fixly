import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const source = await readFile(new URL('../src/layouts/Header.jsx', import.meta.url), 'utf8');
const hooks = url('export const useEffect=()=>{};export const useRef=current=>({current});export const useState=v=>globalThis.headerUI.useState(v);');
const redux = url('export const useSelector=fn=>fn(globalThis.headerUI.state);export const useDispatch=()=>globalThis.headerUI.dispatch;');
const router = url("export const Link='a';export const useNavigate=()=>globalThis.headerUI.navigate;export const useLocation=()=>globalThis.headerUI.location;");
const auth = url("export const selectCurrentUser=s=>s.auth.user;export const selectIsAuthenticated=s=>s.auth.isAuthenticated;export const selectLogoutError=s=>s.auth.logoutError;export const logoutSession=()=>({type:'auth/logoutSession'});");
let code = source;
for (const [specifier, target] of Object.entries({ '../components/notifications/CustomerAlerts.jsx': url('export default function NavbarAlerts(){return null;}'), react: hooks, 'react-redux': redux, 'react-router-dom': router, '../store/authSlice.js': auth, '../utils/routes.js': import.meta.resolve('../src/utils/routes.js') })) code = code.replace(`'${specifier}'`, JSON.stringify(target));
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
    button(label, index = 0) { return all(tree, node => node.type === 'button' && (node.props['aria-label'] === label || text(node) === label))[index]; },
    async click(label, index = 0) { const button = this.button(label, index); assert.ok(button, `Missing ${label}`); await button.props.onClick(); render(); },
  };
}

test('alerts delegate persistent counts to the shared recipient-bound popup without fabricated content', () => {
  const h=harness();
  const alerts=all(h.tree,node=>node.type?.name==='NavbarAlerts');
  assert.equal(alerts.length,1);assert.equal(alerts[0].props.userId,'customer-1');assert.equal(alerts[0].props.role,'customer');
  for(const fake of ['Bilal Ahmed','FX-2188','Alerts (0)','Alerts (2)'])assert.equal(text(h.tree).includes(fake),false);
});
test('desktop and mobile provider navigation reuse the same Alerts component', async () => {
  const h=harness({user:{id:'provider-1',role:'PROVIDER',fullName:'Real Provider'}});
  assert.equal(all(h.tree,node=>node.type?.name==='NavbarAlerts')[0].props.role,'provider');
  await h.click('☰ Menu');
  const alerts=all(h.tree,node=>node.type?.name==='NavbarAlerts');
  assert.equal(alerts.length,2);assert.ok(alerts.every(node=>node.props.userId==='provider-1' && node.props.role==='provider'));
});
test('profile controls remain usable alongside delegated alerts', async () => {
  const h=harness();await h.click('Account and navigation');assert.match(text(h.tree),/View & Edit Profile/);
  await h.click('Account and navigation');assert.equal(text(h.tree).includes('View & Edit Profile'),false);
});
test('Messages navigation keeps its destination without an unsupported unread dot', () => {
  const h=harness();const link=all(h.tree,node=>node.type==='a' && text(node)==='Messages')[0];
  assert.equal(link.props.to,'/messages');
  assert.equal(all(link,node=>node.type==='span' && !node.props.hidden && node.props.style?.display!=='none').length,0);
});
test('authenticated customer identity is read from the existing session', async () => {
  const h = harness(); await h.click('Account and navigation'); assert.match(text(h.tree), /Real Customer/); assert.match(text(h.tree), /real@example.test/); assert.equal(text(h.tree).includes('customer@fixly.pk'), false);
  const profile = all(h.tree, node => node.type === 'a' && text(node) === 'View & Edit Profile')[0]; assert.equal(profile.props.to, '/profile'); profile.props.onClick(); h.render(); assert.equal(text(h.tree).includes('View & Edit Profile'), false);
});
test('missing email and missing identity never produce a fabricated email address', async () => {
  for (const user of [{ fullName: 'Real Customer' }, null]) {
    const h = harness({ user }); await h.click('Account and navigation');
    assert.equal(text(h.tree).includes('@'), false); assert.equal(source.includes('customer@fixly.pk'), false);
    const email = all(h.tree, node => node.type === 'p' && node.props.className === 'truncate text-sm text-muted')[0]; assert.equal(email.props.children, '');
  }
});
test('desktop logout still uses the existing action and returns home only on success', async () => {
  const h = harness(); await h.click('Account and navigation'); await h.click('Log Out');
  assert.deepEqual(h.actions, [{ type: 'auth/logoutSession' }]); assert.deepEqual(h.navigation, [['/']]); assert.equal(h.ui.state.auth.isAuthenticated, false); assert.match(text(h.tree), /Sign In/);
});
test('failed logout preserves identity, remains on the page and shows the shared error', async () => {
  const h = harness({ logoutFails: true }); await h.click('Account and navigation'); await h.click('Log Out');
  assert.equal(h.ui.state.auth.isAuthenticated, true); assert.equal(h.ui.state.auth.user.email, 'real@example.test'); assert.deepEqual(h.navigation, []); assert.match(text(h.tree), /Unable to log out/);
});
test('mobile navigation and logout destinations remain unchanged', async () => {
  const h = harness(); await h.click('Account and navigation');
  for (const target of ['/dashboard', '/requests', '/messages', '/bookings', '/warranties', '/cases', '/complaints/new', '/history', '/emergency', '/profile']) assert.ok(all(h.tree, node => node.type === 'a' && node.props.to === target && typeof node.props.onClick === 'function').length, target);
  const mobileRequests = all(h.tree, node => node.type === 'a' && node.props.to === '/requests' && node.props.onClick)[0]; mobileRequests.props.onClick(); h.render(); assert.equal(h.button('Log Out'), undefined);
  await h.click('Account and navigation'); await h.click('Log Out'); assert.deepEqual(h.navigation, [['/']]);
});
test('public navigation and header layout retain existing classes and controls', async () => {
  const h = harness({ authenticated: false, user: null }); assert.equal(h.button('Alerts'), undefined);
  for (const target of ['/', '/how-it-works', '/login', '/signup', '/provider/signup']) assert.ok(all(h.tree, node => node.type === 'a' && node.props.to === target).length, target);
  const classes = ['sticky top-0 z-20 border-b border-line bg-white shadow-xs', 'mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-5 py-3', 'hidden phone:flex items-center gap-2', 'phone:hidden rounded-md border border-line px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light'];
  for (const value of classes) assert.ok(source.includes(`className="${value}"`), value);
  await h.click('☰ Menu'); assert.ok(all(h.tree, node => node.props?.className?.includes('phone:hidden flex flex-col')).length);
});

test('customer disclosure exposes its state and keeps one Alerts instance', async () => {
  const h = harness();
  const label = 'Account and navigation';
  assert.equal(h.button(label).props['aria-expanded'], false);
  await h.click(label);
  assert.equal(h.button(label).props['aria-expanded'], true);
  const id = h.button(label).props['aria-controls'];
  assert.equal(all(h.tree, node => node.props?.id === id).length, 1);
  assert.equal(all(h.tree, node => node.type?.name === 'NavbarAlerts').length, 1);
  await h.click(label);
  assert.equal(h.button(label).props['aria-expanded'], false);
});
