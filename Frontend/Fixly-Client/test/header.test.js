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
for (const [specifier, target] of Object.entries({ '../hooks/useMessageUnread.js': url('export const useMessageUnread=id=>id && globalThis.headerUI.unread;'), '../components/notifications/CustomerNotifications.jsx': url('export default function NavbarAlerts(){return null;}'), '../components/notifications/CustomerAlerts.jsx': url('export default function NavbarAlerts(){return null;}'), react: hooks, 'react-redux': redux, 'react-router-dom': router, '../store/authSlice.js': auth, '../utils/routes.js': import.meta.resolve('../src/utils/routes.js') })) code = code.replace(`'${specifier}'`, JSON.stringify(target));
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
  assert.equal(h.button('More'), undefined); await h.click('Provider account');
  for (const path of ['earnings', 'reviews', 'warranty-claims', 'cases', 'complaints/new']) {
    assert.ok(all(h.tree, n => n.props?.to === '/provider/' + path).length);
  }
  assert.ok(h.button('Log out'));
  assert.match(text(h.tree), /Profile & settings.*Performance details/);
  assert.doesNotMatch(text(h.tree), /Verification/);
  assert.equal(all(h.tree,n=>n.props?.to === '/provider/onboarding').length,1);
  await h.click('Work navigation');
  for (const path of ['requests', 'bids', 'bookings', 'messages']) {
    assert.equal(all(h.tree, n => n.props?.to === '/provider/' + path).length, 2);
  }
  const alerts=all(h.tree,node=>node.type?.name==='NavbarAlerts');
  assert.equal(alerts.length,1);assert.ok(alerts.every(node=>node.props.userId==='provider-1' && node.props.role==='provider'));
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
  assert.deepEqual(h.actions, [{ type: 'auth/logoutSession' }]); assert.deepEqual(h.navigation, [['/']]); assert.equal(h.ui.state.auth.isAuthenticated, false); assert.match(text(h.tree), /Sign in/);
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
test('visitor menu separates customer and provider journeys', async () => {
  const h = harness({ authenticated: false, user: null });
  const menu = () => all(h.tree, node => node.props?.id === 'visitor-links')[0];
  assert.equal(menu().props.hidden, true);
  await h.click('Sign in Menu');
  assert.equal(menu().props.hidden, false);
  for (const target of ['/', '/how-it-works', '/login', '/signup', '/provider/login', '/provider/signup', '/repair-requests/new']) {
    assert.ok(all(h.tree, node => node.type === 'a' && node.props.to === target).length, target);
  }
  await h.click('Sign in Menu');
  assert.equal(menu().props.hidden, true);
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

test('customer message links show unread messages on desktop and mobile and hide zero', async () => {
  const h = harness();
  h.ui.unread = { total: 7 };
  await h.click('Account and navigation');
  const badges = () => all(h.tree, node => node.props?.['aria-label'] === '7 unread messages');
  assert.equal(badges().length, 2);
  h.ui.unread = { total: 0 };
  h.render();
  assert.equal(badges().length, 0);
});

test('Submit complaint opens the signed-in role’s submission form', async () => {
  for (const [role, menu, path] of [
    ['CUSTOMER', 'Account and navigation', '/complaints/new'],
    ['PROVIDER', 'Provider account', '/provider/complaints/new'],
  ]) {
    const h = harness({ user: { id: 'user-1', role, fullName: 'Test User' } });
    await h.click(menu);
    const links = all(h.tree, node => node.type === 'a' && text(node) === 'Submit complaint');
    assert.ok(links.length > 0);
    for (const link of links) assert.equal(link.props.to, path);
  }
});
