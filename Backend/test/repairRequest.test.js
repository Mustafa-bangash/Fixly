import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const moduleUrl=code=>`data:text/javascript,${encodeURIComponent(code)}`;
let request,media,created,cleanup,uploaded,deleted,failUpload,failPersistence;
const input={userId:'customer-1',categoryId:'category-1',description:'Leaking pipe',serviceArea:'Islamabad',detailedAddress:'House 10',isEmergency:false,emergencyType:null,isComplexJob:false};
function matches(row,where){return !!row&&Object.entries(where).every(([key,value])=>value&&typeof value==='object'?(!('lte'in value)||row[key]<=value.lte)&&(!('gt'in value)||row[key]>value.gt):row[key]===value);}
const prisma={
 serviceCategory:{findUnique:async({where})=>where.id==='category-1'?{id:'category-1'}:null,findMany:async()=>[{id:'category-1',name:'Plumbing'}]},
 repairRequest:{
  create:async({data})=>{
   // The marketplace trigger rejects an unknown category before insertion.
   if(data.categoryId!=='category-1') throw Object.assign(new Error('Unknown category'), {code:'P4301'});
   created++;request={id:'draft-1',lastActivityAt:new Date(),createdAt:new Date(),...data};return request;},
  findUnique:async()=>request,
  findFirst:async({where})=>matches(request,where)?request:null,
  updateMany:async({where,data})=>{if(!matches(request,where))return {count:0};Object.assign(request,data);return {count:1};},
 },
 requestMedia:{findMany:async()=>media,updateMany:async()=>{cleanup++;return {count:media.length};},createMany:async({data})=>{if(failPersistence)throw new Error('mock database failure');media.push(...data);return {count:data.length};}},
 $queryRaw:async ([sql])=>{
  if(sql.includes('clock_timestamp()')) return [{cutoff:new Date()}];
  assert.match(sql,/SELECT id FROM public\."RepairRequest"/);
  return [{id:request.id}];
 },
 $transaction:async operation=>operation(prisma),
};
globalThis.repairDatabase=prisma;
globalThis.repairUpload={
 uploadMedia:async()=>{uploaded++;if(failUpload)throw new Error('mock Cloudinary failure');return {images:[{publicId:'owned-id',mediaUrl:'https://example.com/photo.jpg'}],video:null};},
 deleteUploadedMedia:async()=>{deleted++;},
};
const serviceCode=(await readFile(new URL('../src/services/repairRequestService.js',import.meta.url),'utf8'))
 .replace('import { prisma } from "../config/prisma.js";','const prisma=globalThis.repairDatabase;')
 .replace('"../utils/apperror.js"',JSON.stringify(import.meta.resolve('../src/utils/apperror.js')))
 .replace(/"(\.\/(?:providerRatings|providerScoreService|marketplaceCatalog)\.js)"/g, (_, file) => JSON.stringify(import.meta.resolve('../src/services/' + file)))
 .replace('"./serviceLocation.js"',JSON.stringify(import.meta.resolve('../src/services/serviceLocation.js')))
 .replace('"./providerRequestEligibility.js"',JSON.stringify(import.meta.resolve('../src/services/providerRequestEligibility.js')));
const service=await import(moduleUrl(serviceCode));
const uploadCode=(await readFile(new URL('../src/controllers/uploadController.js',import.meta.url),'utf8'))
 .replace('import { prisma } from "../config/prisma.js";','const prisma=globalThis.repairDatabase;')
 .replace('import uploadService from "../services/uploadService.js";','const uploadService=globalThis.repairUpload;');
