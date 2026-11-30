import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import { prisma } from '../src/config/prisma.js';
import routes from '../src/routes/repairRequestRoutes.js';
import { AUTH_COOKIE_NAME } from '../src/utils/cookieOptions.js';
const saved={ user:prisma.user.findUnique, count:prisma.repairRequest.count, many:prisma.repairRequest.findMany, one:prisma.repairRequest.findFirst, tx:prisma.$transaction, secret:process.env.JWT_SECRET };
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002';
let rows,server,base;
function fixture(id=a,customerId='customer',status='OPEN') { return {id,customerId,status,categoryId:'category',subcategoryId:null,categoryNameSnapshot:null,subcategoryNameSnapshot:null,subcategory:null,description:'Door repair',isComplexJob:false,isEmergency:false,emergencyType:null,serviceArea:'Islamabad',detailedAddress:'Test address',latitude:null,longitude:null,createdAt:new Date('2026-01-01'),submittedAt:null,biddingDurationMinutes:null,biddingDeadline:null,category:{id:'category',name:'Carpenter',description:null},bids:[{status:'PENDING'},{status:'ACCEPTED'},{status:'WITHDRAWN'}],media:['PHOTO','VIDEO','PHOTO','PHOTO'].map((mediaType,i)=>({id:`m${i}`,mediaType,fileUrl:'https://res.cloudinary.com/test/image/upload/photo.jpg',stage:'BEFORE',createdAt:new Date(),cleanupStatus:['NOT_REQUIRED','NOT_REQUIRED','FAILED','PENDING'][i],cleanupLastError:'secret'})),passwordHash:'secret'}; }
function matches(row,where){return Object.entries(where).every(([key,value])=>row[key]===value);}
function project(row,select){if(row===null)return null;return Object.fromEntries(Object.entries(select).map(([key,spec])=>{
 if(spec===true)return [key,row[key]];
 if(key==='_count'){assert.deepEqual(spec.select.bids.where,{status:{not:'WITHDRAWN'}});return [key,{bids:row.bids.filter(bid=>bid.status!=='WITHDRAWN').length}];}
 if(key==='job')return [key,row.job ?? null];
 if(key==='bids')return [key,row.bids.filter(bid=>bid.status===spec.where.status).slice(0,spec.take)];
 if(key==='media'){assert.deepEqual(spec.where,{cleanupStatus:'NOT_REQUIRED'});return [key,row.media.filter(m=>m.cleanupStatus==='NOT_REQUIRED').map(m=>project(m,spec.select))];}
 return [key,project(row[key],spec.select)];
}));}
before(async()=>{
 process.env.JWT_SECRET='isolated-read-test-secret';
 prisma.user.findUnique=async({where})=>({id:where.id,role:where.id==='provider'?'PROVIDER':'CUSTOMER',isVerified:true,tokenVersion:0});
 prisma.repairRequest.count=async({where})=>rows.filter(row=>matches(row,where)).length;
 prisma.repairRequest.findMany=async({where,select,orderBy,skip,take})=>{assert.deepEqual(orderBy,[{createdAt:'desc'},{id:'desc'}]);return rows.filter(row=>matches(row,where)).sort((x,y)=>y.createdAt-x.createdAt||y.id.localeCompare(x.id)).slice(skip,skip+take).map(row=>project(row,select));};
 prisma.repairRequest.findFirst=async({where,select})=>{const row=rows.find(row=>matches(row,where));return row?project(row,select):null;};
 prisma.$transaction=async(callback,options)=>{
   if (options.isolationLevel === 'RepeatableRead') return callback(prisma);
   assert.equal(options.isolationLevel, 'ReadCommitted');
   return callback({
     async $queryRaw(parts, id, customerId) {
       assert.match(parts.join(''), /FOR UPDATE/);
       return rows.filter(row => row.id === id && row.customerId === customerId);
     },
     repairRequest: {
       findUnique: async ({ where, select }) => project(rows.find(row => matches(row, where)), select),
       update: async ({ where, data }) => Object.assign(rows.find(row => matches(row, where)), data),
     },
   });
 };
 const app=express();app.use(cookieParser());app.use('/api/repair-requests',routes);server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}/api/repair-requests`;
});
after(async()=>{await new Promise(resolve=>server.close(resolve));prisma.user.findUnique=saved.user;prisma.repairRequest.count=saved.count;prisma.repairRequest.findMany=saved.many;prisma.repairRequest.findFirst=saved.one;prisma.$transaction=saved.tx;if(saved.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=saved.secret;});
async function get(path='',user='customer',method='GET'){const headers=user?{Authorization:`Bearer ${jwt.sign({id:user,role:user==='provider'?'PROVIDER':'CUSTOMER',tokenVersion:0},process.env.JWT_SECRET)}`} : {};const response=await fetch(base+path,{headers,method});return {status:response.status,body:await response.json()};}
test('customer list isolates ownership and maps safe category, nullable fields and accurate counts',async()=>{
 rows=[fixture(),fixture(b,'other')];const result=await get();assert.equal(result.status,200);assert.equal(result.body.requests.length,1);const row=result.body.requests[0];assert.equal(row.id,a);assert.equal(row.category.name,'Carpenter');assert.equal(row.bidCount,2);assert.equal(row.mediaCount,2);assert.equal(row.photoCount,1);assert.equal(row.videoCount,1);assert.equal(row.latitude,null);assert.equal(row.biddingDeadline,null);assert.equal(row.customerId,undefined);assert.equal(row.passwordHash,undefined);assert.equal(row.media,undefined);
});
test('both reads require authentication and CUSTOMER role',async()=>{for(const path of ['',`/${a}`]){assert.equal((await get(path,null)).status,401);assert.equal((await get(path,'provider')).status,403);}});
test('empty list and out-of-range pagination are predictable',async()=>{rows=[];assert.deepEqual((await get()).body,{requests:[],pagination:{page:1,limit:20,total:0,totalPages:0}});rows=[fixture()];assert.deepEqual((await get('?page=2&limit=1')).body,{requests:[],pagination:{page:2,limit:1,total:1,totalPages:1}});assert.equal((await get('?page=1000000&limit=100')).status,200);});
test('newest-first sorting, tie-break and pages are deterministic',async()=>{rows=[fixture(),fixture(b)];assert.equal((await get('?limit=1')).body.requests[0].id,b);assert.equal((await get('?limit=1&page=2')).body.requests[0].id,a);rows[0].createdAt=new Date('2026-02-01');assert.equal((await get()).body.requests[0].id,a);});
test('all eight actual statuses filter without mixing owners or statuses',async()=>{for(const status of ['DRAFT','OPEN','BIDDING_CLOSED','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','EXPIRED']){rows=[fixture(a,'customer',status),fixture(b,'other',status)];const result=await get(`?status=${status}`);assert.equal(result.status,200);assert.equal(result.body.requests.length,1);assert.equal(result.body.requests[0].status,status);}rows=[fixture(a,'customer','COMPLETED')];assert.equal((await get('?status=OPEN')).body.requests.length,0);});
test('invalid, repeated or unsupported query parameters return 400',async()=>{for(const query of ['page=0','page=-1','page=1.5','page=1000001','page=9007199254740993','page=','limit=0','limit=101','limit=foo','limit=1&limit=2','status=unknown','status=','customerId=other'])assert.equal((await get(`?${query}`)).status,400,query);});
test('details expose only available public media and handle zero counts',async()=>{rows=[fixture()];const result=await get(`/${a}`);assert.equal(result.status,200);const row=result.body.request;assert.equal(row.category.description,null);assert.equal(row.submittedAt,null);assert.equal(row.media.length,2);assert.equal(row.bidCount,2);assert.deepEqual(Object.keys(row.media[0]).sort(),['id','mediaType','fileUrl','stage','createdAt'].sort());assert.equal(JSON.stringify(result.body).includes('secret'),false);rows[0].bids=[];rows[0].media=[];const empty=(await get(`/${a}`)).body.request;assert.equal(empty.bidCount,0);assert.equal(empty.mediaCount,0);assert.deepEqual(empty.media,[]);});
test('foreign and missing requests have identical 404; invalid IDs return 400',async()=>{rows=[fixture(a,'other')];const foreign=await get(`/${a}`),missing=await get(`/${b}`);assert.deepEqual(foreign,missing);assert.equal(missing.status,404);for(const id of ['invalid','123','undefined'])assert.equal((await get(`/${id}`)).status,400);});
test('unexpected read errors return safe 500 and sanitized logs',async()=>{const count=prisma.repairRequest.count,log=console.error,logs=[];prisma.repairRequest.count=async()=>{throw new Error('secret connection');};console.error=(...args)=>logs.push(args);try{const result=await get();assert.equal(result.status,500);assert.equal(JSON.stringify(result.body).includes('secret'),false);assert.equal(JSON.stringify(logs).includes('secret'),false);}finally{prisma.repairRequest.count=count;console.error=log;}});

test('public categories route remains accessible and cookie authentication works', async () => {
  const originalCategories = prisma.serviceCategory.findMany;
  prisma.serviceCategory.findMany = async () => [{ id: 'category', name: 'Carpenter', description: null, subcategories: [] }];
  try {
    assert.deepEqual(await get('/categories', null), { status: 200, body: { categories: [{ id: 'category', name: 'Carpenter', description: null, subcategories: [] }] } });
    rows = [fixture()];
    const token = jwt.sign({ id: 'customer', role: 'CUSTOMER', tokenVersion: 0 }, process.env.JWT_SECRET);
    const response = await fetch(base, { headers: { Cookie: `${AUTH_COOKIE_NAME}=${token}` } });
    assert.equal(response.status, 200);
  } finally { prisma.serviceCategory.findMany = originalCategories; }
});


const cancel = (id = a, user = 'customer') => get(`/${id}/cancel`, user, 'POST');

test('cancellation is customer-only, owner-scoped and private', async () => {
  rows = [fixture()];
  assert.equal((await cancel(a, null)).status, 401);
  assert.equal((await cancel(a, 'provider')).status, 403);
  assert.equal((await cancel('bad-id')).status, 400);
  const missing = await cancel(b);
  assert.equal(missing.status, 404);
  assert.deepEqual(await cancel(a, 'other'), missing);
  assert.equal(rows[0].status, 'OPEN');
});

test('cancellation preserves pending bids and media, keeps closed history and is idempotent', async () => {
  for (const deadline of [null, new Date('2099-01-01T00:00:00Z')]) {
    rows = [{ ...fixture(), biddingDeadline: deadline }];
    rows[0].bids = [{ status: 'PENDING' }];
    assert.equal((await get(`/${a}`)).body.request.canCancel, true);
    const listed = (await get()).body.requests[0];
    assert.equal(listed.canCancel, true);
    assert.equal(listed.hasAcceptedBidOrBooking, false);
    assert.equal(listed.bids, undefined);
    assert.equal(listed.job, undefined);
    const first = await cancel();
    assert.equal(first.status, 200);
    assert.equal(first.body.alreadyCancelled, false);
    assert.equal(first.body.request.canCancel, false);
    assert.equal(first.body.request.status, 'CANCELLED');
    assert.equal(first.body.request.media.length, 2);
    assert.deepEqual(rows[0].bids, [{ status: 'PENDING' }]);
    assert.equal((await get('?status=CANCELLED')).body.requests[0].id, a);
    rows[0].biddingDeadline = new Date(0);
    assert.equal((await cancel()).body.alreadyCancelled, true);
    assert.equal(rows[0].status, 'CANCELLED');
  }
});

test('cancellation refuses accepted offers, jobs and requests outside cancellable states', async () => {
  for (const status of ['OPEN', 'DRAFT', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'EXPIRED', 'BIDDING_CLOSED']) {
    rows = [fixture(a, 'customer', status)];
    if (status !== 'OPEN') rows[0].bids = [];
    assert.equal((await cancel()).status, 409);
    assert.equal(rows[0].status, status);
  }
  rows = [fixture()];
  assert.equal((await get()).body.requests[0].hasAcceptedBidOrBooking, true);
  rows = [{ ...fixture(), bids: [], job: { id: 'booking' } }];
  assert.equal((await get()).body.requests[0].hasAcceptedBidOrBooking, true);
  assert.equal((await get()).body.requests[0].canCancel, false);
  assert.equal((await get(`/${a}`)).body.request.canCancel, false);
  assert.equal((await cancel()).status, 409);
  assert.equal(rows[0].status, 'OPEN');
});


test('list, detail and direct cancellation agree at and after the bidding deadline', async t => {
  const cutoff = Date.parse('2026-11-20T07:00:00Z');
  let now = cutoff - 1;
  t.mock.method(Date, 'now', () => now);
  rows = [{ ...fixture(), biddingDeadline: new Date('2026-11-20T12:00:00+05:00'), bids: [{ status: 'PENDING' }] }];
  assert.equal((await get()).body.requests[0].canCancel, true);
  assert.equal((await get(`/${a}`)).body.request.canCancel, true);
  for (const time of [cutoff, cutoff + 1]) {
    now = time;
    assert.equal((await get()).body.requests[0].canCancel, false);
    assert.equal((await get(`/${a}`)).body.request.canCancel, false);
    assert.equal((await cancel()).status, 409);
    assert.equal(rows[0].status, 'OPEN');
    assert.deepEqual(rows[0].bids, [{ status: 'PENDING' }]);
  }
});
