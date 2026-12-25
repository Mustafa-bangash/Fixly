import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import cloudinary from '../src/config/cloudinary.js';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/profileRoutes.js';
import { AUTH_COOKIE_NAME } from '../src/utils/cookieOptions.js';

let server, base, users, deleted, uploads, failDelete, failUpdate, conflict, failUpload, failAfterCommit;
const original = { find: prisma.user.findUnique, update: prisma.user.update, upload: cloudinary.uploader.upload_stream, destroy: cloudinary.uploader.destroy };
const originalTransaction = prisma.$transaction;
const secret = process.env.JWT_SECRET;
const cloud = { ...cloudinary.config() };
const project = { id: true, role: true, fullName: true, email: true, phone: true, isVerified: true, profilePhotoUrl: true, createdAt: true, updatedAt: true, customerProfile: true, providerProfile: true };
function reset() {
  users = Object.fromEntries(['CUSTOMER', 'PROVIDER', 'ADMIN'].map(role => [role, {
    id: role, role, fullName: 'Test User', phone: '1234567890', email: 'test@example.com', isVerified: true,
    tokenVersion: 0, passwordHash: 'secret', profilePhotoUrl: null,
    customerProfile: role === 'CUSTOMER' ? {} : null, providerProfile: role === 'PROVIDER' ? {} : null,
  }]));
  deleted=[]; uploads=[]; failDelete=false; failUpdate=false; conflict=false; failUpload=false; failAfterCommit=false;
}
const pick = (u, select) => u && Object.fromEntries(Object.keys(select).map(k => [k, u[k]]));
function token(role) { return jwt.sign({ id: role, role, tokenVersion: 0 }, process.env.JWT_SECRET); }
async function request(method, body, role='CUSTOMER', path='/me', cookie=false) {
  const headers = {};
  if (role) headers[cookie ? 'Cookie' : 'Authorization'] = cookie ? `${AUTH_COOKIE_NAME}=${token(role)}` : `Bearer ${token(role)}`;
  if (body && !(body instanceof FormData)) { headers['Content-Type']='application/json'; body=JSON.stringify(body); }
  const response = await fetch(base+path, { method, headers, body });
  return { status: response.status, body: await response.json() };
}
async function photo(format='png', buffer) {
  const form = new FormData();
  form.append('photo', new Blob([buffer || await sharp({create:{width:2,height:2,channels:3,background:'red'}}).toFormat(format).toBuffer()]), `test.${format}`);
  return form;
}
before(async () => {
  process.env.JWT_SECRET='isolated-profile-test-secret';
  cloudinary.config({cloud_name:'profile-test',api_key:'test-key',api_secret:'test-secret'});
  prisma.user.findUnique=async ({where, select}) => pick(users[where.id], select);
  prisma.user.update=async ({where, data, select}) => {
    if (!('profilePhotoUrl' in data)) assert.deepEqual(select, { id: true });
    if (failUpdate) throw new Error('mock failure');
    const u=users[where.id];
    if (!u || conflict || ('profilePhotoUrl' in where && where.profilePhotoUrl !== u.profilePhotoUrl)) throw {code:'P2025'};
    if (data.phone==='9999999999') throw {code:'P2002'};
    for (const [k,v] of Object.entries(data)) u[k]=v?.upsert ? {...u[k],...v.upsert.update} : v;
    if (failAfterCommit) throw new Error("ambiguous commit");
    return select ? pick(u, select) : u;
  };
  prisma.$transaction = async callback => callback({
    user: prisma.user,
    $queryRaw: async ([sql]) => sql.includes('fixly_lock_provider_marketplace') ? [{ state: 'ACTIVE' }] : [],
  });
  cloudinary.uploader.upload_stream=(options, cb) => new Writable({write(chunk, enc, done){done();},final(done){uploads.push(options.public_id);cb(failUpload ? new Error('mock upload failure') : null,{public_id:options.public_id});done();}});
  cloudinary.uploader.destroy=async id => {deleted.push(id);if(failDelete) throw new Error('mock failure');return {result:'ok'};};
  const app=express(); app.use(express.json(),cookieParser());app.use('/api/profile',routes);
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}/api/profile`;
});
after(async()=>{
  await new Promise(resolve=>server.close(resolve));
  prisma.user.findUnique=original.find;prisma.user.update=original.update;cloudinary.uploader.upload_stream=original.upload;cloudinary.uploader.destroy=original.destroy;
  prisma.$transaction = originalTransaction;
  if(secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=secret;
  cloudinary.config(cloud);await prisma.$disconnect();
});

test('customer and provider GET preserve public shape',async()=>{reset();for(const role of ['CUSTOMER','PROVIDER']){const r=await request('GET',undefined,role);assert.equal(r.status,200);assert.equal(r.body.message,'Profile fetched successfully');assert.equal(r.body.profile.role,role);assert.equal(r.body.profile.passwordHash,undefined);assert.equal(r.body.profile.tokenVersion,undefined);assert.deepEqual(Object.keys(r.body.profile).sort(),Object.keys(project).filter(k=>!['createdAt','updatedAt'].includes(k)).sort());}});
test('name/phone partial updates trim and preserve other fields',async()=>{reset();let r=await request('PATCH',{fullName:' Ali Khan ',phone:'+923001234567'});assert.equal(r.status,200);assert.equal(r.body.profile.fullName,'Ali Khan');r=await request('PATCH',{fullName:'Another Name'});assert.equal(r.body.profile.phone,'+923001234567');});
test('invalid, empty, protected, and client ID updates rejected',async()=>{reset();for(const body of [{},{fullName:' a '},{fullName:9},{phone:'123'},{phone:null},{phone:'+1234567890123456'},{id:'PROVIDER'},{fullName:'Valid',email:'new@example.com'},{role:'ADMIN'},{isVerified:true},{passwordHash:'x'},{profilePhotoUrl:'x'},{baseLatitude:1}])assert.equal((await request('PATCH',body)).status,400);});
test('duplicate phone is 409',async()=>{reset();assert.equal((await request('PATCH',{phone:'9999999999'})).status,409);});
test('customer address, coordinates, clearing and partial updates',async()=>{reset();let r=await request('PATCH',{savedAddressText:' Home ',savedLatitude:24.8,savedLongitude:67});assert.equal(r.status,200);assert.deepEqual(r.body.profile.customerProfile,{savedAddressText:'Home',savedLatitude:24.8,savedLongitude:67});r=await request('PATCH',{savedAddressText:null});assert.equal(r.body.profile.customerProfile.savedLatitude,24.8);r=await request('PATCH',{savedLatitude:null,savedLongitude:null});assert.equal(r.body.profile.customerProfile.savedLongitude,null);});
test('invalid address and coordinates rejected',async()=>{reset();for(const body of [{savedLatitude:1},{savedLongitude:1},{savedLatitude:91,savedLongitude:0},{savedLatitude:0,savedLongitude:-181},{savedLatitude:null,savedLongitude:0},{savedLatitude:'2',savedLongitude:2},{savedAddressText:7},{savedAddressText:' '},{savedAddressText:'x'.repeat(1001)}])assert.equal((await request('PATCH',body)).status,400);});
test('provider bio/radius and clearing',async()=>{reset();let r=await request('PATCH',{bio:' Skilled plumber ',workingRadiusKm:20},'PROVIDER');assert.equal(r.status,200);assert.deepEqual(r.body.profile.providerProfile,{bio:'Skilled plumber',workingRadiusKm:20});r=await request('PATCH',{bio:null},'PROVIDER');assert.equal(r.body.profile.providerProfile.bio,null);assert.equal(r.body.profile.providerProfile.workingRadiusKm,20);});
test('invalid provider fields rejected',async()=>{reset();for(const body of [{bio:1},{bio:''},{bio:'x'.repeat(2001)},{workingRadiusKm:0},{workingRadiusKm:101},{workingRadiusKm:1.5},{workingRadiusKm:'5'},{workingRadiusKm:null}])assert.equal((await request('PATCH',body,'PROVIDER')).status,400);});
test('cross-role modifications and admin updates forbidden',async()=>{reset();assert.equal((await request('PATCH',{bio:'hello'})).status,403);assert.equal((await request('PATCH',{savedAddressText:'Home'},'PROVIDER')).status,403);assert.equal((await request('PATCH',{fullName:'Admin'},'ADMIN')).status,403);});
test('missing, expired, stale auth and missing account',async()=>{reset();for(const [method,path] of [['GET','/me'],['PATCH','/me'],['PATCH','/me/photo'],['DELETE','/me/photo']])assert.equal((await request(method,undefined,null,path)).status,401);users.CUSTOMER.tokenVersion=1;assert.equal((await request('GET')).status,401);delete users.CUSTOMER;assert.equal((await request('GET')).status,404);});
test('JPEG PNG WebP upload, replacement and removal',async()=>{reset();for(const format of ['jpeg','png','webp']){const old=users.CUSTOMER.profilePhotoUrl;const r=await request('PATCH',await photo(format),'CUSTOMER','/me/photo');assert.equal(r.status,200);assert.match(r.body.profile.profilePhotoUrl,/\/image\/upload\/f_auto,q_auto\/fixly\/profile-photos\/CUSTOMER\//);if(old)assert.equal(deleted.at(-1),uploads.at(-2));}assert.equal((await request('DELETE',undefined,'CUSTOMER','/me/photo')).status,200);assert.equal(users.CUSTOMER.profilePhotoUrl,null);assert.equal((await request('DELETE',undefined,'CUSTOMER','/me/photo')).status,200);});
test('unsupported content, oversized, absent, extra fields and multiple files rejected',async()=>{reset();assert.equal((await request('PATCH',await photo('gif'),'CUSTOMER','/me/photo')).status,400);assert.equal((await request('PATCH',await photo('png',Buffer.from('not an image')),'CUSTOMER','/me/photo')).status,400);assert.equal((await request('PATCH',await photo('png',Buffer.alloc(5*1024*1024+1)),'CUSTOMER','/me/photo')).status,413);assert.equal((await request('PATCH',new FormData(),'CUSTOMER','/me/photo')).status,400);const f=await photo();f.append('id','PROVIDER');assert.equal((await request('PATCH',f,'CUSTOMER','/me/photo')).status,400);const two=await photo();two.append('photo',new Blob(['x']),'two.png');assert.equal((await request('PATCH',two,'CUSTOMER','/me/photo')).status,400);assert.equal(uploads.length,0);});
test('foreign and legacy URLs never deleted; cannot target another user',async()=>{reset();users.CUSTOMER.profilePhotoUrl='https://res.cloudinary.com/profile-test/image/upload/f_auto,q_auto/fixly/profile-photos/PROVIDER/12345678-1234-1234-1234-123456789abc';assert.equal((await request('DELETE',undefined,'CUSTOMER','/me/photo')).status,200);assert.equal(deleted.length,0);assert.equal((await request('PATCH',{id:'PROVIDER',fullName:'Hacked'})).status,400);assert.equal(users.PROVIDER.fullName,'Test User');assert.equal((await request('PATCH',{id:'PROVIDER'},'CUSTOMER','/me/photo')).status,400);});
test('upload failure leaves old photo intact',async()=>{reset();users.CUSTOMER.profilePhotoUrl='legacy';failUpload=true;assert.equal((await request('PATCH',await photo(),'CUSTOMER','/me/photo')).status,502);assert.equal(users.CUSTOMER.profilePhotoUrl,'legacy');});
test('DB failure cleans new asset, preserves old photo; conflict returns 409',async()=>{reset();users.CUSTOMER.profilePhotoUrl='legacy';failUpdate=true;assert.equal((await request('PATCH',await photo(),'CUSTOMER','/me/photo')).status,500);assert.equal(users.CUSTOMER.profilePhotoUrl,'legacy');assert.equal(deleted[0],uploads[0]);failUpdate=false;conflict=true;assert.equal((await request('PATCH',await photo(),'CUSTOMER','/me/photo')).status,409);});
test('cleanup outage preserves committed DB state',async()=>{reset();await request('PATCH',await photo(),'CUSTOMER','/me/photo');failDelete=true;const r=await request('DELETE',undefined,'CUSTOMER','/me/photo');assert.equal(r.status,200);assert.equal(r.body.profile.profilePhotoUrl,null);});

test('cookie authentication remains compatible',async()=>{reset();assert.equal((await request('GET',undefined,'CUSTOMER','/me',true)).status,200);});
test('invalid, expired, wrong-role and unverified authentication rejected',async()=>{
  reset();
  for(const value of ['invalid',jwt.sign({id:'CUSTOMER',role:'CUSTOMER',tokenVersion:0},process.env.JWT_SECRET,{expiresIn:-1}),jwt.sign({id:'CUSTOMER',role:'PROVIDER',tokenVersion:0},process.env.JWT_SECRET)]) {
    const r=await fetch(base+'/me',{headers:{Authorization:`Bearer ${value}`}});assert.equal(r.status,401);
  }
  users.CUSTOMER.isVerified=false;assert.equal((await request('GET')).status,401);
});
test('provider can upload their own photo without changing customer',async()=>{reset();assert.equal((await request('PATCH',await photo(),'PROVIDER','/me/photo')).status,200);assert.equal(users.CUSTOMER.profilePhotoUrl,null);assert.match(users.PROVIDER.profilePhotoUrl,/profile-photos\/PROVIDER\//);});

test('ambiguous DB outcome re-reads before deleting the new image',async()=>{reset();failAfterCommit=true;const r=await request('PATCH',await photo(),'CUSTOMER','/me/photo');assert.equal(r.status,200);assert.equal(r.body.profile.profilePhotoUrl,users.CUSTOMER.profilePhotoUrl);assert.equal(deleted.length,0);});

test('photo route authenticates and authorizes before upload; DELETE has no upload middleware', async () => {
  const { uploadProfilePhoto } = await import('../src/middleware/profileUploadMiddleware.js');
  const { requireAuth } = await import('../src/middleware/authMiddleware.js');
  const photoRoutes = routes.stack.filter(layer => layer.route?.path === '/me/photo');
  const patch = photoRoutes.find(layer => layer.route.methods.patch).route.stack.map(layer => layer.handle);
  const remove = photoRoutes.find(layer => layer.route.methods.delete).route.stack.map(layer => layer.handle);
  assert.equal(patch[0], requireAuth);
  assert.equal(patch.indexOf(uploadProfilePhoto), 2);
  assert.equal(remove[0], requireAuth);
  assert.equal(remove.includes(uploadProfilePhoto), false);

  reset();
  // A bad file field would return 400 if parsing ran before access checks.
  for (const [role, status] of [[null, 401], ['ADMIN', 403]]) {
    const form = new FormData();
    form.append('unexpected', new Blob(['invalid']), 'test.txt');
    assert.equal((await request('PATCH', form, role, '/me/photo')).status, status);
  }
  assert.equal(uploads.length, 0);
});

test('extracted upload middleware preserves error messages and stops before Cloudinary', async () => {
  reset();
  const oversized = await request('PATCH', await photo('png', Buffer.alloc(5 * 1024 * 1024 + 1)), 'CUSTOMER', '/me/photo');
  assert.equal(oversized.status, 413);
  assert.deepEqual(oversized.body, { message: 'Photo must not exceed 5 MiB' });

  const unexpected = new FormData();
  unexpected.append('wrong', new Blob(['invalid']), 'test.txt');
  const rejected = await request('PATCH', unexpected, 'CUSTOMER', '/me/photo');
  assert.equal(rejected.status, 400);
  assert.deepEqual(rejected.body, { message: 'Supply one photo file and no extra fields' });

  const malformed = await fetch(base + '/me/photo', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token('CUSTOMER')}`, 'Content-Type': 'multipart/form-data' },
    body: 'missing boundary',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { message: 'Supply one photo file and no extra fields' });
  assert.equal(uploads.length, 0);
});

