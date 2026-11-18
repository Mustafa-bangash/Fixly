import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers';
import { cloneElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryRouter } from 'react-router-dom';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const routes = import.meta.resolve('../src/utils/routes.js');
const router = url(`
  export const Link = 'a';
  export const useParams = () => globalThis.feedUI.params;
  export const useNavigate = () => globalThis.feedUI.navigate;
  export { generatePath } from ${JSON.stringify(import.meta.resolve('react-router-dom'))};
`);
const hooks = url(`
  export const useRef = (...args) => globalThis.feedUI.useRef(...args);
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
const messagingApi = url((await read('../src/api/messagingApi.js'))
  .replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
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
    '../../api/messagingApi.js': messagingApi,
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

function harness(answer, navigation) {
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
    navigate: navigation?.navigate,
    useRef(initial) { return slots[cursor++] ||= { current: initial }; },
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
    ui.params = navigation?.state.matches.at(-1)?.params ?? {};
    const details = navigation && navigation.state.location.pathname !== ROUTES.providerRequests;
    const wrapper = details ? DetailsPage() : null;
    const child = wrapper ? wrapper.props.children[1] : FeedPage();
    if (key !== child?.key) unmount();
    key = child?.key;
    cursor = 0;
    effects = [];
    const content = typeof child?.type === 'function' ? child.type(child.props) : child;
    tree = wrapper ? cloneElement(wrapper, {}, wrapper.props.children[0], content) : content;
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

test('provider navigation preserves the dashboard links and guarded routes', async () => {
  globalThis.feedUI = { user: { id: 'provider-one', fullName: 'Test Provider' } };
  const dashboard = Dashboard();
  for (const route of [ROUTES.providerRequests, ROUTES.providerEarnings, ROUTES.providerReviews, ROUTES.providerOnboarding]) {
    assert.ok(links(dashboard).some(link => link.props.to === route));
  }
  assert.doesNotMatch(text(dashboard), /Verification Pending|Bid Placed|Track/);
  const app = await read('../src/App.jsx');
  assert.match(app, /element: <ProviderOnlyRoute \/>,\s*children: \[[\s\S]*?path: ROUTES\.providerRequests, element: <ProviderRequestsPage \/>[\s\S]*?path: ROUTES\.providerJobDetail, element: <ProviderJobDetailPage \/>/);
});

const secondRequestId = '00000000-0000-4000-8000-000000000002';
const photoUrl = 'https://res.cloudinary.com/fixly/image/upload/pipe.jpg';
const videoUrl = 'https://res.cloudinary.com/fixly/video/upload/pipe.mp4';
const detailPath = id => ROUTES.providerJobDetail.replace(':id', id);
const detail = (id = requestId, fields = {}) => ({
  request: { ...row(id, 'F-10, Islamabad'), media: [], ...fields },
});
const attachment = (id, mediaType, fileUrl) => ({
  id, mediaType, fileUrl, stage: 'BEFORE', createdAt: '2026-11-17T10:00:00Z',
});
const elements = (tree, type) => findAll(tree, node => node.type === type);

function detailsHarness(t, answer, entry = detailPath(requestId)) {
  const navigation = createMemoryRouter([
    { path: ROUTES.providerRequests },
    { path: ROUTES.providerMessages },
    { path: ROUTES.providerJobDetail },
    { path: '/provider/job' },
  ], { initialEntries: [entry] });
  const h = harness(answer, navigation);
  t.after(() => { h.unmount(); navigation.dispose(); });
  return { ...h, navigation, readTree: () => h.tree };
}

test('a fresh direct detail URL loads the matching record through the authenticated API', async t => {
  const h = detailsHarness(t, async () => detail(requestId, {
    media: [
      { ...attachment('photo', 'PHOTO', photoUrl), publicId: 'PRIVATE storage key' },
      attachment('video', 'VIDEO', videoUrl),
    ],
    detailedAddress: 'PRIVATE street address',
    latitude: 123.4567,
    longitude: 456.789,
    customer: { email: 'PRIVATE email', phone: 'PRIVATE phone' },
    title: 'Fake title', bidCount: 899, amount: 'Fake price',
  }), detailPath(requestId.toUpperCase()));
  assert.match(text(h.readTree()), /Loading request details/);
  await h.settle();
  const [call] = h.calls;
  assert.equal(h.calls.length, 1);
  assert.equal(call.method, 'get');
  assert.equal(call.url, `/provider/requests/${requestId.toUpperCase()}`);
  assert.equal(call.baseURL, 'http://localhost:5000/api');
  assert.equal(call.params, undefined);
  assert.equal(call.withCredentials, true);
  const tree = h.readTree();
  assert.equal(text(elements(tree, 'h1')[0]), 'Plumbing');
  for (const value of ['OPEN', 'Repair a leaking pipe', 'F-10, Islamabad',
    requestDate(row(requestId, null).submittedAt), requestDate(row(requestId, null).biddingDeadline)]) {
    assert.ok(text(tree).includes(value), value);
  }
  assert.doesNotMatch(renderToStaticMarkup(tree), /PRIVATE|123\.4567|456\.789|Fake|899|Place Bid|Job Progress/);
  const [photo] = elements(tree, 'img');
  const [video] = elements(tree, 'video');
  assert.equal(photo.props.src, photoUrl);
  assert.equal(photo.props.alt, 'Repair request photo 1');
  assert.equal(links(tree).find(link => link.props.href === photoUrl).props.rel, 'noopener noreferrer');
  assert.equal(video.props.src, videoUrl);
  assert.equal(video.props.controls, true);
  assert.equal(video.props['aria-label'], 'Repair request video 2');
});

test('null area, null deadline and empty media have explicit fallbacks', async t => {
  const h = detailsHarness(t, async () => detail(requestId, {
    serviceArea: null, submittedAt: null, biddingDeadline: null,
  }));
  await h.settle();
  const content = text(h.readTree());
  assert.match(content, /Service areaNot provided/);
  assert.match(content, /No deadline specified/);
  assert.match(content, /No photos or videos were provided/);
  assert.ok(content.includes(requestDate(row(requestId, null).createdAt)));
  assert.doesNotMatch(content, /Expired|Invalid Date/);
});

test('broken items degrade individually and unsafe URLs are never attached', async t => {
  const h = detailsHarness(t, async () => detail(requestId, { media: [
    attachment('photo', 'PHOTO', photoUrl),
    attachment('video', 'VIDEO', videoUrl),
    attachment('unsafe', 'PHOTO', 'javascript:alert(1)'),
  ] }));
  await h.settle();
  assert.equal(elements(h.readTree(), 'img').length, 1);
  assert.doesNotMatch(renderToStaticMarkup(h.readTree()), /javascript:/);
  elements(h.readTree(), 'img')[0].props.onError();
  h.render();
  assert.match(text(h.readTree()), /Repair request photo 1 is unavailable/);
  assert.equal(elements(h.readTree(), 'video').length, 1);
  elements(h.readTree(), 'video')[0].props.onError();
  h.render();
  assert.match(text(h.readTree()), /Repair request video 2 is unavailable/);
  assert.match(text(h.readTree()), /Repair a leaking pipe/);
});

test('missing or malformed IDs show an invalid-link state without calling the API', async t => {
  const h = detailsHarness(t, async () => assert.fail('invalid ID reached API'), '/provider/job');
  await h.settle();
  assert.match(text(h.readTree()), /link is invalid/);
  await h.navigation.navigate(detailPath('bad-id'));
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /link is invalid/);
  assert.deepEqual(h.calls, []);
  assert.equal(links(h.readTree())[0].props.to, ROUTES.providerRequests);
});

test('400, 401, 403 and 404 responses are safe and only 401 restores the session', async t => {
  for (const status of [400, 401, 403, 404]) {
    const h = detailsHarness(t, async () => { throw httpError(status); });
    await h.settle();
    const tree = h.readTree();
    assert.match(text(tree), {
      400: /link is invalid/,
      401: /session could not be confirmed/,
      403: /no longer available or cannot be accessed/,
      404: /no longer available or cannot be accessed/,
    }[status]);
    assert.doesNotMatch(text(tree), /private server detail|Repair a leaking pipe/);
    assert.equal(button(tree, 'Retry'), undefined);
    assert.deepEqual(h.actions, status === 401 ? [{ type: 'restoreSession' }] : []);
    assert.equal(links(tree)[0].props.to, ROUTES.providerRequests);
    h.unmount();
  }
});

test('network and server failures and an inconsistent response can be retried for the same request', async t => {
  let attempts = 0;
  const h = detailsHarness(t, async () => {
    switch (++attempts) {
      case 1: throw new Error('private network detail');
      case 2: throw httpError(500);
      case 3: return detail(secondRequestId, { description: 'Wrong request description' });
      default: return detail();
    }
  });
  for (let i = 0; i < 3; i++) {
    await h.settle();
    assert.match(text(h.readTree()), /Unable to load request details/);
    assert.doesNotMatch(text(h.readTree()), /private|Wrong request description/);
    button(h.readTree(), 'Retry').props.onClick();
    h.render();
    assert.match(text(h.readTree()), /Loading request details/);
  }
  await h.settle();
  assert.match(text(h.readTree()), /Repair a leaking pipe/);
  assert.deepEqual(h.calls.map(call => call.url), Array(4).fill(`/provider/requests/${requestId}`));
});

test('feed links, browser history and the explicit back link resolve to the expected views', async t => {
  const h = detailsHarness(t, async config => config.url === '/provider/requests'
    ? page([row(requestId, 'Islamabad')])
    : detail(), ROUTES.providerRequests);
  await h.settle();
  const viewDetails = links(h.readTree())[0];
  assert.equal(viewDetails.props.to, detailPath(requestId));
  await h.navigation.navigate(viewDetails.props.to);
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /Request information/);
  await h.navigation.navigate(-1);
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /Available Jobs.*Islamabad/);
  await h.navigation.navigate(1);
  h.render();
  await h.settle();
  await h.navigation.navigate(links(h.readTree())[0].props.to);
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /Available Jobs.*Islamabad/);
  assert.deepEqual(h.calls.map(call => call.url), [
    '/provider/requests', `/provider/requests/${requestId}`, '/provider/requests',
    `/provider/requests/${requestId}`, '/provider/requests',
  ]);
});

test('route and account changes abort pending details and discard stale results', async t => {
  const finish = [];
  const h = detailsHarness(t, config => new Promise(resolve => finish.push({ config, resolve })));
  await h.settle();
  await h.navigation.navigate(detailPath(secondRequestId));
  h.render();
  await h.settle();
  assert.equal(finish[0].config.signal.aborted, true);
  h.ui.user = { id: 'provider-two', role: 'PROVIDER' };
  h.render();
  await h.settle();
  assert.equal(finish[1].config.signal.aborted, true);
  finish[2].resolve(detail(secondRequestId, { description: 'Current request details' }));
  finish[0].resolve(detail(requestId, { description: 'Prior route data' }));
  finish[1].resolve(detail(secondRequestId, { description: 'Prior account data' }));
  await h.settle();
  assert.match(text(h.readTree()), /Current request details/);
  assert.doesNotMatch(text(h.readTree()), /Prior route|Prior account/);
});

const conversationId = '11000000-0000-4000-8000-000000000001';
const conversationResponse = (id = conversationId) => ({
  message: 'Conversation retrieved successfully',
  conversation: { id, requestId, providerId: 'provider-one' },
});

test('Ask Customer appears after eligibility loads and opens or resumes the same conversation', async t => {
  let finish;
  let opens = 0;
  const h = detailsHarness(t, async config => {
    if (config.method !== 'post') return detail();
    if (++opens === 1) return new Promise(resolve => { finish = resolve; });
    return conversationResponse();
  });
  assert.equal(button(h.readTree(), 'Ask Customer'), undefined);
  await h.settle();

  const ask = button(h.readTree(), 'Ask Customer').props.onClick;
  const open = ask();
  ask();
  h.render();
  assert.equal(button(h.readTree(), 'Opening conversation…').props.disabled, true);
  await h.settle();
  const [call] = h.calls.filter(call => call.method === 'post');
  assert.equal(opens, 1);
  assert.equal(call.url, '/conversations');
  assert.equal(call.withCredentials, true);
  assert.deepEqual(JSON.parse(call.data), { requestId });

  finish(conversationResponse());
  await open;
  assert.equal(h.navigation.state.location.pathname, ROUTES.providerMessages);
  assert.equal(new URLSearchParams(h.navigation.state.location.search).get('conversationId'), conversationId);

  await h.navigation.navigate(-1);
  h.render();
  await h.settle();
  assert.equal(h.navigation.state.location.pathname, detailPath(requestId));
  await button(h.readTree(), 'Ask Customer').props.onClick();
  assert.equal(opens, 2);
  assert.equal(new URLSearchParams(h.navigation.state.location.search).get('conversationId'), conversationId);
});

test('Ask Customer stays hidden for unavailable and unauthorized details', async t => {
  for (const status of [401, 403, 404]) {
    const h = detailsHarness(t, async () => { throw httpError(status); });
    await h.settle();
    assert.equal(button(h.readTree(), 'Ask Customer'), undefined);
    assert.ok(h.calls.every(call => call.method === 'get'));
    h.unmount();
  }
});

test('Ask Customer retries network errors and rejects mismatched or malformed responses', async t => {
  let opens = 0;
  const h = detailsHarness(t, async config => {
    if (config.method !== 'post') return detail();
    switch (++opens) {
      case 1: throw new Error('Private server information');
      case 2: return { conversation: { ...conversationResponse().conversation, providerId: 'other-account' } };
      case 3: return conversationResponse('invalid-id');
      case 4: return { conversation: { ...conversationResponse().conversation, requestId: secondRequestId } };
      default: return conversationResponse();
    }
  });
  await h.settle();
  for (let attempt = 0; attempt < 4; attempt++) {
    await button(h.readTree(), 'Ask Customer').props.onClick();
    h.render();
    assert.match(text(h.readTree()), /Unable to open the conversation/);
    assert.doesNotMatch(text(h.readTree()), /Private server information/);
    assert.equal(h.navigation.state.location.pathname, detailPath(requestId));
  }
  await button(h.readTree(), 'Ask Customer').props.onClick();
  assert.equal(h.navigation.state.location.pathname, ROUTES.providerMessages);
});

test('Ask Customer handles 401 with session restoration and 403 or 404 with one safe message', async t => {
  for (const status of [401, 403, 404]) {
    const h = detailsHarness(t, async config => {
      if (config.method === 'post') throw httpError(status);
      return detail();
    });
    await h.settle();
    await button(h.readTree(), 'Ask Customer').props.onClick();
    h.render();
    assert.match(text(h.readTree()), status === 401 ? /session could not be confirmed/ : /conversation is unavailable/);
    assert.equal(h.navigation.state.location.pathname, detailPath(requestId));
    assert.deepEqual(h.actions, status === 401 ? [{ type: 'restoreSession' }] : []);
    h.unmount();
  }
});

test('changing request IDs aborts an in-flight Ask Customer action', async t => {
  let finish;
  const h = detailsHarness(t, async config => config.method === 'post'
    ? new Promise(resolve => { finish = resolve; })
    : detail(config.url.split('/').at(-1)));
  await h.settle();
  const pending = button(h.readTree(), 'Ask Customer').props.onClick();
  await h.settle();
  await h.navigation.navigate(detailPath(secondRequestId));
  h.render();
  assert.equal(h.calls.find(call => call.method === 'post').signal.aborted, true);
  finish(conversationResponse());
  await pending;
  assert.equal(h.navigation.state.location.pathname, detailPath(secondRequestId));
});
