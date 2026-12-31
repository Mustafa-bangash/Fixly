import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { configureStore } from '@reduxjs/toolkit';
import { buildProfilePatch, validateProfilePhoto } from '../src/utils/profileValidation.js';

const source = path => readFile(new URL(path, import.meta.url), 'utf8');
const moduleUrl = text => `data:text/javascript,${encodeURIComponent(text)}`;
const toolkitUrl = import.meta.resolve('@reduxjs/toolkit');
const apiUrl = moduleUrl((await source('../src/api/axiosInstance.js'))
  .replace("'axios'", JSON.stringify(import.meta.resolve('axios')))
  .replace('import.meta.env.VITE_API_URL', 'undefined'));
const { default: api } = await import(apiUrl);
const profileApiUrl = moduleUrl((await source('../src/api/profileApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const authUrl = moduleUrl((await source('../src/store/authSlice.js'))
  .replace("'@reduxjs/toolkit'", JSON.stringify(toolkitUrl))
  .replace("import { getCurrentUser, logoutUser } from '../api/authApi.js';", 'const getCurrentUser = async () => ({}); const logoutUser = async () => ({});'));
const auth = await import(authUrl);
const profileUrl = moduleUrl((await source('../src/store/profileSlice.js'))
  .replace("'@reduxjs/toolkit'", JSON.stringify(toolkitUrl))
  .replace("'../api/profileApi.js'", JSON.stringify(profileApiUrl))
  .replace("'./authSlice.js'", JSON.stringify(authUrl))
  .replace("'../utils/profileValidation.js'", JSON.stringify(import.meta.resolve('../src/utils/profileValidation.js'))));
const profileModule = await import(profileUrl);

const sample = {id:'customer-1',role:'CUSTOMER',fullName:'Actual Customer',phone:'+923001234567',email:'customer@example.com',isVerified:true,profilePhotoUrl:null,customerProfile:{savedAddressText:'Home',savedLatitude:24.8,savedLongitude:67}};
let calls, respond;
function setup() {
  calls = [];
  respond = async () => ({ message:'Success', profile:sample });
  api.defaults.adapter = async config => {
    calls.push(config);
    const data = await respond(config);
    return {data,status:200,statusText:'OK',headers:{},config};
  };
  const store = configureStore({reducer:{auth:auth.default,profile:profileModule.default}});
  store.dispatch(auth.setUser(sample));
  return store;
}
const fail = (status, message) => { throw {response:{status,data:{message}}}; };
const fields = changes => ({fullName:sample.fullName,phone:sample.phone,savedAddressText:'Home',clearCoordinates:false,...changes});

test('profile loading clears stale data, reports busy, loads real data and synchronizes Redux', async () => {
  const store = setup();
  let resolve;
  respond = () => new Promise(done => {resolve=done;});
  const pending = store.dispatch(profileModule.fetchProfile());
  // Axios invokes adapters on a microtask.
  await Promise.resolve();
  assert.equal(store.getState().profile.loading,true);
  assert.equal(store.getState().profile.profile,null);
  resolve({profile:{...sample,fullName:'Fetched Name'}});
  await pending;
  assert.equal(calls[0].method,'get');
  assert.equal(calls[0].url,'/profile/me');
  assert.equal(calls[0].withCredentials,true);
  assert.equal(store.getState().profile.loading,false);
  assert.equal(store.getState().profile.profile.fullName,'Fetched Name');
  assert.equal(store.getState().auth.user.fullName,'Fetched Name');
  assert.equal(store.getState().profile.success,'');
});

test('failed load displays error and can be retried successfully', async () => {
  const store=setup();respond=async()=>fail(503,'Service unavailable');
  await store.dispatch(profileModule.fetchProfile());
  assert.equal(store.getState().profile.error,'Service unavailable');
  assert.equal(store.getState().profile.busy,false);
  respond=async()=>({profile:sample});await store.dispatch(profileModule.fetchProfile());
  assert.equal(store.getState().profile.error,'');assert.equal(store.getState().profile.profile.id,sample.id);
});

test('saving sends only changed supported fields and synchronizes confirmed user fields', async () => {
  const store=setup();await store.dispatch(profileModule.fetchProfile());
  const patch=buildProfilePatch(sample,fields({fullName:' Updated Name ',phone:'03001234567',savedAddressText:' New address '}));
  respond=async()=>({profile:{...sample,fullName:patch.fullName,phone:patch.phone,customerProfile:{...sample.customerProfile,savedAddressText:patch.savedAddressText}}});
  await store.dispatch(profileModule.saveProfile(patch));
  assert.deepEqual(JSON.parse(calls.at(-1).data),{fullName:'Updated Name',phone:'03001234567',savedAddressText:'New address'});
  assert.equal(store.getState().auth.user.fullName,'Updated Name');assert.equal(store.getState().auth.user.phone,'03001234567');
  assert.equal(store.getState().profile.success,'Profile updated successfully.');
});

test('editing or clearing address text never sends or clears saved GPS', () => {
  assert.deepEqual(buildProfilePatch(sample,fields({savedAddressText:'Other'})),{savedAddressText:'Other'});
  assert.deepEqual(buildProfilePatch(sample,fields({savedAddressText:'',clearCoordinates:true})),{savedAddressText:null});
  assert.deepEqual(buildProfilePatch(sample,fields()),{});
  assert.throws(()=>buildProfilePatch(sample,fields({fullName:' a '})),/2 characters/);
  assert.throws(()=>buildProfilePatch(sample,fields({phone:'invalid'})),/10–15/);
  assert.throws(()=>buildProfilePatch(sample,fields({savedAddressText:'x'.repeat(1001)})),/1000/);
});

test('400 and 409 save failures preserve profile and do not show success', async () => {
  for(const status of [400,409]) {
    const store=setup();await store.dispatch(profileModule.fetchProfile());
    respond=async()=>fail(status,status===409?'This phone number is already registered':'Invalid input');
    await store.dispatch(profileModule.saveProfile({phone:'9999999999'}));
    assert.equal(store.getState().profile.profile.phone,sample.phone);
    assert.equal(store.getState().auth.user.phone,sample.phone);
    assert.equal(store.getState().profile.success,'');assert.ok(store.getState().profile.error);
  }
});

test('photo upload, replacement and removal use exact API contracts and update Redux', async () => {
  const store=setup();await store.dispatch(profileModule.fetchProfile());
  for(const [index,type] of ['image/jpeg','image/png','image/webp'].entries()) {
    const file=new File(['image bytes'],`photo-${index}`,{type});
    respond=async()=>({profile:{...sample,profilePhotoUrl:`https://example.com/${index}`}});
    await store.dispatch(profileModule.submitProfilePhoto(file));
    const config=calls.at(-1);
    assert.equal(config.method,'patch');assert.equal(config.url,'/profile/me/photo');
    assert.ok(config.data instanceof FormData);assert.deepEqual([...config.data.keys()],['photo']);
    assert.equal(config.data.get('photo').type,type);
    assert.notEqual(config.headers.get('Content-Type'),'application/json');
    assert.equal(store.getState().auth.user.profilePhotoUrl,`https://example.com/${index}`);
  }
  respond=async()=>({profile:sample});await store.dispatch(profileModule.removeProfilePhoto());
  assert.equal(calls.at(-1).method,'delete');assert.equal(calls.at(-1).url,'/profile/me/photo');
  assert.equal(store.getState().auth.user.profilePhotoUrl,null);
  assert.equal(store.getState().profile.success,'Profile photo removed successfully.');
});

test('invalid and oversized photos are rejected before any HTTP request', () => {
  const store=setup();
  for(const file of [new File(['x'],'test.gif',{type:'image/gif'}),new File([],'empty.png',{type:'image/png'}),new File([new Uint8Array(5*1024*1024+1)],'large.png',{type:'image/png'})]) {
    assert.throws(()=>store.dispatch(profileModule.submitProfilePhoto(file)));
  }
  validateProfilePhoto(new File([new Uint8Array(5*1024*1024)],'limit.png',{type:'image/png'}));
  assert.equal(calls.length,0);
});

test('photo upload/removal errors preserve current photo and expose no false success', async () => {
  for(const status of [400,409,413,502,503]) {
    const store=setup();respond=async()=>({profile:{...sample,profilePhotoUrl:'https://example.com/old'}});
    await store.dispatch(profileModule.fetchProfile());respond=async()=>fail(status,'Photo operation failed');
    await store.dispatch(profileModule.submitProfilePhoto(new File(['x'],'test.png',{type:'image/png'})));
    assert.equal(store.getState().profile.profile.profilePhotoUrl,'https://example.com/old');
    assert.equal(store.getState().profile.error,'Photo operation failed');assert.equal(store.getState().profile.success,'');
    await store.dispatch(profileModule.removeProfilePhoto());
    assert.equal(store.getState().auth.user.profilePhotoUrl,'https://example.com/old');
  }
});

test('network failure preserves authentication; expired session redirects through Phase 1 state', async () => {
  const store=setup();respond=async()=>{throw new Error('network');};
  await store.dispatch(profileModule.fetchProfile());assert.equal(store.getState().auth.isAuthenticated,true);
  assert.match(store.getState().profile.error,/try again/);
  respond=async()=>fail(401,'Authentication required');await store.dispatch(profileModule.fetchProfile());
  assert.equal(store.getState().auth.isAuthenticated,false);assert.equal(store.getState().profile.profile,null);
});

test('late profile responses cannot undo logout or replace a newer profile', async () => {
  const store=setup();let resolve;respond=()=>new Promise(done=>{resolve=done;});
  const old=store.dispatch(profileModule.fetchProfile());await Promise.resolve();
  store.dispatch(auth.clearUser());resolve({profile:sample});await old;
  assert.equal(store.getState().auth.isAuthenticated,false);assert.equal(store.getState().profile.profile,null);
  store.dispatch(auth.setUser(sample));
  respond=()=>new Promise(done=>{resolve=done;});const stale=store.dispatch(profileModule.fetchProfile());await Promise.resolve();
  respond=async()=>({profile:{...sample,fullName:'Latest'}});await store.dispatch(profileModule.fetchProfile());
  resolve({profile:sample});await stale;
  assert.equal(store.getState().auth.user.fullName,'Latest');assert.equal(store.getState().profile.profile.fullName,'Latest');
});

test('unexpected profile responses do not produce success or overwrite identity', async () => {
  const store=setup();respond=async()=>({profile:{...sample,id:'another-user'}});
  await store.dispatch(profileModule.fetchProfile());assert.ok(store.getState().profile.error);
  assert.equal(store.getState().auth.user.id,sample.id);assert.equal(store.getState().profile.success,'');
});

// Render the real JSX using the project's existing Vite transformer; no DOM or
// testing dependency is added. HTTP/state transitions above use a mock adapter.
const { transformWithOxc } = await import('vite');
const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { Provider } = await import('react-redux');
const { MemoryRouter } = await import('react-router-dom');
const avatarSource = (await source('../src/components/common/ProfilePhotoControl.jsx'))
  .replace("'react'", JSON.stringify(import.meta.resolve('react')));
const avatarTransformed = await transformWithOxc(avatarSource, 'ProfilePhotoControl.jsx', { jsx: { runtime: 'automatic' } });
const avatarUrl = moduleUrl(avatarTransformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
const maintenanceApiUrl = moduleUrl((await source('../src/api/maintenanceApi.js'))
  .replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const preferencesSource = (await source('../src/components/notifications/MaintenancePreferences.jsx'))
  .replace("'react'", JSON.stringify(import.meta.resolve('react')))
  .replace("'../../api/maintenanceApi.js'", JSON.stringify(maintenanceApiUrl))
  .replace("'../../utils/maintenanceNotifications.js'", JSON.stringify(import.meta.resolve('../src/utils/maintenanceNotifications.js')));
const preferences = await transformWithOxc(preferencesSource, 'MaintenancePreferences.jsx', { jsx: { runtime: 'automatic' } });
const preferencesUrl = moduleUrl(preferences.code.replace('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime'))));
let pageSource = await source('../src/pages/customer/CustomerProfilePage.jsx');
for (const [specifier, url] of [
  ['../../components/notifications/MaintenancePreferences.jsx', preferencesUrl],
  ['../../components/common/ProfilePhotoControl.jsx', avatarUrl],
  ['react', import.meta.resolve('react')],
  ['react-redux', import.meta.resolve('react-redux')],
  ['react-router-dom', import.meta.resolve('react-router-dom')],
  ['../../store/authSlice.js', authUrl],
  ['../../store/profileSlice.js', profileUrl],
  ['../../utils/profileValidation.js', import.meta.resolve('../src/utils/profileValidation.js')],
  ['../../utils/routes.js', import.meta.resolve('../src/utils/routes.js')],
]) pageSource = pageSource.replace(`'${specifier}'`, JSON.stringify(url));
const transformed = await transformWithOxc(pageSource, 'CustomerProfilePage.jsx', { jsx: { runtime: 'automatic' } });
const pageCode = transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`);
const { default: CustomerProfilePage } = await import(moduleUrl(pageCode));
const renderPage = store => renderToString(createElement(Provider, {store}, createElement(MemoryRouter, null, createElement(CustomerProfilePage))));

test('profile page renders loading and retry states without sample customer data', async () => {
  const store=setup();
  assert.match(renderPage(store),/Loading your profile/);
  assert.doesNotMatch(renderPage(store),/Ahmed Khan|ahmed@example.com/);
  respond=async()=>fail(503,'Try later');await store.dispatch(profileModule.fetchProfile());
  const html=renderPage(store);
  assert.match(html,/role="alert"/);assert.match(html,/Try later/);assert.match(html,/Try again/);
});

test('loaded page renders clean address, read-only email, accessible avatar and confirmed success', async () => {
  const store=setup();respond=async()=>({profile:{...sample,profilePhotoUrl:'https://example.com/real-photo'}});
  await store.dispatch(profileModule.fetchProfile());
  let html=renderPage(store);
  assert.match(html,/Actual Customer/);assert.match(html,/customer@example.com/);
  assert.match(html,/<input[^>]*id="email"[^>]*readOnly/i);
  assert.match(html,/Saved address/);assert.match(html,/Enter your address/);
  assert.match(html,/Change photo/);assert.match(html,/aria-expanded="false"/);
  assert.match(html,/Save changes/);
  assert.match(html,/My Profile/);
  assert.match(html,/role="tab"[^>]+aria-selected="true"[^>]*>Personal information/);
  assert.match(html,/type="submit" disabled/);
  assert.doesNotMatch(html,/Log Out/);
  assert.doesNotMatch(html,/Saved GPS|24\.8|Clear Saved Location|coordinates|5 MiB|Replace Profile Photo|Remove Photo/);
  assert.doesNotMatch(html,/Business \/ Office Name|Contact Person|Residential \(Home|Repair Status Notifications|Add new address/);
  await store.dispatch(profileModule.saveProfile({fullName:'Updated'}));
  html=renderPage(store);assert.match(html,/Profile updated successfully/);
});
