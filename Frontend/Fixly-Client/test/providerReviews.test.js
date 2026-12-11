import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { transformWithOxc } from 'vite';

const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const axios = url((await read('../src/api/axiosInstance.js'))
  .replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
  .replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(axios);
const reviewApi = url((await read('../src/api/reviewApi.js')).replace("'./axiosInstance.js'", JSON.stringify(axios)));
const hooks = url(['useState', 'useEffect', 'useRef'].map(name =>
  `export const ${name} = (...args) => globalThis.reviewUI.${name}(...args);`).join('\n'));
const common = {
  react: hooks,
  '../../api/reviewApi.js': reviewApi,
  '../../utils/reviews.js': import.meta.resolve('../src/utils/reviews.js'),
};

async function compile(path, modules = common) {
  let source = await read(path);
  for (const [specifier, target] of Object.entries(modules)) {
    source = source.replace(`'${specifier}'`, JSON.stringify(target));
  }
  const { code } = await transformWithOxc(source, path.split('/').at(-1), { jsx: { runtime: 'automatic' } });
  return url(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
}

const card = await compile('../src/components/reviews/ReviewCard.jsx');
const replacements = { ...common, './ReviewCard.jsx': card };
const { default: ReviewForm } = await import(await compile('../src/components/reviews/BookingReviewActions.jsx', { ...replacements,
  '../photos/CameraPhotoCapture.jsx': url('export default () => null;'),
}));
const list = await compile('../src/components/reviews/ProviderReviewList.jsx', replacements);
const scoreUtils = url((await read('../src/utils/customerRequests.js')).replace(/^import .*;\n/, ''));
const scoreProfile = await compile('../src/components/reviews/ProviderScoreProfile.jsx', {
  ...common, '../../api/axiosInstance.js': axios, '../../utils/customerRequests.js': scoreUtils,
});
const { default: ProviderScoreProfile } = await import(scoreProfile);
const { default: ProviderReviews } = await import(await compile('../src/pages/provider/ProviderReviewsPage.jsx', {
  '../../components/reviews/ProviderReviewList.jsx': list,
  'react-redux': url("export const useSelector = fn => fn({ id: 'current-provider' });"),
  '../../store/authSlice.js': url('export const selectCurrentUser = user => user;'),
}));
const { default: ProviderIdentity } = await import(await compile('../src/pages/bookings/ProviderIdentity.jsx', {
  ...common, '../../components/reviews/ProviderReviewList.jsx': list,
  '../../components/reviews/ProviderScoreProfile.jsx': scoreProfile,
}));

function nodes(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(child => nodes(child, predicate));
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return nodes(node.type(node.props), predicate);
  return [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join(' ').replace(/\s+/g, ' ').trim();
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (typeof node?.type === 'function') return text(node.type(node.props));
  return node?.props ? text(node.props.children) : '';
}

function harness(Component, initialProps, respond) {
  let cursor = 0;
  let effects = [];
  let tree;
  let props = initialProps;
  const slots = [];
  const calls = [];
  api.defaults.adapter = async config => {
    calls.push(config);
    return { data: await respond(config), status: 200, statusText: 'OK', headers: {}, config };
  };
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useEffect(callback, deps) {
      const index = cursor++;
      const previous = slots[index];
      if (previous && deps.every((value, i) => value === previous.deps[i])) return;
      previous?.cleanup?.();
      const effect = { deps };
      slots[index] = effect;
      effects.push(() => { effect.cleanup = callback(); });
    },
  };
  // Render the tested page and its nested components once per state change.
  function materialize(node) {
    if (Array.isArray(node)) return node.map(materialize);
    if (typeof node?.type === 'function') return materialize(node.type(node.props));
    if (node?.props) return { ...node, props: { ...node.props, children: materialize(node.props.children) } };
    return node;
  }
  function render(nextProps = props) {
    props = nextProps;
    globalThis.reviewUI = hooks;
    cursor = 0;
    effects = [];
    tree = materialize(Component(props));
    effects.forEach(effect => effect());
  }
  render();
  const find = (type, predicate = () => true) => nodes(tree, node => node.type === type && predicate(node))[0];
  return {
    calls, find, render, get text() { return text(tree); },
    async settle() { await new Promise(resolve => setTimeout(resolve, 0)); render(); },
    click(label) {
      const button = find('button', node => text(node) === label);
      assert.ok(button, label);
      button.props.onClick();
      render();
    },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}

const bookingId = '40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
const providerId = '95ce0710-8910-4abd-8159-2b82b0442276';
const eligible = { eligible: true, review: null };
const saved = {
  id: 'review-a', stars: 5, writtenReview: null, tags: [], photos: [],
  createdAt: '2026-11-29T00:00:00Z', verifiedBooking: true,
};
const failure = (status, message) => Object.assign(new Error(message), { response: { status, data: { message } } });

test('provider performance loads authorized score, ratings and completed jobs with retry and safe malformed-data errors', async () => {
  let broken = true;
  const h = harness(ProviderScoreProfile, { providerId }, config => {
    assert.equal(config.url, `/providers/${providerId}/score`);
    assert.equal(config.method, 'get');
    assert.equal(config.withCredentials, true);
    if (broken) throw failure(503, 'Private database details');
    return { status: 'SCORED', score: 88.25, completedJobCount: 20, rating: { average: 4.5, count: 10 } };
  });
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  assert.match(h.text, /Provider performance unavailable/);
  assert.doesNotMatch(h.text, /Private database/);
  broken = false;
  h.click('Retry provider performance');
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  assert.match(h.text, /Provider Score: 88.25\/100.*4.5.*10 reviews.*20 jobs completed/);
  h.unmount();
  const malformed = harness(ProviderScoreProfile, { providerId }, () => ({
    status: 'SCORED', score: 200, completedJobCount: 0, rating: { average: null, count: 3 },
  }));
  await malformed.settle();
  assert.match(malformed.text, /Provider performance unavailable/);
  assert.doesNotMatch(malformed.text, /New Provider/);
  malformed.unmount();
});

test('provider changes hide stale performance and ignore delayed old responses', async () => {
  let finish;
  const next = 'next-provider';
  const h = harness(ProviderScoreProfile, { providerId }, config => config.url.includes(next)
    ? { status: 'NEW_PROVIDER', score: null, completedJobCount: 0, rating: { average: null, count: 0 } }
    : new Promise(resolve => { finish = resolve; }));
  await h.settle();
  h.render({ providerId: next });
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  finish({ status: 'SCORED', score: 99, completedJobCount: 20, rating: { average: 5, count: 10 } });
  await h.settle();
  assert.match(h.text, /New Provider.*No Reviews Yet.*0 jobs completed/);
  assert.doesNotMatch(h.text, /99\/100/);
  h.unmount();
});

test('customer skips without a write, returns later, then submits only stars and opens the read-only saved review', async () => {
  let persisted = eligible;
  let changes = 0;
  const respond = config => {
    if (config.method === 'get') return persisted;
    assert.deepEqual(JSON.parse(config.data), { stars: 5, writtenReview: '', tags: [] });
    assert.match(config.headers.get('Idempotency-Key'), /^[a-f0-9-]{36}$/);
    persisted = { eligible: false, review: saved };
    return { review: saved };
  };
  const first = harness(ReviewForm, { bookingId }, respond);
  await first.settle();
  first.click('Skip for Now');
  assert.doesNotMatch(first.text, /Rate & Review/);
  assert.deepEqual(first.calls.map(call => call.method), ['get']);
  first.unmount();

  const returned = harness(ReviewForm, { bookingId, onSaved: () => { changes += 1; } }, respond);
  await returned.settle();
  returned.click('Rate & Review');
  assert.match(returned.text, /Other customers can see/);
  assert.ok(returned.find('button', node => text(node) === 'Submit Review').props.disabled);
  const stars = nodes(returned.find('form'), node => node.type === 'input' && node.props.type === 'radio');
  stars[4].props.onChange();
  returned.render();
  await returned.find('form').props.onSubmit({ preventDefault() {} });
  returned.render();
  assert.equal(changes, 1);
  assert.match(returned.text, /★★★★★.*Verified booking/);
  assert.equal(returned.find('form'), undefined);
  returned.click('Hide Review');
  returned.click('View Review');
  await returned.settle();
  assert.match(returned.text, /Verified booking/);
  returned.unmount();
});

test('customer submits optional text, tags and photos together and retries the same upload key', async () => {
  let attempt = 0;
  const detailed = { ...saved, writtenReview: 'Really helpful', tags: ['QUALITY_WORK'],
    photos: [{ url: 'https://example.invalid/signed-review' }] };
  const h = harness(ReviewForm, { bookingId }, config => {
    if (config.method === 'get') return eligible;
    assert.ok(config.data instanceof FormData);
    assert.equal(config.data.get('writtenReview'), 'Really helpful');
    assert.equal(config.data.get('tags'), '["QUALITY_WORK"]');
    assert.equal(config.data.get('photos').name, 'repair.jpg');
    if (++attempt === 1) throw failure(503, 'The photos could not be saved.');
    return { review: detailed };
  });
  await h.settle();
  h.click('Rate & Review');
  const chosen = nodes(h.find('form'), node => node.type === 'input' && node.props.type === 'radio')[4];
  chosen.props.onChange();
  h.render();
  h.find('textarea').props.onChange({ target: { value: 'Really helpful' } });
  h.render();
  h.find('input', node => node.props.type === 'checkbox').props.onChange();
  h.render();
  const select = file => h.find('input', node => node.props.type === 'file').props.onChange({ target: { files: [file] } });
  select(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'oversized.jpg'));
  h.render();
  assert.match(h.text, /Select up to 5 photos/);
  select(new File(['fixture'], 'repair.jpg', { type: 'image/jpeg' }));
  h.render();
  await h.find('form').props.onSubmit({ preventDefault() {} });
  h.render();
  assert.match(h.text, /The photos could not be saved/);
  await h.find('form').props.onSubmit({ preventDefault() {} });
  h.render();
  const [, first, retry] = h.calls;
  assert.equal(first.headers.get('Idempotency-Key'), retry.headers.get('Idempotency-Key'));
  assert.match(h.text, /Really helpful.*Quality work/);
  assert.equal(h.find('img').props.src, detailed.photos[0].url);
  h.unmount();
});

test('provider sees real paginated read-only reviews and the matching average', async () => {
  const h = harness(ProviderReviews, {}, config => {
    assert.equal(config.url, '/provider/reviews');
    assert.equal(config.method, 'get');
    const { page } = config.params;
    return { rating: { average: 4, count: 2 }, pagination: { totalPages: 2 },
      reviews: page === 1 ? [saved] : [{ ...saved, id: 'other', stars: 3, writtenReview: 'Second page' }] };
  });
  await h.settle();
  assert.match(h.text, /★ 4 · 2 reviews/);
  assert.match(h.text, /Verified booking/);
  assert.equal(h.find('form'), undefined);
  h.click('Next');
  await h.settle();
  assert.match(h.text, /Second page.*Page 2 of 2/);
  h.unmount();
});

test('customer-facing provider summary updates from the refreshed rating and can open published reviews', async () => {
  const provider = { id: providerId, fullName: 'Fixture provider', rating: { average: null, count: 0 } };
  const h = harness(ProviderIdentity, { provider }, config => {
    if (config.url.endsWith('/score')) return { status: 'NEW_PROVIDER', score: null,
      rating: { average: 5, count: 1 }, completedJobCount: 2 };
    assert.equal(config.url, `/providers/${providerId}/reviews`);
    return { rating: { average: 5, count: 1 }, pagination: { totalPages: 1 }, reviews: [saved] };
  });
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  assert.match(h.text, /New Provider.*2 jobs completed/);
  h.render({ provider: { ...provider, rating: { average: 5, count: 1 } } });
  assert.match(h.text, /★ 5 · 1 review/);
  h.click('View Customer Reviews');
  await h.settle();
  assert.match(h.text, /★★★★★.*Verified booking/);
  h.unmount();
});
