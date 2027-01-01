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
  ...common,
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

test('customer skips without a write, returns later, then submits without photos and opens the read-only saved review', async () => {
  let persisted = eligible;
  let changes = 0;
  const respond = config => {
    if (config.method === 'get') return persisted;
    assert.deepEqual(JSON.parse(config.data), { stars: 5, writtenReview: 'Great work', tags: ['ON_TIME'] });
    assert.match(config.headers.get('Idempotency-Key'), /^[a-f0-9-]{36}$/);
    const review = { ...saved, ...JSON.parse(config.data) };
    persisted = { eligible: false, review };
    return { review };
  };
  const first = harness(ReviewForm, { bookingId }, respond);
  await first.settle();
  first.click('Skip for now');
  assert.doesNotMatch(first.text, /Write a review/);
  assert.deepEqual(first.calls.map(call => call.method), ['get']);
  first.unmount();

  const returned = harness(ReviewForm, { bookingId, onSaved: () => { changes += 1; } }, respond);
  await returned.settle();
  returned.click('Write a review');
  assert.match(returned.text, /Published reviews and photos are public/);
  assert.ok(returned.find('button', node => text(node) === 'Submit review').props.disabled);
  const stars = nodes(returned.find('form'), node => node.type === 'input' && node.props.type === 'radio');
  stars[4].props.onChange();
  returned.find('textarea').props.onChange({ target: { value: 'Great work' } });
  returned.find('input', node => node.props.value === 'ON_TIME').props.onChange();
  returned.render();
  await returned.find('form').props.onSubmit({ preventDefault() {} });
  returned.render();
  assert.equal(changes, 1);
  assert.match(returned.text, /Review submitted · 5 out of 5/);
  returned.click('View Review');
  await returned.settle();
  assert.match(returned.text, /★★★★★.*Verified booking/);
  assert.equal(returned.find('form'), undefined);
  returned.click('Hide Review');
  returned.click('View Review');
  await returned.settle();
  assert.match(returned.text, /Verified booking/);
  returned.unmount();
});

test('all star values and feedback tags keep their original values without a default rating', async () => {
  const values = ['QUALITY_WORK', 'ON_TIME', 'CLEAR_COMMUNICATION', 'PROFESSIONAL',
    'POOR_QUALITY', 'LATE_ARRIVAL', 'POOR_COMMUNICATION', 'UNPROFESSIONAL'];
  for (let rating = 1; rating <= 5; rating++) {
    const h = harness(ReviewForm, { bookingId }, config => {
      if (config.method === 'get') return eligible;
      assert.deepEqual(JSON.parse(config.data), { stars: rating, writtenReview: '1234567890', tags: values });
      return { review: { ...saved, stars: rating, tags: values } };
    });
    await h.settle();
    h.click('Write a review');
    const radios = nodes(h.find('form'), node => node.props?.type === 'radio');
    assert.equal(radios.length, 5);
    assert.ok(radios.every(node => !node.props.checked));
    assert.match(h.text, /Select a rating/);
    radios[rating - 1].props.onChange();
    h.render();
    const meaning = ['Very poor', 'Poor', 'Average', 'Good', 'Excellent'][rating - 1];
    assert.ok(h.text.includes(`${rating} ${rating === 1 ? 'star' : 'stars'} — ${meaning}`));
    h.find('textarea').props.onChange({ target: { value: '1234567890' } });
    h.render();
    for (const value of values) {
      h.find('input', node => node.props.value === value).props.onChange();
      h.render();
    }
    const submit = h.find('form').props.onSubmit;
    await Promise.all([submit({ preventDefault() {} }), submit({ preventDefault() {} })]);
    h.render();
    assert.equal(h.calls.filter(call => call.method === 'post').length, 1);
    assert.match(h.text, new RegExp('Review submitted · ' + rating + ' out of 5'));
    h.unmount();
  }
});

test('rating, ten trimmed characters and at least one tag are required together', async () => {
  const h = harness(ReviewForm, { bookingId }, () => eligible);
  await h.settle();
  h.click('Write a review');
  const disabled = () => h.find('button', node => text(node) === 'Submit review').props.disabled;
  const feedback = value => {
    h.find('textarea').props.onChange({ target: { value } });
    h.render();
  };
  const toggle = () => {
    h.find('input', node => node.props.value === 'LATE_ARRIVAL').props.onChange();
    h.render();
  };
  toggle();
  feedback('  1234567890  ');
  assert.ok(disabled());
  h.find('input', node => node.props.type === 'radio').props.onChange();
  h.render();
  assert.equal(disabled(), false);
  for (const value of ['', '  \n\t ', '  123456789  ']) {
    feedback(value);
    assert.ok(disabled());
    await h.find('form').props.onSubmit({ preventDefault() {} });
    h.render();
    assert.match(h.text, /Enter at least 10 characters/);
  }
  feedback('x'.repeat(1000));
  assert.equal(disabled(), false);
  toggle();
  assert.ok(disabled());
  assert.match(h.text, /Select at least one feedback tag/);
  await h.find('form').props.onSubmit({ preventDefault() {} });
  assert.equal(h.calls.length, 1);
  h.click('Skip for now');
  assert.equal(h.find('form'), undefined);
  h.unmount();
});

test('photo removal releases the preview and overlong feedback cannot be sent', async () => {
  const h = harness(ReviewForm, { bookingId }, () => eligible);
  await h.settle();
  h.click('Write a review');
  h.find('input', node => node.props.type === 'radio').props.onChange();
  h.render();
  h.find('input', node => node.props.type === 'file').props.onChange({
    target: { files: [new File(['fixture'], 'photo.webp', { type: 'image/webp' })] },
  });
  h.render();
  const preview = h.find('img').props.src;
  assert.equal(await (await fetch(preview)).text(), 'fixture');
  h.click('Remove');
  await assert.rejects(fetch(preview));
  h.find('textarea').props.onChange({ target: { value: 'x'.repeat(1001) } });
  h.render();
  await h.find('form').props.onSubmit({ preventDefault() {} });
  h.render();
  assert.match(h.text, /1,000 characters/);
  assert.equal(h.calls.length, 1);
  h.unmount();
});