test('missing Cloudinary config returns 503 without uploading, deleting or changing DB', async () => {
  reset();
  const config = { ...cloudinary.config() };
  try {
    for (const key of ['cloud_name', 'api_key', 'api_secret']) {
      cloudinary.config({ ...config, [key]: '' });
      const r = await request('PATCH', await photo(), 'CUSTOMER', '/me/photo');
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, { message: 'Profile photo uploads are temporarily unavailable' });
      assert.equal(users.CUSTOMER.profilePhotoUrl, null);
      assert.equal(uploads.length, 0);
      assert.equal(deleted.length, 0);
    }
  } finally { cloudinary.config(config); }
});

test('delivery URL failure cleans only new asset and preserves previous photo', async () => {
  reset();
  users.CUSTOMER.profilePhotoUrl = 'legacy';
  const url = cloudinary.url;
  cloudinary.url = () => { throw new Error('mock URL generation failure'); };
  try {
    const r = await request('PATCH', await photo(), 'CUSTOMER', '/me/photo');
    assert.equal(r.status, 502);
    assert.equal(users.CUSTOMER.profilePhotoUrl, 'legacy');
    assert.deepEqual(deleted, uploads);
  } finally { cloudinary.url = url; }
});

test('diagnostics retain operation/category and omit raw credentials, messages and queries', async () => {
  const { logProfilePhotoFailure } = await import('../src/utils/profilePhotoDiagnostics.js');
  const log = console.error;
  const entries = [];
  console.error = (...args) => entries.push(args);
  try {
    logProfilePhotoFailure('cloudinary.upload', { message: 'Invalid API key SECRET_VALUE', http_code: 401 });
    logProfilePhotoFailure('database.photo_update', { code: 'P2025', message: 'SELECT sensitive user data' });
  } finally { console.error = log; }
  assert.equal(entries[0][1].operation, 'cloudinary.upload');
  assert.equal(entries[0][1].category, 'authentication');
  assert.equal(entries[0][1].httpCode, 401);
  assert.equal(entries[1][1].code, 'P2025');
  assert.doesNotMatch(JSON.stringify(entries), /SECRET_VALUE|SELECT|sensitive user data/);
});

