import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { APPROVED_SERVICE_NAMES } from '../src/utils/serviceCategories.js';

const read = path => readFile(new URL(path, import.meta.url));
const source = await read('../src/components/common/ServicePhoto.jsx');
const { code } = await transformWithOxc(source.toString(), 'ServicePhoto.jsx', { jsx: { runtime: 'automatic' } });
const compiled = code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`);
const { default: ServicePhoto } = await import('data:text/javascript,' + encodeURIComponent(compiled));

test('each approved category has a distinct local WebP and descriptive alternative', async () => {
  const files = new Set();
  for (const name of APPROVED_SERVICE_NAMES) {
    const { props } = ServicePhoto({ name });
    assert.match(props.src, /^\/services\/[a-z-]+\.webp$/);
    assert.ok(props.alt.length > 20);
    assert.equal(props.loading, 'lazy');
    const bytes = await read('../public' + props.src);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    files.add(props.src);
  }
  assert.equal(files.size, APPROVED_SERVICE_NAMES.length);
});

test('unmapped categories and failed downloads leave the adjacent service label in charge', () => {
  assert.equal(ServicePhoto({ name: 'Other' }), null);
  const currentTarget = { style: {} };
  ServicePhoto({ name: 'Plumbing' }).props.onError({ currentTarget });
  assert.equal(currentTarget.style.display, 'none');
});
