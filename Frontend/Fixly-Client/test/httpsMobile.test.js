import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import config from '../vite.config.js';

const moduleUrl = source => `data:text/javascript,${encodeURIComponent(source)}`;

test('mobile HTTPS is opt-in, proxies both transports and selects a relative API base', async t => {
  const certDir = await mkdtemp(join(tmpdir(), 'fixly-https-test-'));
  const previous = process.env.FIXLY_CERT_DIR;
  process.env.FIXLY_CERT_DIR = certDir;
  t.after(async () => {
    if (previous === undefined) delete process.env.FIXLY_CERT_DIR;
    else process.env.FIXLY_CERT_DIR = previous;
    await rm(certDir, { recursive: true, force: true });
  });

  for (const options of [
    { command: 'serve', mode: 'development' },
    { command: 'build', mode: 'https-mobile' },
    { command: 'serve', mode: 'https-mobile', isPreview: true },
  ]) {
    assert.equal(config(options).server, undefined);
    assert.equal(config(options).define, undefined);
  }
  const env = { command: 'serve', mode: 'https-mobile' };
  assert.throws(() => config(env), /requires fixly.pem and fixly-key.pem/);
  await writeFile(join(certDir, 'fixly.pem'), 'test certificate bytes');
  await writeFile(join(certDir, 'fixly-key.pem'), 'test key bytes');
  const { server, define } = config(env);
  assert.equal(server.port, 5173);
  assert.equal(server.strictPort, true);
  assert.equal(server.https.cert.toString(), 'test certificate bytes');
  assert.equal(server.https.key.toString(), 'test key bytes');
  assert.deepEqual(server.proxy, {
    '/api': { target: 'http://127.0.0.1:5000' },
    '/socket.io': { target: 'http://127.0.0.1:5000', ws: true },
  });

  const axiosSource = await readFile(new URL('../src/api/axiosInstance.js', import.meta.url), 'utf8');
  const apiUrl = moduleUrl(axiosSource.replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
    .replace('import.meta.env.VITE_API_URL', define['import.meta.env.VITE_API_URL']));
  const { default: api } = await import(apiUrl);
  assert.equal(api.getUri({ url: '/auth/login' }), '/api/auth/login');
  assert.equal(api.defaults.withCredentials, true);

  const mobileOrigin = 'https://192.168.100.251:5173';
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: mobileOrigin } });
  t.after(() => {
    if (previousLocation) Object.defineProperty(globalThis, 'location', previousLocation);
    else delete globalThis.location;
  });
  const socketSource = await readFile(new URL('../src/services/socket.js', import.meta.url), 'utf8');
  const ioStub = moduleUrl('export const io = (origin, options) => ({ origin, options });');
  const { default: socket } = await import(moduleUrl(socketSource
    .replace("'socket.io-client'", JSON.stringify(ioStub))
    .replace("'../api/axiosInstance.js'", JSON.stringify(apiUrl))));
  assert.equal(socket.origin, mobileOrigin);
  assert.equal(socket.options.withCredentials, true);
});
