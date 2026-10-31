import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { configureStore } from '@reduxjs/toolkit';

// Exercise the real slice/thunks with an isolated storage and HTTP boundary.
const cachedUser = { id: 'customer-1', role: 'CUSTOMER', fullName: 'Customer' };
const storage = new Map([['fixly_user', JSON.stringify(cachedUser)]]);
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
let getCurrentUser;
let logoutUser;
globalThis.authBoundaryApi = {
  getCurrentUser: () => getCurrentUser(),
  logoutUser: () => logoutUser(),
};
const sliceSource = (await readFile(new URL('../src/store/authSlice.js', import.meta.url), 'utf8'))
  .replace("'@reduxjs/toolkit'", JSON.stringify(import.meta.resolve('@reduxjs/toolkit')))
  .replace("import { getCurrentUser, logoutUser } from '../api/authApi.js';", 'const { getCurrentUser, logoutUser } = globalThis.authBoundaryApi;');
const auth = await import(`data:text/javascript,${encodeURIComponent(sliceSource)}`);
const makeStore = () => configureStore({ reducer: { auth: auth.default } });
const failure = status => Promise.reject({ response: status ? { status } : undefined });

test('cached identity alone never authenticates', () => {
  const state = makeStore().getState().auth;
  assert.deepEqual(state.user, cachedUser);
  assert.equal(state.isAuthenticated, false);
  assert.equal(state.authInitialized, false);
});

test('confirmed session restores authentication', async () => {
  const store = makeStore();
  getCurrentUser = async () => ({ user: cachedUser });
  await store.dispatch(auth.restoreSession());
  assert.equal(store.getState().auth.isAuthenticated, true);
  assert.equal(store.getState().auth.authInitialized, true);
});

test('network and server failures preserve identity, block access and allow retry', async () => {
  for (const status of [undefined, 500, 503]) {
    const store = makeStore();
    getCurrentUser = () => failure(status);
    await store.dispatch(auth.restoreSession());
    assert.deepEqual(store.getState().auth.user, cachedUser);
    assert.equal(store.getState().auth.isAuthenticated, false);
    assert.ok(store.getState().auth.sessionError);
    getCurrentUser = async () => ({ user: cachedUser });
    await store.dispatch(auth.restoreSession());
    assert.equal(store.getState().auth.sessionError, '');
    assert.equal(store.getState().auth.isAuthenticated, true);
  }
});

test('401 and deleted-account 404 clear authentication and storage', async () => {
  for (const status of [401, 404]) {
    const store = makeStore();
    store.dispatch(auth.setUser(cachedUser));
    getCurrentUser = () => failure(status);
    await store.dispatch(auth.restoreSession());
    assert.equal(store.getState().auth.user, null);
    assert.equal(store.getState().auth.sessionError, '');
    assert.equal(storage.has('fixly_user'), false);
  }
});

test('failed logout preserves session and exposes retryable error; success clears it', async () => {
  const store = makeStore();
  store.dispatch(auth.setUser(cachedUser));
  logoutUser = () => failure();
  await store.dispatch(auth.logoutSession());
  assert.equal(store.getState().auth.isAuthenticated, true);
  assert.ok(store.getState().auth.logoutError);
  assert.ok(storage.has('fixly_user'));
  logoutUser = async () => ({ message: 'Logged out' });
  await store.dispatch(auth.logoutSession());
  assert.equal(store.getState().auth.user, null);
  assert.equal(store.getState().auth.logoutError, '');
  assert.equal(storage.has('fixly_user'), false);
});

test('late restoration cannot undo login or confirmed logout', async () => {
  for (const action of [auth.setUser({ id: 'new-session', role: 'CUSTOMER' }), null]) {
    const store = makeStore();
    let finish;
    getCurrentUser = () => new Promise(resolve => { finish = resolve; });
    const pending = store.dispatch(auth.restoreSession());
    if (action) store.dispatch(action);
    else {
      logoutUser = async () => ({});
      await store.dispatch(auth.logoutSession());
    }
    finish({ user: cachedUser });
    await pending;
    assert.equal(store.getState().auth.user?.id ?? null, action ? 'new-session' : null);
  }
});

test('a newer restoration wins over an older request', async () => {
  const store = makeStore();
  let finish;
  getCurrentUser = () => new Promise(resolve => { finish = resolve; });
  const old = store.dispatch(auth.restoreSession());
  getCurrentUser = async () => ({ user: { id: 'latest', role: 'CUSTOMER' } });
  await store.dispatch(auth.restoreSession());
  finish({ user: cachedUser });
  await old;
  assert.equal(store.getState().auth.user.id, 'latest');
});

test('API base normalizes origins, /api suffixes and trailing slashes; credentials stay enabled', async () => {
  const source = await readFile(new URL('../src/api/axiosInstance.js', import.meta.url), 'utf8');
  for (const value of ['', 'http://localhost:5000', 'http://localhost:5000/', 'http://localhost:5000/api', 'http://localhost:5000/api/', 'http://localhost:5000/api/api///']) {
    const moduleSource = source.replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
      .replace('import.meta.env.VITE_API_URL', JSON.stringify(value));
    const { default: api } = await import(`data:text/javascript,${encodeURIComponent(moduleSource)}`);
    assert.equal(api.defaults.baseURL, 'http://localhost:5000/api');
    assert.equal(api.defaults.withCredentials, true);
  }
});

test('provider sessions restore with their server role', async () => {
  const store = makeStore();
  const provider = { id: 'provider-1', role: 'PROVIDER' };
  getCurrentUser = async () => ({ user: provider });
  await store.dispatch(auth.restoreSession());
  assert.equal(store.getState().auth.isAuthenticated, true);
  assert.deepEqual(store.getState().auth.user, provider);
});

test('late restoration never replaces a newly authenticated user of another role', async () => {
  for (const [oldRole, newRole] of [['CUSTOMER', 'PROVIDER'], ['PROVIDER', 'CUSTOMER']]) {
    const store = makeStore();
    let finish;
    getCurrentUser = () => new Promise(resolve => { finish = resolve; });
    const pending = store.dispatch(auth.restoreSession());
    store.dispatch(auth.setUser({ id: 'new-user', role: newRole }));
    finish({ user: { id: 'old-user', role: oldRole } });
    await pending;
    assert.deepEqual(store.getState().auth.user, { id: 'new-user', role: newRole });
  }
});