test('authentication database failures expose neither raw messages nor credentials', async () => {
  reset();
  const find = prisma.user.findUnique;
  const log = console.error;
  const entries = [];
  prisma.user.findUnique = async () => { throw Object.assign(new Error('postgresql://secret:password@host/db private query'), { code: 'P1001' }); };
  console.error = (...args) => entries.push(args);
  try {
    const r = await request('GET');
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { message: 'Authentication failed. Please try again.' });
    assert.equal(entries[0][1].code, 'P1001');
    assert.doesNotMatch(JSON.stringify(entries), /postgresql|password|private query/);
  } finally { prisma.user.findUnique = find; console.error = log; }
});

test('photo upload preserves original bytes and uses only delivery-time optimization', async () => {
  reset();
  const upload = cloudinary.uploader.upload_stream;
  const bytes = await sharp({create:{width:3,height:3,channels:3,background:'blue'}}).png().toBuffer();
  const chunks = [];
  let settings;
  cloudinary.uploader.upload_stream = (options, cb) => {
    settings = options;
    return new Writable({
      write(chunk, encoding, done) { chunks.push(chunk); done(); },
      final(done) { cb(null, { public_id: options.public_id }); done(); },
    });
  };
  try {
    const r = await request('PATCH', await photo('png', bytes), 'CUSTOMER', '/me/photo');
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.concat(chunks), bytes);
    assert.equal(settings.transformation, undefined);
    assert.equal(settings.overwrite, false);
    assert.match(r.body.profile.profilePhotoUrl, /f_auto,q_auto/);
  } finally { cloudinary.uploader.upload_stream = upload; }
});

