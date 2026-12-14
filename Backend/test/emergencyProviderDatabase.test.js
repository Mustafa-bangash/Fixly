import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { setTimeout as delay } from "node:timers/promises";
import express from "express";
import jwt from "jsonwebtoken";

const databaseUrl = process.env.FIXLY_BID_TEST_DATABASE_URL;

test("emergency eligibility and matching on disposable PostgreSQL", {
  skip: !databaseUrl && "Requires an opt-in disposable PostgreSQL database with migrations applied",
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_bid_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = "fixture-bid-submission-secret";
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { default: providerRoutes } = await import("../src/routes/providerRequestRoutes.js");
  const { default: requestRoutes } = await import("../src/routes/repairRequestRoutes.js");
  const { submitProviderBid } = await import("../src/services/providerBidService.js");
  const { acceptCustomerBid } = await import("../src/services/customerBidAcceptanceService.js");
  const { updateMyProfile } = await import("../src/services/profileService.js");
  const { default: profileRoutes } = await import("../src/routes/profileRoutes.js");
  t.after(() => prisma.$disconnect());

  const app = express();
  app.use(express.json());
  app.use("/api/profile", profileRoutes);
  app.use("/api/provider", providerRoutes);
  app.use("/api/repair-requests", requestRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const user = (role, profileVerified = true, isVerified = true) => prisma.user.create({ data: {
    fullName: "Bid fixture", email: `${randomUUID()}@example.invalid`, phone: randomUUID(),
    passwordHash: "fixture", role, isVerified,
    ...(role === "PROVIDER" && { providerProfile: { create: { isVerified: profileVerified } } }),
  } });
  const [owner, foreign, first, second, unapproved, pending, unrelated, unverifiedAccount, category, otherCategory] =
    await Promise.all([
      user("CUSTOMER"), user("CUSTOMER"), user("PROVIDER"), user("PROVIDER"), user("PROVIDER", false),
      user("PROVIDER"), user("PROVIDER"), user("PROVIDER", true, false),
      prisma.serviceCategory.create({ data: { name: randomUUID() } }),
      prisma.serviceCategory.create({ data: { name: randomUUID() } }),
    ]);
  await prisma.providerSkill.createMany({ data: [first, second, unapproved, pending, unrelated, unverifiedAccount]
    .map(provider => ({
      providerId: provider.id, categoryId: provider === unrelated ? otherCategory.id : category.id,
      verificationStatus: provider === pending ? "PENDING" : "APPROVED",
    })) });

  const quote = { etaMinutes: 20, price: "2500.01", note: "  I can replace the leaking valve.  " };
  const newRequest = overrides => prisma.repairRequest.create({ data: {
    customerId: owner.id, categoryId: category.id, description: "Repair the leaking tap.",
    detailedAddress: "Private fixture address", status: "OPEN", biddingDeadline: new Date(Date.now() + 60000),
    ...overrides,
  } });
  const fetchAs = async (path, actor, input, method) => {
    const headers = { "Content-Type": "application/json" };
    if (actor) {
      headers.Authorization = `Bearer ${jwt.sign({
        id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion,
      }, process.env.JWT_SECRET)}`;
    }
    const response = await fetch(origin + path, {
      headers, ...(input && { method: method ?? "POST", body: JSON.stringify(input) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const post = (request, actor = first, input = quote) =>
    fetchAs(`/api/provider/requests/${request.id}/bids`, actor, input);
  const { getProviderBid, listProviderBids } = await import('../src/services/providerBidReadService.js');
  const { getBooking } = await import('../src/services/bookingService.js');
  const settings = (actor, emergencyAvailable) => updateMyProfile(actor.id, {emergencyAvailable}, actor.tokenVersion);
  const profile = (actor, data) => prisma.providerProfile.update({where:{userId:actor.id},data});
  const emergency = overrides => newRequest({isEmergency:true,emergencyType:'FLOODING',serviceArea:'Islamabad',...overrides});
  const get = async (path, actor=first) => fetchAs('/api/provider'+path,actor);
  const revise = async (row, bid, actor=first, input=quote) => {
    const response=await fetch(origin+'/api/provider/requests/'+row.id+'/bids/'+bid.id,{
      method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt.sign({id:actor.id,role:actor.role,tokenVersion:actor.tokenVersion},process.env.JWT_SECRET)},
      body:JSON.stringify(input),
    });
    return {status:response.status,body:await response.json()};
  };
  await profile(first,{serviceCity:'Islamabad',serviceAreas:['F-7']});
  await profile(second,{serviceCity:'Rawalpindi',serviceAreas:['Saddar'],emergencyAvailable:true});
  const request=await emergency();

  await t.test('additive migration defaults off and settings are independent, boolean and customer-owned',async()=>{
    assert.equal((await prisma.providerProfile.findUniqueOrThrow({where:{userId:first.id}})).emergencyAvailable,false);
    assert.equal((await get('/requests/'+request.id)).status,404);
    await assert.rejects(updateMyProfile(owner.id,{emergencyAvailable:true}),e=>e.status===403);
    for(const bad of ['true',1,null,{}])await assert.rejects(settings(first,bad),e=>e.status===400);
    await assert.rejects(updateMyProfile(first.id,{emergencyAvailable:true,userId:second.id}),e=>e.status===400);
    assert.equal((await fetchAs('/api/profile/me',null,{emergencyAvailable:true},'PATCH')).status,401);
    assert.equal((await fetchAs('/api/profile/me',owner,{emergencyAvailable:true},'PATCH')).status,403);
    const enabled=await fetchAs('/api/profile/me',first,{emergencyAvailable:true},'PATCH');
    assert.equal(enabled.status,200);
    assert.equal(enabled.body.profile.providerProfile.emergencyAvailable,true);
    const saved=await prisma.providerProfile.findUniqueOrThrow({where:{userId:first.id}});
    assert.equal(saved.emergencyAvailable,true);assert.equal(saved.serviceCity,'Islamabad');assert.deepEqual(saved.serviceAreas,['F-7']);
    await assert.rejects(updateMyProfile(first.id,{emergencyAvailable:false},first.tokenVersion+1),e=>[401,403].includes(e.status));
    assert.equal((await get('/requests/'+request.id)).status,200);
  });
  await t.test('same city and approved skill required for discovery/details/bids despite ordinary bypass',async()=>{
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED='false';
    for(const actor of [unapproved,pending,unrelated,unverifiedAccount]){
      await profile(actor,{emergencyAvailable:true,serviceCity:'Islamabad'});
      assert.notEqual((await get('/requests/'+request.id,actor)).status,200);
      assert.notEqual((await post(request,actor)).status,201);
    }
    assert.equal((await get('/requests/'+request.id,second)).status,404);
    assert.equal((await post(request,second)).status,403);
    const ordinary=await newRequest({serviceArea:'Rawalpindi'});
    assert.equal((await post(ordinary,pending)).status,201);
    assert.equal((await get('/requests/'+ordinary.id)).status,200);
    assert.equal((await get('/requests/'+request.id)).status,200);
  });
  await t.test('eligible emergencies precede ordinary requests with deterministic pagination/counts',async()=>{
    const a=await emergency({createdAt:new Date('2020-01-01')});
    const b=await emergency({createdAt:new Date('2020-01-01')});
    await emergency({serviceArea:'Rawalpindi'});
    const normal=await newRequest({createdAt:new Date('2099-01-01')});
    const read=await get('/requests?limit=1&page=1');
    assert.equal(read.status,200);assert.equal(read.body.requests[0].isEmergency,true);
    const ids=[];
    for(let page=1;page<=read.body.pagination.totalPages;page++){
      const result=await get('/requests?limit=1&page='+page);
      assert.equal(result.body.pagination.total,read.body.pagination.total);
      ids.push(result.body.requests[0].id);
    }
    assert.equal(new Set(ids).size,ids.length);
    assert.ok(ids.indexOf(a.id)<ids.indexOf(normal.id));
    assert.ok(ids.indexOf(b.id)<ids.indexOf(normal.id));
    assert.equal(ids.indexOf([a.id,b.id].sort().reverse()[0])+1,ids.indexOf([a.id,b.id].sort()[0]));
  });
  await t.test('emergency ETA is mandatory and validated for submission and revision',async()=>{
    const row=await emergency();
    for(const bad of [undefined,null,0,-1,1.5,'20',2147483648]){
      assert.equal((await post(row,first,{...quote,etaMinutes:bad})).status,400);
    }
    const result=await post(row);assert.equal(result.status,201);assert.equal(result.body.bid.etaMinutes,20);
    const bid=result.body.bid;
    assert.equal((await revise(row,bid,first,{price:quote.price,note:quote.note})).status,400);
    assert.equal((await revise(row,bid,first,{...quote,etaMinutes:35})).status,200);
    const detail=await getProviderBid({userId:first.id,bidId:bid.id});
    assert.equal(detail.bid.etaMinutes,35);assert.equal(detail.bid.request.emergencyType,'FLOODING');
    assert.equal(detail.bid.request.isEmergency,true);
  });
  await t.test('availability off hides discovery/revisions while preserving bids and acceptance/bookings',async()=>{
    const row=await emergency();
    const response=await post(row);assert.equal(response.status,201);
    const bid=response.body.bid;
    await settings(first,false);
    assert.equal((await get('/requests/'+row.id)).status,404);
    assert.equal((await revise(row,bid)).status,403);
    assert.equal((await post(await emergency())).status,403);
    const existing=await getProviderBid({userId:first.id,bidId:bid.id});
    assert.equal(existing.bid.id,bid.id);assert.equal(existing.bid.canViewRequest,false);
    assert.ok((await listProviderBids({userId:first.id})).bids.some(item=>item.id===bid.id));
    await assert.rejects(acceptCustomerBid({userId:foreign.id,requestId:row.id,bidId:bid.id,input:{}}),e=>e.status===404);
    const selected=await acceptCustomerBid({userId:owner.id,requestId:row.id,bidId:bid.id,input:{}});
    assert.equal(selected.job.status,'CONFIRMED');
    const replay=await acceptCustomerBid({userId:owner.id,requestId:row.id,bidId:bid.id,input:{}});
    assert.equal(replay.job.id,selected.job.id);assert.equal(replay.replayed,true);
    const booking=await getBooking({userId:first.id,role:'PROVIDER',bookingId:selected.job.id});
    assert.ok(booking);
    await settings(first,true);
  });
  await t.test('availability withdrawal committed while bid waits on the account lock prevents insertion',async()=>{
    const row=await emergency();let pendingBid;
    await prisma.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT id FROM "User" WHERE id=$1 FOR UPDATE',first.id);
      await tx.providerProfile.update({where:{userId:first.id},data:{emergencyAvailable:false}});
      pendingBid=submitProviderBid({userId:first.id,requestId:row.id,input:quote}).then(value=>({value}),error=>({error}));
      const end=Date.now()+3000;
      let waiting=false;
      do{
        const [row]=await prisma.$queryRawUnsafe("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM \"User\"%FOR SHARE%') AS waiting");
        if(row.waiting){waiting=true;break;}
        await delay(10);
      }while(Date.now()<end);
      assert.equal(waiting,true,'Bid must wait for the locked provider account');
    });
    assert.equal((await pendingBid).error?.status,403);
    assert.equal(await prisma.bid.count({where:{requestId:row.id}}),0);
    await settings(first,true);
  });
  await t.test('city changes, removed skills, closed deadlines and inactive accounts fail emergency matching',async()=>{
    const row=await emergency();
    await profile(first,{serviceCity:'Rawalpindi'});
    assert.equal((await get('/requests/'+row.id)).status,404);assert.equal((await post(row)).status,403);
    await profile(first,{serviceCity:'Islamabad'});
    await prisma.providerSkill.update({where:{providerId_categoryId:{providerId:first.id,categoryId:category.id}},data:{removedAt:new Date()}});
    assert.equal((await get('/requests/'+row.id)).status,404);assert.equal((await post(row)).status,403);
    await prisma.providerSkill.update({where:{providerId_categoryId:{providerId:first.id,categoryId:category.id}},data:{removedAt:null}});
    const expired=await emergency({biddingDeadline:new Date(0)});
    assert.equal((await get('/requests/'+expired.id)).status,404);assert.equal((await post(expired)).status,409);
    const restricted=await prisma.user.create({data:{role:'PROVIDER',fullName:'Emergency restricted fixture',email:randomUUID()+'@example.invalid',phone:randomUUID(),passwordHash:'fixture',isVerified:true,providerModerationState:'RESTRICTED',providerProfile:{create:{isVerified:true,emergencyAvailable:true,serviceCity:'Islamabad',skills:{create:{categoryId:category.id,verificationStatus:'APPROVED'}}}}}});
    assert.equal((await get('/requests/'+row.id,restricted)).status,404);
    assert.equal((await post(row,restricted)).status,403);
  });
  await t.test('emergency acceptance retains strict verification after a skill approval is withdrawn',async()=>{
    const row=await emergency(),response=await post(row);
    assert.equal(response.status,201);
    await prisma.providerSkill.update({where:{providerId_categoryId:{providerId:first.id,categoryId:category.id}},data:{verificationStatus:'PENDING'}});
    await assert.rejects(acceptCustomerBid({userId:owner.id,requestId:row.id,bidId:response.body.bid.id,input:{}}),e=>e.status===409);
    await prisma.providerSkill.update({where:{providerId_categoryId:{providerId:first.id,categoryId:category.id}},data:{verificationStatus:'APPROVED'}});
  });
  await t.test('additive migration preserves existing profile data and initializes all previous accounts off',async()=>{
    const connection=new pg.Client({connectionString:databaseUrl});await connection.connect();
    try{
      await connection.query('BEGIN');
      const schema='emergency_fixture_'+randomUUID().replaceAll('-','');
      await connection.query('CREATE SCHEMA "'+schema+'"');
      await connection.query('SET LOCAL search_path = "'+schema+'", public');
      for(const name of ['ProviderProfile','RepairRequest']){
        await connection.query('CREATE TABLE "'+name+'" (LIKE public."'+name+'" INCLUDING ALL)');
        await connection.query('INSERT INTO "'+name+'" SELECT * FROM public."'+name+'"');
      }
      const before=(await connection.query('SELECT jsonb_agg(to_jsonb(p)-$column$emergencyAvailable$column$ ORDER BY "userId") AS rows FROM "ProviderProfile" p')).rows[0].rows;
      await connection.query('ALTER TABLE "ProviderProfile" DROP COLUMN "emergencyAvailable"');
      await connection.query(await readFile(new URL('../prisma/migrations/20261214010000_emergency_provider_matching/migration.sql',import.meta.url),'utf8'));
      const after=(await connection.query('SELECT jsonb_agg(to_jsonb(p)-$column$emergencyAvailable$column$ ORDER BY "userId") AS rows FROM "ProviderProfile" p')).rows[0].rows;
      assert.deepEqual(after,before);
      assert.equal((await connection.query('SELECT count(*)::int AS n FROM "ProviderProfile" WHERE "emergencyAvailable"')).rows[0].n,0);
    }finally{await connection.query('ROLLBACK');await connection.end();}
  });

  await t.test('all emergency request types retain the configured bidding duration at submission',async()=>{
    const previous=process.env.EMERGENCY_BIDDING_DURATION_MINUTES;
    process.env.EMERGENCY_BIDDING_DURATION_MINUTES='20';
    try{
      for(const emergencyType of ['GAS_LEAK','ELECTRICAL_SPARK','FLOODING']){
        const draft=await fetchAs('/api/repair-requests/drafts',owner,{categoryId:category.id,description:'Emergency fixture',serviceArea:'Islamabad',detailedAddress:'Private fixture address',isEmergency:true,emergencyType});
        assert.equal(draft.status,201);
        const id=draft.body.draft.id;
        await prisma.requestMedia.create({data:{requestId:id,mediaType:'PHOTO',fileUrl:'https://example.invalid/fixture.jpg',stage:'BEFORE'}});
        const result=await fetchAs('/api/repair-requests/'+id+'/submit',owner,{});
        assert.equal(result.status,200);
        assert.equal(result.body.request.biddingDurationMinutes,20);
        assert.equal(+new Date(result.body.request.biddingDeadline)-+new Date(result.body.request.submittedAt),20*60000);
      }
    }finally{if(previous===undefined)delete process.env.EMERGENCY_BIDDING_DURATION_MINUTES;else process.env.EMERGENCY_BIDDING_DURATION_MINUTES=previous;}
  });

});
