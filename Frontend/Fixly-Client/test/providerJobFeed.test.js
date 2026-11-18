import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const routes = import.meta.resolve('../src/utils/routes.js');
const router = url(`
  export const Link = 'a';
  export { generatePath } from ${JSON.stringify(import.meta.resolve('react-router-dom'))};
`);
const hooks = url(`
  export const useState = (...args) => globalThis.feedUI.useState(...args);
  export const useEffect = (...args) => globalThis.feedUI.useEffect(...args);
`);
const redux = url(`
  export const useSelector = selector => selector({auth: {user: globalThis.feedUI.user}});
  export const useDispatch = () => globalThis.feedUI.dispatch;
`);
const auth = url(`
  export const selectCurrentUser = state => state.auth.user;
  export const restoreSession = () => ({type: 'restoreSession'});
`);
const apiUrl = url((await read('../src/api/axiosInstance.js'))
  .replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
  .replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const providerApi = url((await read('../src/api/providerRequestApi.js'))
  .replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const repairApi = url((await read('../src/api/repairRequestApi.js'))
  .replace('"./axiosInstance.js"', JSON.stringify(apiUrl)));
const dates = url((await read('../src/utils/customerRequests.js'))
  .replace("'../api/repairRequestApi.js'", JSON.stringify(repairApi)));

async function loadPage(name) {
  let source = await read(`../src/pages/provider/${name}.jsx`);
  const imports = {
    react: hooks,
    'react-redux': redux,
    'react-router-dom': router,
    '../../api/providerRequestApi.js': providerApi,
    '../../store/authSlice.js': auth,
    '../../utils/customerRequests.js': dates,
    '../../utils/routes.js': routes,
  };
  for (const [specifier, target] of Object.entries(imports)) {
    source = source.replace(`'${specifier}'`, JSON.stringify(target));
  }
  const { code } = await transformWithOxc(source, `${name}.jsx`, { jsx: { runtime: 'automatic' } });
  return (await import(url(code.replace(/from (["'])react\/jsx-runtime\1/g,
    `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)))).default;
}

const FeedPage = await loadPage('ProviderRequestsPage');
const DetailsPage = await loadPage('ProviderJobDetailPage');
const Dashboard = await loadPage('ProviderDashboardPage');
const { requestDate } = await import(dates);
const { ROUTES } = await import(routes);

function findAll(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(child => findAll(child, predicate));
  if (!node?.props) return [];
  if (typeof node.type === 'function') return findAll(node.type(node.props), predicate);
  return [...(predicate(node) ? [node] : []), ...findAll(node.props.children, predicate)];
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (typeof node?.type === 'function') return text(node.type(node.props));
  return node?.props ? text(node.props.children) : '';
}

const button = (tree, label) => findAll(tree, node => node.type === 'button' && text(node) === label)[0];
const links = tree => findAll(tree, node => node.type === 'a');
const row = (id, serviceArea, category = 'Plumbing') => ({
  id, serviceArea, category: { id: 'category-id', name: category },
  description: 'Repair a leaking pipe', status: 'OPEN',
  createdAt: '2026-11-16T10:00:00Z',
  submittedAt: '2026-11-17T10:00:00Z',
  biddingDeadline: '2026-11-19T10:00:00Z',
});
const page = (requests, number = 1, total = requests.length) => ({
  requests, pagination: { page: number, limit: 20, total, totalPages: Math.ceil(total / 20) },
});
const httpError = status => Object.assign(new Error('private server detail'), { response: { status } });
const requestId = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45';

function harness(answer) {
  let slots = [];
  let cursor, effects, tree, key;
  const calls = [];
  const actions = [];
  api.defaults.adapter = async config => {
    calls.push(config);
    return { data: await answer(config), status: 200, headers: {}, config };
  };
  const ui = {
    user: { id: 'provider-one', city: 'Rawalpindi', role: 'PROVIDER' },
    dispatch: action => actions.push(action),
    useState(initial) {
      const index = cursor++;
      const scope = slots;
      if (!(index in scope)) scope[index] = initial;
      return [scope[index], next => {
        scope[index] = typeof next === 'function' ? next(scope[index]) : next;
      }];
    },
    useEffect(callback, deps) {
      const index = cursor++;
      const previous = slots[index];
      if (!previous || deps.some((dependency, i) => dependency !== previous.deps[i])) {
        previous?.cleanup();
        const effect = { deps };
        slots[index] = effect;
        effects.push(() => { effect.cleanup = callback(); });
      }
    },
  };
  function unmount() {
    slots.forEach(slot => slot?.cleanup?.());
    slots = [];
    key = undefined;
  }
  function render() {
    globalThis.feedUI = ui;
    const child = FeedPage();
    if (key !== child?.key) unmount();
    key = child?.key;
    cursor = 0;
    effects = [];
    tree = child?.type(child.props);
    effects.forEach(effect => effect());
  }
  render();
  return {
    ui, calls, actions, render, unmount,
    get tree() { return tree; },
    async settle() {
      await new Promise(resolve => setImmediate(resolve));
      render();
    },
  };
}

test('loads the authenticated feed and renders safe card fields across cities', async t => {
  const first = {
    ...row(requestId, 'Satellite Town, Rawalpindi'),
    detailedAddress: 'Private street address',
    customer: { fullName: 'Private customer name', phone: 'Private phone' },
    latitude: 12.34567, title: 'Fake title', bidCount: 799, amount: 'Fake price',
  };
  const h = harness(async () => page([
    first, row('second', 'F-10, Islamabad', 'Electrical'),
    { ...row('third', null), submittedAt: null, biddingDeadline: 'invalid' },
    first,
  ]));
  t.after(h.unmount);
  assert.match(text(h.tree), /Loading available jobs/);
  await h.settle();
  assert.equal(h.calls.length, 1);
  const [call] = h.calls;
  assert.equal(call.baseURL, 'http://localhost:5000/api');
  assert.equal(call.url, '/provider/requests');
  assert.equal(call.method, 'get');
  assert.equal(call.withCredentials, true);
  assert.deepEqual(call.params, { page: 1, limit: 20 });
  const cards = findAll(h.tree, node => node.type === 'article');
  assert.equal(cards.length, 3);
  for (const value of ['Plumbing', 'Repair a leaking pipe', 'OPEN', 'Satellite Town, Rawalpindi',
    requestDate(first.submittedAt), requestDate(first.biddingDeadline)]) {
    assert.ok(text(cards[0]).includes(value), value);
  }
  assert.match(text(cards[1]), /Electrical.*F-10, Islamabad/);
  assert.match(text(cards[2]), /Service area: Not provided/);
  assert.ok(text(cards[2]).includes(requestDate(first.createdAt)));
  assert.match(text(cards[2]), /Bidding deadline: Not available/);
  assert.doesNotMatch(text(h.tree), /Private|12\.34567|799|Fake|Place Bid|Submit Bid|Invalid Date/);
  assert.equal(links(cards[0])[0].props.to, `/provider/job/${requestId}`);
  assert.equal(text(links(cards[0])[0]), 'View Details');
});

test('an empty feed disables pagination and has no fallback records', async t => {
  const h = harness(async () => page([]));
  t.after(h.unmount);
  await h.settle();
  assert.match(text(h.tree), /No matching repair requests are currently available/);
  assert.equal(links(h.tree).length, 0);
  assert.equal(button(h.tree, 'Previous').props.disabled, true);
  assert.equal(button(h.tree, 'Next').props.disabled, true);
});

test('errors are safe, and retry repeats the same page', async t => {
  let attempts = 0;
  const h = harness(async () => {
    if (++attempts === 1) throw httpError(500);
    return page([row(requestId, null)]);
  });
  t.after(h.unmount);
  await h.settle();
  assert.match(text(h.tree), /Unable to load available jobs/);
  assert.doesNotMatch(text(h.tree), /private server detail/);
  button(h.tree, 'Retry').props.onClick();
  h.render();
  assert.match(text(h.tree), /Loading available jobs/);
  await h.settle();
  assert.equal(links(h.tree).length, 1);
  assert.deepEqual(h.calls.map(call => call.params.page), [1, 1]);
});

test('an unauthorized or deleted session delegates to Redux restoration', async () => {
  for (const status of [401, 403, 404]) {
    const h = harness(async () => { throw httpError(status); });
    await h.settle();
    assert.equal(links(h.tree).length, 0);
    assert.deepEqual(h.actions, status === 403 ? [] : [{ type: 'restoreSession' }]);
    h.unmount();
  }
});

test('search is page-local, can be cleared, and resets when navigating pages', async t => {
  const h = harness(async ({ params }) => params.page === 1
    ? page([row(requestId, 'Rawalpindi'), row('second', 'Islamabad', 'Electrical')], 1, 21)
    : page([row('third', 'Lahore')], 2, 21));
  t.after(h.unmount);
  await h.settle();
  const search = value => {
    findAll(h.tree, node => node.type === 'input')[0].props.onChange({ target: { value } });
    h.render();
  };
  assert.match(text(h.tree), /Search this page/);
  assert.match(text(h.tree), /Page 1 of 2/);
  assert.equal(button(h.tree, 'Previous').props.disabled, true);
  search('ELECTRICAL');
  assert.equal(links(h.tree).length, 1);
  assert.match(text(h.tree), /Islamabad/);
  search('no match');
  assert.match(text(h.tree), /No repair requests match your search on this page/);
  button(h.tree, 'Clear search').props.onClick();
  h.render();
  assert.equal(links(h.tree).length, 2);
  search('electrical');
  assert.equal(h.calls.length, 1);
  button(h.tree, 'Next').props.onClick();
  h.render();
  assert.equal(links(h.tree).length, 0);
  await h.settle();
  assert.match(text(h.tree), /Page 2 of 2/);
  assert.match(text(h.tree), /Lahore/);
  assert.equal(button(h.tree, 'Next').props.disabled, true);
  button(h.tree, 'Previous').props.onClick();
  h.render();
  await h.settle();
  assert.deepEqual(h.calls.map(call => call.params.page), [1, 2, 1]);
});

test('an out-of-range page can recover without fetching all intervening pages', async t => {
  const h = harness(async ({ params }) => params.page === 1
    ? page([row(requestId, null)], 1, 21)
    : page([], 2, 1));
  t.after(h.unmount);
  await h.settle();
  button(h.tree, 'Next').props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.tree), /No repair requests are available on this page/);
  assert.match(text(h.tree), /Page 2/);
  assert.equal(button(h.tree, 'Next').props.disabled, true);
  button(h.tree, 'First page').props.onClick();
  h.render();
  await h.settle();
  assert.deepEqual(h.calls.map(call => call.params.page), [1, 2, 1]);
  assert.match(text(h.tree), /Page 1 of 2/);
});

test('a failed second page preserves pagination recovery and retries only that page', async t => {
  let secondPageAttempts = 0;
  const h = harness(async ({ params }) => {
    if (params.page === 1) return page([row(requestId, 'Rawalpindi')], 1, 21);
    if (++secondPageAttempts === 1) return { requests: [] };
    return page([row('second-page', 'Lahore')], 2, 21);
  });
  t.after(h.unmount);
  await h.settle();
  button(h.tree, 'Next').props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.tree), /Unable to load available jobs/);
  assert.doesNotMatch(text(h.tree), /Rawalpindi/);
  assert.equal(button(h.tree, 'Previous').props.disabled, false);
  assert.equal(button(h.tree, 'Next').props.disabled, true);
  button(h.tree, 'Retry').props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.tree), /Page 2 of 2/);
  assert.match(text(h.tree), /Lahore/);
  assert.deepEqual(h.calls.map(call => call.params.page), [1, 2, 2]);
});

test('discarded effects and old account requests cannot populate the feed', async t => {
  const finish = [];
  const h = harness(() => new Promise(resolve => finish.push(resolve)));
  t.after(h.unmount);
  h.unmount();
  h.render();
  await h.settle();
  assert.equal(h.calls.length, 1);
  h.ui.user = { id: 'provider-two', role: 'PROVIDER' };
  h.render();
  assert.equal(h.calls[0].signal.aborted, true);
  await h.settle();
  finish[1](page([row('new-request', 'Lahore')]));
  finish[0](page([row('old-request', 'Rawalpindi')]));
  await h.settle();
  assert.match(text(h.tree), /Lahore/);
  assert.doesNotMatch(text(h.tree), /Rawalpindi/);
});

test('provider navigation preserves guarded paths and details show a safe placeholder', async () => {
  globalThis.feedUI = { user: { id: 'provider-one', fullName: 'Test Provider' } };
  const dashboard = Dashboard();
  for (const route of [ROUTES.providerRequests, ROUTES.providerEarnings, ROUTES.providerReviews, ROUTES.providerOnboarding]) {
    assert.ok(links(dashboard).some(link => link.props.to === route));
  }
  assert.doesNotMatch(text(dashboard), /Verification Pending|Bid Placed|Track/);
  const detail = DetailsPage();
  assert.equal(links(detail)[0].props.to, ROUTES.providerRequests);
  assert.match(text(detail), /details aren’t available here yet/);
  assert.doesNotMatch(text(detail), /Job not found|Job Progress|Start Work/);
  const app = await read('../src/App.jsx');
  assert.match(app, /element: <ProviderOnlyRoute \/>,\s*children: \[[\s\S]*?path: ROUTES\.providerRequests, element: <ProviderRequestsPage \/>[\s\S]*?path: ROUTES\.providerJobDetail, element: <ProviderJobDetailPage \/>/);
});