test('concurrent replacements keep the winning asset and clean only the losing upload', async () => {
  reset();
  const upload = cloudinary.uploader.upload_stream;
  const pending = [];
  cloudinary.uploader.upload_stream = (options, cb) => new Writable({
    write(chunk, encoding, done) { done(); },
    final(done) {
      pending.push({ options, cb, done });
      if (pending.length === 2) {
        // Both services read the old URL before either upload finishes.
        for (const item of pending) { item.cb(null, {public_id:item.options.public_id}); item.done(); }
      }
    },
  });
  try {
    const results = await Promise.all([
      photo().then(body => request('PATCH', body, 'CUSTOMER', '/me/photo')),
      photo().then(body => request('PATCH', body, 'CUSTOMER', '/me/photo')),
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const winner = results.find(r => r.status === 200).body.profile.profilePhotoUrl;
    assert.equal(users.CUSTOMER.profilePhotoUrl, winner);
    assert.equal(deleted.length, 1);
    assert.equal(winner.includes(deleted[0]), false);
  } finally { cloudinary.uploader.upload_stream = upload; }
});

test('unavailable reconciliation never deletes a potentially committed asset', async () => {
  reset();
  const find = prisma.user.findUnique;
  const update = prisma.user.update;
  let failed = false;
  prisma.user.update = async () => { failed = true; throw new Error('database unavailable'); };
  prisma.user.findUnique = async args => { if (failed) throw new Error('still unavailable'); return find(args); };
  try {
    const r = await request('PATCH', await photo(), 'CUSTOMER', '/me/photo');
    assert.equal(r.status, 500);
    assert.equal(uploads.length, 1);
    assert.equal(deleted.length, 0);
  } finally { prisma.user.findUnique = find; prisma.user.update = update; }
});

test('customer coordinate boundaries and zero are accepted without clearing the address', async () => {
  reset();
  users.CUSTOMER.customerProfile = { savedAddressText: 'Home' };
  for (const [lat, lng] of [[-90,-180],[90,180],[0,0]]) {
    const r = await request('PATCH', { savedLatitude: lat, savedLongitude: lng });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.profile.customerProfile, { savedAddressText:'Home', savedLatitude:lat, savedLongitude:lng });
  }
});

test('mixed invalid updates do not persist valid shared fields', async () => {
  reset();
  assert.equal((await request('PATCH', {fullName:'Changed Name',savedLatitude:91,savedLongitude:0})).status, 400);
  assert.equal(users.CUSTOMER.fullName, 'Test User');
  assert.equal((await request('PATCH', {fullName:'Changed Name',phone:'9999999999'})).status, 409);
  assert.equal(users.CUSTOMER.fullName, 'Test User');
});