test('customer submits text, tags and optional photos together and retries the same upload key', async () => {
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
  h.click('Write a review');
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
  assert.match(h.text, /Each photo must be 5 MB/);
  select(new File(['fixture'], 'repair.jpg', { type: 'image/jpeg' }));
  h.render();
  await h.find('form').props.onSubmit({ preventDefault() {} });
  h.render();
  assert.match(h.text, /The photos could not be saved/);
  await h.find('form').props.onSubmit({ preventDefault() {} });
  h.render();
  const [, first, retry] = h.calls;
  assert.equal(first.headers.get('Idempotency-Key'), retry.headers.get('Idempotency-Key'));
  assert.match(h.text, /Review submitted · 5 out of 5/);
  h.click('View Review');
  assert.match(h.text, /Really helpful.*Quality work/);
  assert.equal(h.find('img').props.src, detailed.photos[0].url);
  h.unmount();
});

test('provider sees real paginated read-only reviews and the matching average', async () => {
  const h = harness(ProviderReviews, {}, config => {
    assert.equal(config.url, '/provider/reviews');
    assert.equal(config.method, 'get');
    const { page } = config.params;
    return { rating: { average: 4, count: 2 }, distribution: [0, 0, 1, 0, 1], pagination: { page, limit: 1, total: 2, totalPages: 2 },
      reviews: page === 1 ? [saved] : [{ ...saved, id: 'other', stars: 3, writtenReview: 'Second page' }] };
  });
  await h.settle();
  assert.match(h.text, /Customer rating 4 \/ 5 2 reviews/);
  assert.match(h.text, /Verified customer/);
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
  assert.doesNotMatch(h.text, /New Provider|jobs completed|Loading provider performance/);
  h.click('View provider details');
  assert.match(h.text, /Loading provider performance/);
  await h.settle();
  assert.match(h.text, /New Provider.*2 jobs completed/);
  h.render({ provider: { ...provider, rating: { average: 5, count: 1 } } });
  assert.match(h.text, /★ 5 · 1 review/);
  assert.match(h.text, /Customer reviews/);
  await h.settle();
  assert.match(h.text, /★★★★★.*Verified booking/);
  h.unmount();
});

test('offer details show the customer empty state only after a successful reviews read', async () => {
  const { default: ProviderReviewList } = await import(list);
  const h = harness(ProviderReviewList, { providerId, offerDetails: true }, config => {
    assert.equal(config.url, `/providers/${providerId}/reviews`);
    return { rating: { average: null, count: 0 }, pagination: { totalPages: 0 }, reviews: [] };
  });
  assert.match(h.text, /Loading reviews/);
  await h.settle();
  assert.match(h.text, /No reviews yet/);
  assert.equal(h.find('svg').props['aria-hidden'], 'true');
  h.unmount();
});

test('provider empty state and retry never present a zero rating or private error', async () => {
  let failing = true;
  const h = harness(ProviderReviews, {}, () => {
    if (failing) throw failure(500, 'Private database details');
    return { rating: { count: 0, average: null }, distribution: [0, 0, 0, 0, 0], reviews: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } };
  });
  assert.match(h.text, /Loading reviews/);
  await h.settle();
  assert.match(h.text, /Unable to load reviews/);
  assert.doesNotMatch(h.text, /Private database/);
  failing = false;
  h.click('Retry');
  await h.settle();
  assert.match(h.text, /No reviews yet/);
  assert.doesNotMatch(h.text, /Customer rating|0 reviews|Next/);
  assert.equal(h.find('select'), undefined);
  h.unmount();
});

test('provider rating filter keeps the full fractional summary and supports older reviews', async () => {
  const h = harness(ProviderReviews, {}, ({ params }) => {
    const records = [5, 5, 4, 1].map((stars, index) => ({
      ...saved, id: 'private-' + index, serviceName: 'Plumbing', stars,
      ...(index === 0 && { writtenReview: 'Great job!', tags: ['QUALITY_WORK'], photos: [{ url: 'https://example.invalid/photo' }] }),
    }));
    const reviews = records.filter(item => !params.stars || item.stars === Number(params.stars));
    return { rating: { average: 3.75, count: 4 }, distribution: [1, 0, 0, 1, 2], reviews,
      pagination: { page: 1, limit: 10, total: reviews.length, totalPages: 1 } };
  });
  await h.settle();
  assert.match(h.text, /3.75 .*4 reviews.*5 stars 2.*4 stars 1.*1 star 1/);
  assert.match(h.text, /Plumbing.*Excellent.*Great job!.*Quality work/);
  assert.ok(h.find('span', node => node.props['aria-label'] === '3.75 out of 5 stars'));
  assert.ok(h.find('path', node => node.props.style?.clipPath === 'inset(0 25% 0 0)'));
  assert.equal(h.find('img').props.referrerPolicy, 'no-referrer');
  h.find('select').props.onChange({ target: { value: '1' } });
  h.render();
  await h.settle();
  assert.deepEqual(h.calls.at(-1).params, { page: 1, stars: 1 });
  assert.match(h.text, /3.75 .*4 reviews.*Very poor/);
  assert.doesNotMatch(h.text, /private-|Quality work|Great job!|Next|No feedback/);
  assert.equal(h.find('img'), undefined);
  h.unmount();
});
