import { backModule } from './helpers/customerBack.js';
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
const bidApi = url((await read('../src/api/providerBidApi.js'))
  .replace("'./axiosInstance.js'", JSON.stringify(apiUrl))
  .replace("'./providerRequestApi.js'", JSON.stringify(providerApi)));
const repairApi = url((await read('../src/api/repairRequestApi.js'))
  .replace('"./axiosInstance.js"', JSON.stringify(apiUrl)));
const dates = url((await read('../src/utils/customerRequests.js'))
  .replace("'../api/repairRequestApi.js'", JSON.stringify(repairApi)));

const controls = await transformWithOxc(await read('../src/components/common/ProviderListControls.jsx'),
  'ProviderListControls.jsx', { jsx: { runtime: 'automatic' } });
const controlsUrl = url(controls.code.replace(/from (["'])react\/jsx-runtime\1/g,
  `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));

async function loadPage(name, path) {
  let source = await read(path || `../src/pages/provider/${name}.jsx`);
  const imports = {
    '../../components/common/ProviderListControls.jsx': controlsUrl,
    '../../components/common/CustomerBack.jsx': backModule,
    '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'),
    '../../hooks/useProviderWork.js': url('export const useProviderWork=()=>null;'),
    react: hooks,
    '../../api/profileApi.js': url((await read('../src/api/profileApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl))),
    '../../components/complaints/ComplaintLink.jsx': url('export default function ComplaintLink(){return null;}'),
    '../../components/performance/ProviderPerformancePanel.jsx': url('export default function Performance(){return null;}'),
    '../../utils/repairRequest.js': import.meta.resolve('../src/utils/repairRequest.js'),
    '../../api/axiosInstance.js': apiUrl,
    'react-redux': redux,
    'react-router-dom': router,
    '../../api/providerRequestApi.js': providerApi,
    '../../api/providerBidApi.js': bidApi,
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

const SettingsPage = await loadPage('EmergencyAvailabilitySettings', '../src/components/common/EmergencyAvailabilitySettings.jsx');
const FeedPage = await loadPage('ProviderRequestsPage');
const DetailsPage = await loadPage('ProviderJobDetailPage');
const BidsPage = await loadPage('ProviderBidsPage');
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

function harness(answer, navigation, Component) {
  let slots = [];
  let cursor, effects, tree, key;
  const calls = [];
  const actions = [];
  api.defaults.adapter = async config => {
    calls.push(config);
    return { data: await answer(config), status: config.url.endsWith('/bids') ? 201 : 200, headers: {}, config };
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
        previous?.cleanup?.();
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
    const bids = navigation?.state.location.pathname.startsWith(ROUTES.providerBids);
    const details = navigation && !bids && navigation.state.location.pathname !== ROUTES.providerRequests;
    const wrapper = details ? DetailsPage() : null;
    const child = Component ? Component() : wrapper ? wrapper.props.children[1] : bids ? BidsPage() : FeedPage();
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
  assert.deepEqual(call.params, { view: 'feed', page: 1, limit: 20, sort: 'newest' });
  const cards = findAll(h.tree, node => node.type === 'article');
  assert.equal(cards.length, 3);
  for (const value of ['Plumbing', 'Repair a leaking pipe', 'Satellite Town, Rawalpindi', 'Bid closes', 'PKT']) {
    assert.ok(text(cards[0]).includes(value), value);
  }
  assert.match(text(cards[1]), /Electrical.*F-10, Islamabad/);
  assert.match(text(cards[2]), /Area not provided/);
  assert.equal(button(h.tree, 'Next'), undefined);
  assert.match(text(cards[2]), /Deadline unavailable/);
  assert.doesNotMatch(text(h.tree), /Private|12\.34567|799|Fake|Place Bid|Submit Bid|Invalid Date/);
  assert.equal(links(cards[0])[0].props.to, `/provider/job/${requestId}`);
  assert.equal(text(links(cards[0])[0]), 'View job');
});

test('an empty feed hides pagination and has no fallback records', async t => {
  const h = harness(async () => page([]));
  t.after(h.unmount);
  await h.settle();
  assert.match(text(h.tree), /No available jobs yet/);
  assert.equal(links(h.tree).length, 0);
  assert.equal(button(h.tree, 'Previous'), undefined);
  assert.equal(button(h.tree, 'Next'), undefined);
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

test('category and deadline changes query the full feed and reset pagination', async t => {
  const categories = [{ id: 'a', name: 'Plumbing' }, { id: 'b', name: 'Painter' }];
  const h = harness(async ({ params }) => ({
    ...page([row(requestId, 'Islamabad', params.service ? 'Painter' : 'Plumbing')], params.page, params.service ? 3 : 21),
    categories,
  }));
  t.after(h.unmount);
  await h.settle();
  assert.match(text(h.tree), /Page 1 of 2/);
  button(h.tree, 'Next').props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.tree), /Page 2 of 2/);
  const choose = async (label, value) => {
    findAll(h.tree, node => node.props['aria-label'] === label)[0].props.onChange({ target: { value } });
    h.render();
    await h.settle();
  };
  await choose('Sort jobs', 'deadline');
  await choose('Service category', 'b');
  assert.deepEqual(h.calls.at(-1).params, { view: 'feed', page: 1, limit: 20, service: 'b', sort: 'deadline' });
  assert.match(text(h.tree), /Available jobs\(3\)/);
  assert.equal(button(h.tree, 'Next'), undefined);
});

test('emergency and pending bid cards show media counts and separate job and bid links', async t => {
  const h = harness(async () => page([{ ...row(requestId, 'Islamabad'), isEmergency: true,
    emergencyType: 'FLOODING', myBid: { id: requestId, status: 'PENDING' }, photoCount: 2, videoCount: 1 }]));
  t.after(h.unmount);
  await h.settle();
  assert.match(text(h.tree), /Emergency · Flooding.*2 photos.*1 video.*Bid submitted/);
  assert.deepEqual(Object.fromEntries(links(h.tree).map(link => [text(link), link.props.to])), {
    'View job': '/provider/job/' + requestId, 'View my bid': '/provider/bids/' + requestId,
  });
});

test('single-category jobs with identical deadlines hide controls and use singular media labels', async t => {
  const h = harness(async () => page([
    { ...row(requestId, 'Islamabad'), photoCount: 1, videoCount: 0 },
    { ...row('other', 'Islamabad'), videoCount: 2 },
  ]));
  t.after(h.unmount);
  await h.settle();
  assert.equal(findAll(h.tree, n => n.type === 'select').length, 0);
  const cards = findAll(h.tree, n => n.type === 'article');
  assert.match(text(cards[0]), /1 photo/);
  assert.doesNotMatch(text(cards[0]), /1 photos|0 video/);
  assert.match(text(cards[1]), /2 videos/);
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
  assert.equal(button(h.tree, 'Next'), undefined);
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
  assert.ok(button(h.tree, 'Previous'));
  assert.equal(button(h.tree, 'Next'), undefined);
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
  for (const route of [ROUTES.providerRequests]) {
    assert.ok(links(dashboard).some(link => link.props.to === route));
  }
  assert.doesNotMatch(text(dashboard), /Verification Pending|Bid Placed|Track/);
  const app = await read('../src/App.jsx');
  assert.match(app.slice(app.indexOf('element: <ProviderOnlyRoute />')), /path: ROUTES\.providerBids, element: <ProviderBidsPage \/>/);
});

const secondRequestId = '00000000-0000-4000-8000-000000000002';
const photoUrl = 'https://res.cloudinary.com/fixly/image/upload/pipe.jpg';
const videoUrl = 'https://res.cloudinary.com/fixly/video/upload/pipe.mp4';
const detailPath = id => ROUTES.providerJobDetail.replace(':id', id);
const detail = (id = requestId, fields = {}) => ({
  request: { ...row(id, 'F-10, Islamabad'), media: [], myBid: null, hasAcceptedBid: false, ...fields },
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
    { path: ROUTES.providerBidDetail },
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
  assert.match(text(h.readTree()), /Available jobs.*Islamabad/);
  await h.navigation.navigate(1);
  h.render();
  await h.settle();
  await h.navigation.navigate(links(h.readTree())[0].props.to);
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /Available jobs.*Islamabad/);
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

const eligibleBid = { canSubmit: true, reason: null };
const bidDetail = fields => detail(requestId, {
  biddingDeadline: new Date(Date.now() + 60000).toISOString(), bidEligibility: eligibleBid, ...fields,
});
const bidRow = { id: secondRequestId, requestId, providerId: 'provider-one', status: 'PENDING' };
const bidForm = h => elements(h.readTree(), 'form')[0];
function openBidForm(h) {
  button(h.readTree(), 'Submit Bid').props.onClick();
  h.render();
}
function fillBidForm(h, price = '2500.00', proposal = '  I can replace the valve.  ') {
  elements(h.readTree(), 'input')[0].props.onChange({ target: { value: price } });
  elements(h.readTree(), 'textarea')[0].props.onChange({ target: { value: proposal } });
  h.render();
}
const sendBid = h => bidForm(h).props.onSubmit({ preventDefault() {} });

test('bid form validates exact decimal strings and trimmed proposals and can be cancelled', async t => {
  const h = detailsHarness(t, async () => bidDetail());
  await h.settle();
  assert.ok(button(h.readTree(), 'Ask Customer'));
  openBidForm(h);
  for (const price of ['', '0.00', '-1', '1e3', '12.345', '9'.repeat(36)]) {
    fillBidForm(h, price, ' ');
    await sendBid(h);
    h.render();
    assert.match(text(h.readTree()), /Enter a positive PKR amount/);
    assert.match(text(h.readTree()), /Enter a proposal/);
  }
  fillBidForm(h, '1', 'x'.repeat(1001));
  await sendBid(h);
  h.render();
  assert.match(text(h.readTree()), /up to 1,000 characters/);
  button(h.readTree(), 'Cancel').props.onClick();
  h.render();
  assert.equal(bidForm(h), undefined);
  assert.equal(h.calls.length, 1);
});

test('submission uses the shared client once and displays the confirmed pending bid', async t => {
  let finish;
  const h = detailsHarness(t, async config => config.method === 'post'
    ? new Promise(resolve => { finish = resolve; })
    : bidDetail());
  await h.settle();
  openBidForm(h);
  fillBidForm(h);
  elements(h.readTree(), 'select')[0].props.onChange({ target: { value: '30' } });
  h.render();
  const sending = sendBid(h);
  await sendBid(h);
  h.render();
  assert.equal(button(h.readTree(), 'Submitting bid…').props.disabled, true);
  assert.equal(elements(h.readTree(), 'input')[0].props.value, '2500.00');
  const posts = h.calls.filter(call => call.method === 'post');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, `/provider/requests/${requestId}/bids`);
  assert.equal(posts[0].withCredentials, true);
  assert.deepEqual(JSON.parse(posts[0].data), { price: '2500.00', note: 'I can replace the valve.', warrantyDays: 30 });
  finish({ bid: bidRow });
  await sending;
  h.render();
  assert.match(text(h.readTree()), /Your bid has been submitted successfully/);
  assert.match(text(h.readTree()), /Bid Submitted/);
  const viewMyBid = links(h.readTree()).find(link => text(link) === 'View My Bid');
  await h.navigation.navigate(viewMyBid.props.to);
  assert.equal(h.navigation.state.location.pathname, ROUTES.providerBidDetail.replace(':bidId', bidRow.id));
  assert.equal(button(h.readTree(), 'Submit Bid'), undefined);
});

test('reopened details read persisted pending bids and block missing deadlines or accepted requests', async t => {
  for (const fields of [
    { myBid: bidRow }, { biddingDeadline: null }, { biddingDeadline: new Date(0).toISOString() },
    { hasAcceptedBid: true }, { status: 'CANCELLED' }, { status: 'CONFIRMED' },
  ]) {
    const h = detailsHarness(t, async () => bidDetail(fields));
    await h.settle();
    assert.equal(button(h.readTree(), 'Submit Bid'), undefined);
    if (fields.myBid) assert.match(text(h.readTree()), /Bid Submitted/);
    h.unmount();
  }
});

test('the deadline closes the bid form and prevents a stale submit handler from submitting', async t => {
  const deadline = Date.now() + 60000;
  const h = detailsHarness(t, async () => bidDetail({ biddingDeadline: new Date(deadline).toISOString() }));
  await h.settle();
  openBidForm(h);
  fillBidForm(h);
  const submit = bidForm(h).props.onSubmit;
  t.mock.method(Date, 'now', () => deadline);
  h.render();
  assert.equal(button(h.readTree(), 'Submit Bid'), undefined);
  assert.equal(bidForm(h), undefined);
  assert.match(text(h.readTree()), /Bidding Closed/);
  await submit({ preventDefault() {} });
  assert.equal(h.calls.length, 1);
});

test('bid errors are safe and conflicts or uncertain submissions reconcile through details', async t => {
  const privacy = 'Contact details and off-platform arrangements cannot be shared before booking. Keep the conversation on Fixly.';
  for (const [status, message, pattern, next] of [
    [400, privacy, /Contact details and off-platform/, 'unchanged'],
    [401, 'PRIVATE', /Your session could not be confirmed/, 'unchanged'],
    [403, 'PRIVATE', /You cannot submit an offer for this job right now/, 'unchanged'],
    [404, 'PRIVATE', /no longer available/, 'unavailable'],
    [409, 'This request is no longer open for bidding.', /no longer available/, 'unavailable'],
    [409, 'You already have an active bid for this request.', /Bid Submitted/, 'pending'],
    [409, 'PRIVATE', /You cannot submit an offer for this job right now/, 'unchanged'],
    [undefined, 'PRIVATE', /Bid Submitted/, 'pending'],
  ]) {
    let posted = false;
    const h = detailsHarness(t, async config => {
      if (config.method === 'post') {
        posted = true;
        const error = new Error(message);
        if (status) error.response = { status, data: { message } };
        throw error;
      }
      if (posted && next === 'unavailable') throw httpError(404);
      return bidDetail({ myBid: posted && next === 'pending' ? bidRow : null });
    });
    await h.settle();
    openBidForm(h);
    fillBidForm(h);
    await sendBid(h);
    h.render();
    await h.settle();
    assert.match(text(h.readTree()), pattern);
    assert.doesNotMatch(text(h.readTree()), /PRIVATE|submitted successfully/);
    if (next === 'pending') {
      assert.match(text(h.readTree()), /Bid Submitted/);
      assert.equal(button(h.readTree(), 'Submit Bid'), undefined);
    }
    if (status === 401) assert.deepEqual(h.actions, [{ type: 'restoreSession' }]);
    if (!status || status >= 403) assert.equal(h.calls.filter(call => call.method === 'get').length, 2);
    h.unmount();
  }
});

test('changing requests aborts an in-flight bid and ignores its late response', async t => {
  let finish;
  const h = detailsHarness(t, async config => config.method === 'post'
    ? new Promise(resolve => { finish = resolve; })
    : detail(config.url.split('/').at(-1), {
      biddingDeadline: new Date(Date.now() + 60000).toISOString(),
      bidEligibility: eligibleBid,
    }));
  await h.settle();
  openBidForm(h);
  fillBidForm(h);
  const sending = sendBid(h);
  const post = h.calls.find(call => call.method === 'post');
  await h.navigation.navigate(detailPath(secondRequestId));
  h.render();
  assert.equal(post.signal.aborted, true);
  finish({ bid: bidRow });
  await sending;
  await h.settle();
  assert.doesNotMatch(text(h.readTree()), /submitted successfully|Bid Submitted/);
  assert.ok(button(h.readTree(), 'Submit Bid'));
});

test('the server reason controls the non-actionable bid status and leaves Ask Customer available', async t => {
  for (const [reason, label] of [
    ['PROFILE_VERIFICATION_PENDING', 'Verification Pending'],
    ['SKILL_APPROVAL_PENDING', 'Skill Approval Pending'],
    ['SKILL_NOT_AVAILABLE', 'Skill Not Available'],
    ['BIDDING_CLOSED', 'Bidding Closed'],
    ['JOB_ALREADY_ASSIGNED', 'Job Already Assigned'],
    ['unrecognized', 'Unable to Submit Bid'],
    [undefined, 'Unable to Submit Bid'],
  ]) {
    const h = detailsHarness(t, async () => bidDetail({
      bidEligibility: reason ? { canSubmit: false, reason } : undefined,
    }));
    await h.settle();
    assert.ok(elements(h.readTree(), 'h2').some(heading => text(heading) === label), label);
    assert.equal(button(h.readTree(), 'Submit Bid'), undefined);
    assert.equal(bidForm(h), undefined);
    assert.ok(button(h.readTree(), 'Ask Customer'));
    h.unmount();
  }
});

test('a submission-time 403 refreshes details and replaces the form with the current verification status', async t => {
  let revoked = false;
  const h = detailsHarness(t, async config => {
    if (config.method === 'post') {
      revoked = true;
      throw httpError(403);
    }
    return bidDetail(revoked ? { bidEligibility: { canSubmit: false, reason: 'SKILL_APPROVAL_PENDING' } } : {});
  });
  await h.settle();
  openBidForm(h);
  fillBidForm(h);
  await sendBid(h);
  h.render();
  await h.settle();
  assert.deepEqual(h.calls.map(call => call.method), ['get', 'post', 'get']);
  assert.match(text(h.readTree()), /Skill Approval Pending.*Your matching skill is awaiting approval/);
  assert.doesNotMatch(text(h.readTree()), /private server detail|You cannot submit an offer for this job right now/);
  assert.equal(button(h.readTree(), 'Submit Bid'), undefined);
  assert.equal(bidForm(h), undefined);
});

function myBidsHarness(t, answer, entry = ROUTES.providerBids) {
  const navigation = createMemoryRouter([
    { path: ROUTES.providerBids }, { path: ROUTES.providerBidDetail },
  ], { initialEntries: [entry] });
  const h = harness(answer, navigation);
  t.after(() => { h.unmount(); navigation.dispose(); });
  return { ...h, navigation, readTree: () => h.tree };
}

const trackedBid = (id = secondRequestId, fields = {}) => ({
  id, requestId, price: '12345678901234567890.123456789', status: 'PENDING',
  createdAt: '2026-11-20T19:10:00.000Z',
  request: { category: { id: 'category', name: 'Plumbing' }, status: 'CANCELLED', biddingDeadline: null },
  ...fields,
});
const bidsPage = (bids, page = 1, total = bids.length) => ({
  bids, pagination: { page, limit: 20, total, totalPages: Math.ceil(total / 20) },
  counts: {
    all: total, pending: bids.filter(b => b.status === 'PENDING').length,
    accepted: bids.filter(b => b.status === 'ACCEPTED').length,
    closed: total - bids.filter(b => ['ACCEPTED', 'PENDING'].includes(b.status)).length,
  },
});
const bidPath = id => ROUTES.providerBidDetail.replace(':bidId', id);
const extraBidId = '00f02ecb-17bf-454d-8d4e-4c2561bf9a45';

test('My Bids fetches persisted statuses in server order, paginates and refreshes', async t => {
  let status = 'PENDING';
  const h = myBidsHarness(t, async config => config.params.page === 1
    ? bidsPage(Array.from({ length: 20 }, (_, i) => trackedBid(
      `00000000-0000-4000-8000-${String(i + 10).padStart(12, '0')}`, { status },
    )), 1, 21)
    : bidsPage([trackedBid(extraBidId, { status: 'WITHDRAWN' })], 2, 21));
  assert.match(text(h.readTree()), /Loading your bids/);
  await h.settle();
  assert.equal(h.calls[0].url, '/provider/bids');
  assert.equal(h.calls[0].withCredentials, true);
  assert.match(text(h.readTree()), /PKR 12,345,678,901,234,567,890\.123456789/);
  assert.equal(button(h.readTree(), 'Previous').props.disabled, true);
  assert.match(text(h.readTree()), /PlumbingPending.*Request cancelled/);
  const details = links(h.readTree()).filter(link => text(link) === 'View bid');
  assert.equal(details.length, 20);
  assert.match(details[0].props.to, /000000000010$/);
  status = 'ACCEPTED';
  findAll(h.readTree(), n => n.props['aria-label'] === 'Refresh bids')[0].props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /PlumbingAccepted/);
  button(h.readTree(), 'Next').props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /PlumbingWithdrawn/);
  assert.match(text(h.readTree()), /Page 2 of 2/);
  assert.equal(button(h.readTree(), 'Next').props.disabled, true);
  assert.equal(links(h.readTree()).find(link => text(link) === 'View bid').props.to, bidPath(extraBidId));
  button(h.readTree(), 'Previous').props.onClick();
  h.render();
  await h.settle();
  assert.equal(h.calls.at(-1).params.page, 1);
});

test('bid tabs use account-wide totals, reset the page and link only to confirmed booking IDs', async t => {
  const counts = { all: 23, pending: 20, accepted: 1, closed: 2 };
  const pending = Array.from({ length: 20 }, (_, i) => trackedBid('00000000-0000-4000-8000-' + String(i).padStart(12, '0')));
  const accepted = trackedBid(requestId, { status: 'ACCEPTED', price: '5000.00', booking: { id: extraBidId, status: 'CONFIRMED' } });
  const closed = [trackedBid(extraBidId, { status: 'REJECTED' }), trackedBid(secondRequestId, { status: 'WITHDRAWN' })];
  const h = myBidsHarness(t, async ({ params: { tab, page } }) => ({
    ...bidsPage(({ all: page === 1 ? pending : [accepted, ...closed], pending, accepted: [accepted], closed })[tab], page, counts[tab]),
    counts,
  }));
  await h.settle();
  const click = async label => {
    button(h.readTree(), label).props.onClick();
    h.render();
    await h.settle();
  };
  await click('Next');
  await click('Accepted1');
  assert.deepEqual(h.calls.at(-1).params, { tab: 'accepted', page: 1 });
  assert.match(text(h.readTree()), /PKR 5,000Estimated arrival.*Booking confirmedView bidView booking/);
  assert.equal(links(h.readTree()).find(l => text(l) === 'View booking').props.to, '/provider/bookings/' + extraBidId);
  await click('Closed2');
  assert.match(text(h.readTree()), /PlumbingRejected.*PlumbingWithdrawn/);
  assert.doesNotMatch(text(h.readTree()), /View booking|Page 1 of/);
  await click('Pending20');
  assert.equal(links(h.readTree()).length, 20);
});

test('completed bid cards show the submission date, arrival estimate, coverage and service outcome', async t => {
  const h = myBidsHarness(t, async () => bidsPage([trackedBid(requestId, {
    status: 'ACCEPTED', price: '5000', etaMinutes: 25, warrantyDays: 30,
    booking: { id: extraBidId, status: 'COMPLETED' },
  })]));
  await h.settle();
  const card = findAll(h.readTree(), node => node.type === 'li')[0];
  assert.match(text(card), /Submitted 21 Nov 2026Bid amountPKR 5,000/);
  assert.match(text(card), /Estimated arrival25 minutesWarranty30 days · Workmanship only/);
  assert.match(text(card), /Service completedView bidView booking/);
  assert.deepEqual(links(card).map(item => item.props.to), [bidPath(requestId), '/provider/bookings/' + extraBidId]);
});

test('My Bids distinguishes retryable errors from an empty account', async t => {
  let shouldFail = true;
  const h = myBidsHarness(t, async () => {
    if (shouldFail) throw httpError(500);
    return bidsPage([]);
  });
  await h.settle();
  assert.match(text(h.readTree()), /Unable to load bids/);
  assert.doesNotMatch(text(h.readTree()), /haven't submitted/);
  shouldFail = false;
  button(h.readTree(), 'Retry').props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /You haven't submitted any bids yet/);
  assert.equal(links(h.readTree())[0].props.to, ROUTES.providerRequests);
});

test('Bid Details supports direct URLs, refresh, plain proposal text and conditional Job Details', async t => {
  let canViewRequest = false;
  let etaMinutes = null;
  const h = myBidsHarness(t, async config => config.params ? bidsPage([]) : ({
    bid: trackedBid(secondRequestId, { note: '<b>Original quote</b>\nSecond line', etaMinutes, canViewRequest }),
  }), bidPath(secondRequestId));
  await h.settle();
  assert.equal(h.calls[0].url, `/provider/bids/${secondRequestId}`);
  assert.match(text(h.readTree()), /Bid detailsPlumbingPendingSubmitted.*PKT.*Request cancelled/s);
  assert.match(renderToStaticMarkup(h.readTree()), /&lt;b&gt;Original quote&lt;\/b&gt;/);
  assert.doesNotMatch(text(h.readTree()), /Estimated arrival|View job details/);
  canViewRequest = true;
  etaMinutes = 25;
  findAll(h.readTree(), n => n.props['aria-label'] === 'Refresh bid')[0].props.onClick();
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /Estimated arrival25 minutesArrival time may vary/);
  assert.equal(links(h.readTree()).find(link => text(link) === 'View job details').props.to, detailPath(requestId));
  const back = links(h.readTree()).find(link => text(link).includes('Back to My bids'));
  await h.navigation.navigate(back.props.to);
  h.render();
  await h.settle();
  assert.match(text(h.readTree()), /You haven't submitted any bids yet/);
});

test('Bid details only offers revisions for eligible pending bids and preserves the submitted terms', async t => {
  for (const [status, canRevise] of [['PENDING', true], ['PENDING', false], ['WITHDRAWN', false], ['ACCEPTED', false]]) {
    const h = myBidsHarness(t, async () => ({ bid: trackedBid(secondRequestId, {
      request: { category: { name: 'Painter' }, status: 'OPEN', biddingDeadline: '2099-01-01T00:00:00Z' },
      status, canViewRequest: true, canRevise, price: '5000.00', warrantyDays: 15, etaMinutes: 35, note: 'Two coats.',
    }) }), bidPath(secondRequestId));
    await h.settle();
    const content = text(h.readTree());
    assert.match(content, /Your proposalTwo coats.*Quoted pricePKR 5,000Estimated arrival35 minutes.*15 days · Workmanship only/);
    assert.equal(content.includes('Revise bid'), canRevise);
    assert.equal(content.includes('View job details'), status === 'PENDING');
    assert.doesNotMatch(content, /View booking/);
    h.unmount();
  }
});

test('missing bid details and expired sessions have safe errors', async t => {
  for (const status of [404, 403, 401]) {
    const h = myBidsHarness(t, async () => { throw httpError(status); }, bidPath(secondRequestId));
    await h.settle();
    assert.match(text(h.readTree()), status === 404 ? /could not be found or accessed/ : /session could not be confirmed/);
    assert.doesNotMatch(text(h.readTree()), /private server detail/);
    assert.deepEqual(h.actions, status === 401 ? [{ type: 'restoreSession' }] : []);
    h.unmount();
  }
});

test('switching provider accounts discards stale bid responses and state', async t => {
  let finish;
  const h = myBidsHarness(t, async () => h.calls.length === 1
    ? new Promise(resolve => { finish = resolve; }) : bidsPage([]));
  await h.settle();
  h.ui.user = { id: 'provider-two', role: 'PROVIDER' };
  h.render();
  assert.equal(h.calls[0].signal.aborted, true);
  await h.settle();
  finish(bidsPage([trackedBid()]));
  await h.settle();
  assert.match(text(h.readTree()), /You haven't submitted any bids yet/);
  assert.doesNotMatch(text(h.readTree()), /Plumbing|123456789/);
});

test('My Bids routes stay in the provider guard with desktop and mobile navigation', async () => {
  const app = await read('../src/App.jsx');
  assert.match(app.slice(app.indexOf('element: <ProviderOnlyRoute />')), /path: ROUTES\.providerBids, element: <ProviderBidsPage \/>/);
  const header = await read('../src/layouts/Header.jsx');
  assert.match(header, /ROUTES\.providerBids, 'My bids'/);
  const authNav = await read('../src/utils/authNavigation.js');
  const { providerLoginDestination } = await import(url(authNav.replace("'./routes.js'", JSON.stringify(routes))));
  assert.equal(providerLoginDestination({ pathname: bidPath(secondRequestId) }), bidPath(secondRequestId));
  assert.equal(providerLoginDestination({ pathname: ROUTES.providerBids }), ROUTES.providerBids);
});

test('My Bids and bid details display only the server-projected selection outcomes', async t => {
  const outcomes = [
    trackedBid(secondRequestId, { status: 'ACCEPTED', statusLabel: 'Job Won',
      statusMessage: 'Congratulations! The customer selected your offer.' }),
    trackedBid(extraBidId, { status: 'REJECTED', statusLabel: 'Job Awarded to Another Provider',
      statusMessage: 'The customer selected another provider for this job. Better luck next time! Explore more available jobs.' }),
    trackedBid(requestId, { status: 'REJECTED', statusLabel: 'Rejected', statusMessage: null }),
  ];
  const h = myBidsHarness(t, async config => config.params ? bidsPage(outcomes) : ({
    bid: { ...outcomes.find(bid => config.url.endsWith(bid.id)), note: null, etaMinutes: null, canViewRequest: false,
      ...(config.url.endsWith(secondRequestId) && { booking: { id: requestId, status: 'COMPLETED' } }) },
  }));
  await h.settle();
  assert.match(text(h.readTree()), /PlumbingAccepted/);
  assert.match(text(h.readTree()), /Awarded to another provider/);
  assert.match(text(h.readTree()), /PlumbingRejected/);
  assert.doesNotMatch(text(h.readTree()), /View booking|Congratulations/);
  for (const [id, pattern, absent] of [
    [secondRequestId, /PlumbingAccepted.*Service completed/, /Revise bid|Your proposal/],
    [extraBidId, /PlumbingRejected.*Awarded to another provider/, /View booking|Revise bid/],
    [requestId, /PlumbingRejected/, /Awarded to another provider|Revise bid/],
  ]) {
    await h.navigation.navigate(bidPath(id));
    h.render();
    await h.settle();
    assert.match(text(h.readTree()), pattern);
    assert.doesNotMatch(text(h.readTree()), absent);
    const bookingLink = links(h.readTree()).find(link => text(link) === 'View booking');
    assert.equal(bookingLink?.props.to, id === secondRequestId ? ROUTES.providerBookingDetail.replace(':bookingId', requestId) : undefined);
  }
});

test('emergency bid requires an estimated arrival time and sends it as a number', async t => {
  const h=detailsHarness(t,async config=>config.method==='post'?{bid:bidRow}:bidDetail({isEmergency:true,emergencyType:'FLOODING'}));
  await h.settle();
  assert.match(text(h.readTree()),/Emergency · Flooding/);
  openBidForm(h);fillBidForm(h);
  assert.equal(findAll(h.readTree(),n=>n.props.id==='bid-eta')[0].props.required,true);
  await sendBid(h);h.render();
  assert.match(text(h.readTree()),/Enter an estimated arrival time/);
  assert.equal(h.calls.filter(c=>c.method==='post').length,0);
  findAll(h.readTree(),n=>n.props.id==='bid-eta')[0].props.onChange({target:{value:'25'}});
  h.render();await sendBid(h);h.render();
  assert.equal(JSON.parse(h.calls.find(c=>c.method==='post').data).etaMinutes,25);
  assert.match(text(h.readTree()),/Bid Submitted/);
});
test('emergency settings load default-off and patch only availability, preserving confirmed state on errors',async t=>{
  let saved=false,fail=false;
  const h=harness(async config=>{
    if(config.method==='patch'){
      if(fail)throw httpError(503);
      saved=JSON.parse(config.data).emergencyAvailable;
    }
    return {profile:{providerProfile:{emergencyAvailable:saved}}};
  },null,SettingsPage);
  t.after(h.unmount);
  assert.match(text(h.tree),/Loading emergency availability/);
  await h.settle();
  const toggle=()=>findAll(h.tree,n=>n.type==='input'&&n.props.type==='checkbox')[0];
  assert.equal(toggle().props.checked,false);
  await toggle().props.onChange({target:{checked:true}});h.render();
  assert.equal(toggle().props.checked,true);
  assert.deepEqual(JSON.parse(h.calls.find(c=>c.method==='patch').data),{emergencyAvailable:true});
  fail=true;await toggle().props.onChange({target:{checked:false}});h.render();
  assert.equal(toggle().props.checked,true);
  assert.match(text(h.tree),/Unable to save/);
  assert.match(text(h.tree),/Existing bids and confirmed bookings remain accessible/);
});
test('emergency settings load failures support retry',async t=>{
  let fail=true;
  const h=harness(async()=>{if(fail)throw httpError(503);return {profile:{providerProfile:{emergencyAvailable:false}}};},null,SettingsPage);
  t.after(h.unmount);await h.settle();
  assert.match(text(h.tree),/Unable to load emergency availability/);
  fail=false;button(h.tree,'Retry').props.onClick();h.render();await h.settle();
  assert.equal(findAll(h.tree,n=>n.type==='input')[0].props.checked,false);
});