const {default:controller}=await import(moduleUrl(uploadCode));
function setup(){request={id:'draft-1',customerId:'customer-1',status:'DRAFT',lastActivityAt:new Date(),...input};media=[{id:'media-1',mediaType:'PHOTO',fileUrl:'https://example.com/photo.jpg'}];created=cleanup=uploaded=deleted=0;failUpload=failPersistence=false;}
async function upload(userId='customer-1'){
 const response={code:0,body:null,status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
 await controller.uploadMedia({params:{requestId:'draft-1'},user:{id:userId},files:{images:[{buffer:new Uint8Array([1])}]}},response);return response;
}

test('real category query and draft creation preserve the API contract',async()=>{
 setup();assert.equal((await service.getServiceCategories())[0].name,'Plumbing');
 const result=await service.createRepairRequestDraft({...input,description:' Leaking pipe ',serviceArea:' islamabad '});
 assert.equal(result.customerId,'customer-1');assert.equal(result.description,'Leaking pipe');assert.equal(result.serviceArea,'Islamabad');assert.equal(result.status,'DRAFT');assert.equal(result.submittedAt,null);
});
test('invalid draft fields and nonexistent categories do not create records',async()=>{
 for(const change of [{categoryId:''},{description:''},{description:'x'.repeat(5001)},{serviceArea:'Karachi'},{detailedAddress:''},{isComplexJob:'yes'},{isEmergency:true,emergencyType:'unknown'}]){
  setup();await assert.rejects(service.createRepairRequestDraft({...input,...change}),error=>error.status===400);assert.equal(created,0);
 }
 setup();await assert.rejects(service.createRepairRequestDraft({...input,categoryId:'missing'}),error=>error.status===404);
});
test('normal final submission persists OPEN and a 48-hour deadline and supports safe retries',async()=>{
 setup();const result=await service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'});
 assert.equal(result.status,'OPEN');assert.equal(result.biddingDurationMinutes,2880);assert.equal(result.biddingDeadline-result.submittedAt,48*60*60*1000);
 assert.equal((await service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'})).alreadySubmitted,true);
});
test('emergency submission uses the configured valid deadline',async()=>{
 setup();request.isEmergency=true;request.emergencyType='FLOODING';const before=process.env.EMERGENCY_BIDDING_DURATION_MINUTES;process.env.EMERGENCY_BIDDING_DURATION_MINUTES='20';
 try{const result=await service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'});assert.equal(result.biddingDurationMinutes,20);}
 finally{if(before===undefined)delete process.env.EMERGENCY_BIDDING_DURATION_MINUTES;else process.env.EMERGENCY_BIDDING_DURATION_MINUTES=before;}
});
test('submission requires ownership, available media and an active draft',async()=>{
 setup();await assert.rejects(service.submitRepairRequest({userId:'other',requestId:'draft-1'}),error=>error.status===403);
 setup();media=[];await assert.rejects(service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'}),error=>error.status===400);
 setup();media=Array.from({length:11},()=>({mediaType:'PHOTO',fileUrl:'https://example.com/image'}));await assert.rejects(service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'}),error=>error.status===400);
 setup();request.status='CANCELLED';await assert.rejects(service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'}),error=>error.status===409);
});
test('stale drafts return 410 and schedule repair media cleanup',async()=>{
 setup();request.lastActivityAt=new Date(Date.now()-25*60*60*1000);await assert.rejects(service.submitRepairRequest({userId:'customer-1',requestId:'draft-1'}),error=>error.status===410);assert.equal(request.status,'EXPIRED');assert.equal(cleanup,1);
});
test('upload controller associates confirmed Cloudinary media with the owned draft',async()=>{
 setup();media=[];const response=await upload();assert.equal(response.code,201);assert.equal(response.body.success,true);assert.equal(response.body.data.requestId,'draft-1');assert.equal(media[0].publicId,'owned-id');assert.equal(media[0].stage,'BEFORE');
});
test('upload denies other users and expired drafts before calling Cloudinary',async()=>{
 setup();assert.equal((await upload('other')).code,404);assert.equal(uploaded,0);
 setup();request.lastActivityAt=new Date(Date.now()-25*60*60*1000);assert.equal((await upload()).code,410);assert.equal(uploaded,0);
});
test('Cloudinary/database upload failures never report success and clean fresh uploads',async()=>{
 const log=console.error;console.error=()=>{};
 try{
  setup();failUpload=true;assert.equal((await upload()).code,500);assert.equal(deleted,0);
  setup();failPersistence=true;const response=await upload();assert.equal(response.code,500);assert.equal(response.body.success,false);assert.equal(deleted,1);
 }finally{console.error=log;}
});
