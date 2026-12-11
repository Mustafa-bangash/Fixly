import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { transformWithOxc } from 'vite';
import { calculateProviderScore, customerScoreView } from '../../../Backend/src/services/providerScoreService.js';
import { validProviderPerformance } from '../src/utils/providerPerformance.js';
import { ROUTES } from '../src/utils/routes.js';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const axiosUrl = url((await read('../src/api/axiosInstance.js')).replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
  .replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(axiosUrl);
const scoreUtils = url((await read('../src/utils/customerRequests.js')).replace(/^import .*;\n/, ''));
const { providerScoreText, sortCustomerOffers } = await import(scoreUtils);
const modules = {
  react: url('export const useState=v=>globalThis.performanceUI.useState(v);export const useEffect=(fn,deps)=>globalThis.performanceUI.useEffect(fn,deps);'),
  'react-redux': url('export const useSelector=select=>select({auth:{user:globalThis.performanceUI.user}});'),
  'react-router-dom': url("export const Link='a';"),
  '../../api/axiosInstance.js': axiosUrl,
  '../../store/authSlice.js': url('export const selectCurrentUser=state=>state.auth.user;'),
  '../../utils/routes.js': import.meta.resolve('../src/utils/routes.js'),
  '../../utils/customerRequests.js': scoreUtils,
  '../../utils/reviews.js': import.meta.resolve('../src/utils/reviews.js'),
  '../../utils/providerPerformance.js': import.meta.resolve('../src/utils/providerPerformance.js'),
};
async function compile(path, replacements = modules) {
  let code = await read(path);
  for (const [specifier, target] of Object.entries(replacements)) code = code.replace(`'${specifier}'`, JSON.stringify(target));
  const transformed = await transformWithOxc(code, path.split('/').at(-1), { jsx: { runtime: 'automatic' } });
  return url(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
}
const panelUrl = await compile('../src/components/performance/ProviderPerformancePanel.jsx');
const { default: Panel } = await import(panelUrl);
const pageModules = { ...modules, '../../components/performance/ProviderPerformancePanel.jsx': panelUrl };
const { default: Dashboard } = await import(await compile('../src/pages/provider/ProviderDashboardPage.jsx', pageModules));
const { default: Details } = await import(await compile('../src/pages/provider/ProviderPerformancePage.jsx', pageModules));
const fixture = (jobs = 5, ratings = 3, stars = 4) => calculateProviderScore(
  { average: ratings ? stars : null, count: ratings },
  jobs ? [{ serviceOutcome: 'PARTIALLY_RESOLVED', _count: { _all: jobs } }] : [], jobs,
);
const nodes = (node, predicate) => Array.isArray(node) ? node.flatMap(child => nodes(child, predicate)) :
  !node || typeof node !== 'object' ? [] : [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
const text = node => Array.isArray(node) ? node.map(text).join(' ').replace(/\s+/g, ' ').replace(/\s+([:%])/g, '$1').trim() :
  typeof node === 'string' || typeof node === 'number' ? String(node) : node?.props ? text(node.props.children) : '';

function harness(Component = Panel, props = {}, initial = async () => fixture()) {
  let cursor = 0, effects = [], tree, answer = initial;
  const slots = [], calls = [];
  api.defaults.adapter = async config => {
    calls.push(config);
    return { data: await answer(config), status: 200, statusText: 'OK', headers: {}, config };
  };
  const ui = { user: { id: 'provider-a', role: 'PROVIDER', fullName: 'Fixture Provider' },
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial;
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }]; },
    useEffect(callback, deps) { const index = cursor++, old = slots[index];
      if (!old || deps.some((value, i) => value !== old.deps[i])) {
        old?.cleanup?.(); const effect = { deps }; slots[index] = effect;
        effects.push(() => { effect.cleanup = callback(); });
      }
    },
  };
  function materialize(node) {
    if (Array.isArray(node)) return node.map(materialize);
    if (typeof node?.type === 'function') return materialize(node.type(node.props));
    return node?.props ? { ...node, props: { ...node.props, children: materialize(node.props.children) } } : node;
  }
  function render() { globalThis.performanceUI = ui; cursor = 0; effects = []; tree = materialize(Component(props)); effects.forEach(run => run()); }
  render();
  return { calls, ui, render, get tree() { return tree; }, get text() { return text(tree); },
    respond(next) { answer = next; },
    async settle() { await new Promise(resolve => setTimeout(resolve, 0)); render(); },
    click(label) { const button = nodes(tree, node => node.type === 'button' && text(node) === label)[0];
      assert.ok(button, label); assert.equal(Boolean(button.props.disabled), false); button.props.onClick(); render(); },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}

test('dashboard summary fetches once with cookies and links to protected details without changing existing quick links', async () => {
  const h = harness(Dashboard);
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  assert.match(h.text, /Your Provider Dashboard.*Your Performance.*Provider Score: 68.75\/100/);
  assert.match(h.text, /4.*3 reviews.*Completed jobs 5/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, '/provider/score');
  assert.equal(h.calls[0].method, 'get');
  assert.equal(h.calls[0].withCredentials, true);
  assert.equal(h.calls[0].params, undefined);
  const links = nodes(h.tree, node => node.type === 'a').map(node => node.props.to);
  for (const path of [ROUTES.providerPerformance, ROUTES.providerRequests, ROUTES.providerBookings, ROUTES.providerBids,
    ROUTES.providerMessages, ROUTES.providerEarnings, ROUTES.providerReviews]) assert.ok(links.includes(path), path);
  assert.doesNotMatch(h.text, /How your score works/);
  h.unmount();
});

test('details display server score, outcome metrics, weights, unavailable completion rate and accessible eligibility progress', async () => {
  const h = harness(Details);
  await h.settle();
  for (const value of ['Provider Score: 68.75/100', '50% outcome credit', '62.5%', '37.5%', '0% · unavailable',
    'Normalized customer rating: 80%', 'Resolved earns 100% credit, partially resolved 50%, and unresolved 0%',
    'Completion rate: unavailable', 'Score eligibility met']) assert.ok(h.text.includes(value), value);
  const progress = nodes(h.tree, node => node.type === 'progress');
  assert.deepEqual(progress.map(node => [node.props['aria-label'], node.props.value, node.props.max]),
    [['Completed jobs with recorded outcomes', 5, 5], ['Valid customer ratings', 3, 3]]);
  assert.ok(nodes(h.tree, node => node.type === 'a' && node.props.to === ROUTES.providerDashboard).length);
  h.unmount();
});

test('new and empty providers show no artificial score and preserve partial metric availability', async () => {
  for (const [jobs, ratings] of [[0, 0], [4, 3], [5, 2], [0, 3]]) {
    const h = harness(Details, {}, async () => fixture(jobs, ratings));
    await h.settle();
    assert.match(h.text, /New Provider/);
    assert.doesNotMatch(h.text, /Provider Score: [\d.]+\/100/);
    assert.match(h.text, /Progress toward your score/);
    assert.ok(h.text.includes(`Completed jobs with recorded outcomes: ${jobs} / 5`));
    assert.ok(h.text.includes(`Valid customer ratings: ${ratings} / 3`));
    if (jobs === 0) assert.match(h.text, /No confirmed outcomes yet/);
    if (ratings === 0) assert.match(h.text, /No Reviews Yet.*No completed jobs or customer ratings yet/);
    h.unmount();
  }
});

test('refresh hides stale scores and uses the newly returned server result without calculating a replacement', async () => {
  const h = harness(Details);
  await h.settle();
  const next = fixture(8, 4);
  next.score = 91.23; // Display the server value, even when metric values are unchanged.
  h.respond(async () => next);
  h.click('Refresh performance');
  assert.match(h.text, /Loading provider performance/);
  assert.doesNotMatch(h.text, /68.75\/100/);
  assert.equal(nodes(h.tree, node => node.type === 'button')[0].props.disabled, true);
  await h.settle();
  assert.match(h.text, /Provider Score: 91.23\/100/);
  assert.equal(h.calls.length, 2);
  const progress = nodes(h.tree, node => node.type === 'progress');
  assert.deepEqual(progress.map(node => node.props.value), [5, 3]);
  assert.match(h.text, /Completed jobs with recorded outcomes: 8 \/ 5/);
  h.unmount();
});

test('network and authorization errors are safe and retryable, never shown as New Provider', async () => {
  for (const status of [undefined, 401, 403, 404, 500]) {
    const h = harness(Panel, {}, async () => { throw Object.assign(new Error('PRIVATE'), { response: { status } }); });
    await h.settle();
    assert.equal(nodes(h.tree, node => node.props?.role === 'alert').length, 1);
    assert.doesNotMatch(h.text, /PRIVATE|New Provider|\/100/);
    if (status === 401) assert.match(h.text, /session has expired/);
    h.respond(async () => fixture(0, 0)); h.click('Retry performance'); await h.settle();
    assert.match(h.text, /New Provider/);
    h.unmount();
  }
});

test('account changes hide previous metrics immediately and abort late responses; wrong roles never fetch', async () => {
  let finish;
  const h = harness(Panel, {}, () => new Promise(resolve => { finish = resolve; }));
  await h.settle();
  const oldFinish = finish;
  h.ui.user = { id: 'provider-b', role: 'PROVIDER' }; h.render();
  assert.equal(h.calls[0].signal.aborted, true);
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  finish(fixture(0, 0)); oldFinish(fixture()); await h.settle();
  assert.match(h.text, /New Provider/);
  assert.doesNotMatch(h.text, /68.75/);
  h.ui.user = { id: 'customer', role: 'CUSTOMER' }; h.render();
  assert.doesNotMatch(h.text, /New Provider/);
  assert.match(h.text, /Sign in with your provider account/);
  await h.settle(); assert.equal(h.calls.length, 2);
  h.unmount();
});

test('invalid or missing server metrics fail safely rather than fabricating values', async () => {
  const invalid = [null, {}, { ...fixture(), score: null }, { ...fixture(), metrics: undefined },
    { ...fixture(), rating: { average: null, count: 3 } }, { ...fixture(), weights: { ratings: 0.5, outcomes: 0.3, completionRate: 0.2 } }];
  for (const data of invalid) {
    assert.equal(validProviderPerformance(data), false);
    const h = harness(Panel, {}, async () => data); await h.settle();
    assert.match(h.text, /Unable to load provider performance/);
    assert.doesNotMatch(h.text, /New Provider|\/100/); h.unmount();
  }
});

test('provider score, customer projection and bid sorting agree using backend-calculated fixtures', async () => {
  const good = fixture(5, 3, 5), lower = fixture(5, 3, 3), fresh = fixture(4, 3, 5);
  const offers = [fresh, lower, good].map((performance, index) => ({ id: String(index), price: '1000',
    createdAt: '2026-12-01T00:00:00Z', provider: { rating: performance.rating, performance: customerScoreView(performance) } }));
  assert.deepEqual(sortCustomerOffers(offers, 'score').map(row => row.id), ['2', '1', '0']);
  const h = harness(Details, {}, async () => good); await h.settle();
  assert.ok(h.text.includes(providerScoreText(customerScoreView(good))));
  assert.equal(good.score, offers[2].provider.performance.score);
  h.unmount();
});

test('performance route is mounted within the provider-only portal', async () => {
  const app = await read('../src/App.jsx');
  const providerSection = app.slice(app.indexOf('element: <ProviderOnlyRoute />'));
  assert.match(providerSection, /path: ROUTES.providerPerformance, element: <ProviderPerformancePage \/>/);
});
