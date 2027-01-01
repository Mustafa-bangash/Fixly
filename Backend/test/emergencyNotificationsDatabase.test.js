import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as connect } from '../../Frontend/Fixly-Client/node_modules/socket.io-client/build/esm/index.js';
const databaseUrl = process.env.FIXLY_EMERGENCY_TEST_DATABASE_URL;
test('emergency broadcasts and notifications on disposable PostgreSQL and authenticated sockets', {
  skip: !databaseUrl && 'Requires a migrated disposable fixly_emergency_test database', timeout: 120000,
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_emergency_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = 'false';
  const { prisma } = await import('../src/config/prisma.js');
  const { createApp } = await import('../src/createApp.js');
  const { runEmergencyBroadcastBatch } = await import('../src/services/emergencyBroadcastService.js');
  const { dispatchEmergencyNotifications } = await import('../src/services/emergencyNotificationService.js');
  const { registerCaseNotificationSocket, registerEmergencyNotificationPublisher } = await import('../src/services/caseNotificationSocket.js');
  const { createRepairRequestDraft, submitRepairRequest } = await import('../src/services/repairRequestService.js');
  const { submitProviderBid } = await import('../src/services/providerBidService.js');
  const { acceptCustomerBid } = await import('../src/services/customerBidAcceptanceService.js');
  const server = createApp().listen(0, '127.0.0.1'); await once(server, 'listening');
  const io = new Server(server);
  registerCaseNotificationSocket(io);
  const publish = registerEmergencyNotificationPublisher(io);
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { await new Promise(resolve => io.close(resolve)); await prisma.$disconnect(); });
  const token = user => jwt.sign({ id:user.id, role:user.role, tokenVersion:user.tokenVersion }, process.env.JWT_SECRET);
  async function api(path, user, method='GET', body) {
    const response = await fetch(origin + '/api/emergency-notifications' + path, { method,
      headers: { ...(user && { Authorization:'Bearer '+token(user) }), ...(body !== undefined && {'Content-Type':'application/json'}) },
      ...(body === undefined ? {} : {body:JSON.stringify(body)}) });
    return { status:response.status, cache:response.headers.get('cache-control'), body:await response.json() };
  }
  const user = (role='CUSTOMER', data={}) => prisma.user.create({ data: {
    role, fullName:'Emergency notice fixture', email:randomUUID()+'@example.invalid', phone:randomUUID(),
    passwordHash:'fixture', isVerified:true, ...data,
  } });
  async function fixture() {
    const owner = await user(), foreign = await user();
    const category = await prisma.serviceCategory.create({data:{name:'Fixture '+randomUUID()}});
    const provider = async (profile={}, account={}, skill={}) => user('PROVIDER', {
      ...account, providerProfile:{create:{isVerified:true,emergencyAvailable:true,serviceCity:'Islamabad',serviceAreas:['F-7'],
        ...profile,skills:{create:{categoryId:category.id,verificationStatus:'APPROVED',...skill}}}},
    });
    const first=await provider(),second=await provider();
    const excluded=await Promise.all([
      provider({emergencyAvailable:false}),provider({serviceCity:'Rawalpindi'}),provider({isVerified:false}),
      provider({}, {}, {verificationStatus:'PENDING'}),provider({}, {isVerified:false}),
      provider({}, {providerModerationState:'RESTRICTED'}),provider({}, {}, {removedAt:new Date()}),
    ]);
    return {owner,foreign,category,first,second,excluded};
  }
  async function submit(f, emergency=true) {
    const draft=await createRepairRequestDraft({userId:f.owner.id,categoryId:f.category.id,
      description:'PRIVATE emergency description',serviceArea:'Islamabad',detailedAddress:'PRIVATE customer address',
      locationSource:'MAP_PIN',latitude:33.7,longitude:73.1,isEmergency:emergency,emergencyType:emergency?'FLOODING':null});
    await prisma.requestMedia.create({data:{requestId:draft.id,mediaType:'PHOTO',fileUrl:'https://example.invalid/fixture.jpg',stage:'BEFORE'}});
    return submitRepairRequest({userId:f.owner.id,requestId:draft.id});
  }
  const deliveries = requestId => prisma.emergencyNotificationDelivery.findMany({where:{requestId},orderBy:{createdAt:'asc'}});
  async function drain(client=prisma,batchSize=1) {
    for(let i=0;i<100;i++){ const result=await runEmergencyBroadcastBatch({client,batchSize}); if(result.state==='IDLE')return; }
    throw new Error('Fixture broadcast loop exceeded bound');
  }
  const bid = (f,r) => submitProviderBid({userId:f.first.id,requestId:r.id,input:{price:'1500.00',note:'I can repair the valve.',etaMinutes:25}});
  async function socket(user) {
    const s=connect(origin+'/case-updates',{autoConnect:false,forceNew:true,auth:{token:token(user)},transports:['websocket']});
    t.after(()=>s.disconnect());
    const ready=once(s,'cases:ready');s.connect();await ready;return s;
  }
  async function waitFor(predicate) {
    const end=Date.now()+3000;
    while(Date.now()<end){if(await predicate())return;await delay(10);}
    assert.fail('Expected asynchronous fixture condition');
  }
  await t.test('submission atomically queues emergencies only, idempotent retry and rollback preserve consistency',async()=>{
    const f=await fixture(),ordinary=await submit(f,false),r=await submit(f);
    assert.equal(await prisma.emergencyBroadcastJob.count({where:{requestId:ordinary.id}}),0);
    assert.equal(await prisma.emergencyBroadcastJob.count({where:{requestId:r.id}}),1);
    await Promise.all([submitRepairRequest({userId:f.owner.id,requestId:r.id}),submitRepairRequest({userId:f.owner.id,requestId:r.id})]);
    assert.equal(await prisma.emergencyBroadcastJob.count({where:{requestId:r.id}}),1);
    const raw=await prisma.repairRequest.create({data:{customerId:f.owner.id,categoryId:f.category.id,description:'fixture',status:'DRAFT'}});
    await assert.rejects(prisma.$transaction(async tx=>{
      await tx.repairRequest.update({where:{id:raw.id},data:{isEmergency:true,status:'OPEN',submittedAt:new Date(),biddingDeadline:new Date(Date.now()+60000)}});
      throw new Error('Fixture rollback');
    }));
    assert.equal(await prisma.emergencyBroadcastJob.count({where:{requestId:raw.id}}),0);
    await drain();
  });
  await t.test('bounded shared eligibility, restart cursor recovery and concurrent workers deduplicate',async()=>{
    const f=await fixture(),r=await submit(f);
    const first=await runEmergencyBroadcastBatch({batchSize:1});
    assert.equal(first.issued,1);
    const checkpoint=await prisma.emergencyBroadcastJob.findUniqueOrThrow({where:{requestId:r.id}});
    assert.notEqual(checkpoint.providerCursor,'');assert.equal(checkpoint.state,'PENDING');
    const {PrismaClient}=await import('../src/generated/prisma/client.ts');
    const {PrismaPg}=await import('@prisma/adapter-pg');
    const fresh=new PrismaClient({adapter:new PrismaPg({connectionString:databaseUrl,options:'-c timezone=UTC'})});
    try{await Promise.all([drain(fresh,1),drain(prisma,1)]);}finally{await fresh.$disconnect();}
    const rows=await deliveries(r.id);
    assert.equal(rows.length,2);
    assert.deepEqual(rows.map(row=>row.userId).sort(),[f.first.id,f.second.id].sort());
    assert.equal(await prisma.requestBroadcast.count({where:{requestId:r.id}}),2);
    for(const excluded of f.excluded)assert.equal((await api('',excluded)).status===200?(await api('',excluded)).body.notifications.length:0,0);
    await drain();
    assert.equal((await deliveries(r.id)).length,2);
  });
  await t.test('eligibility withdrawal between pages is suppressed, with no later reminder broadcast',async()=>{
    const f=await fixture(),r=await submit(f);await runEmergencyBroadcastBatch({batchSize:1});
    const [sent]=await deliveries(r.id),remaining=sent.userId===f.first.id?f.second:f.first;
    await prisma.providerProfile.update({where:{userId:remaining.id},data:{emergencyAvailable:false}});
    await drain();
    assert.equal((await deliveries(r.id)).length,1);
    await prisma.providerProfile.update({where:{userId:remaining.id},data:{emergencyAvailable:true}});
    await drain();assert.equal((await deliveries(r.id)).length,1);
  });
  for(const state of ['deadline','CANCELLED','assigned','accepted-bid'])await t.test('broadcast suppression: '+state,async()=>{
    const f=await fixture(),r=await submit(f);
    if(state==='deadline')await prisma.repairRequest.update({where:{id:r.id},data:{biddingDeadline:new Date(0)}});
    else if(state==='accepted-bid'){
      // Model a legacy inconsistency only inside a transaction that is always rolled back.
      // Existing deferred booking constraints stay enabled and no invalid row is committed.
      await assert.rejects(prisma.$transaction(async tx=>{
        await tx.bid.create({data:{requestId:r.id,providerId:f.first.id,price:'1500.00',etaMinutes:20,status:'ACCEPTED'}});
        const result=await runEmergencyBroadcastBatch({client:{$transaction:operation=>operation(tx)}});
        assert.equal(result.state,'SUPPRESSED');
        assert.equal(await tx.requestBroadcast.count({where:{requestId:r.id}}),0);
        throw new Error('Rollback legacy fixture');
      }),/Rollback legacy fixture/);
      await prisma.repairRequest.update({where:{id:r.id},data:{status:'CANCELLED'}});
    }
    else if(state==='assigned'){const quote=await bid(f,r);await acceptCustomerBid({userId:f.owner.id,requestId:r.id,bidId:quote.id,input:{}});}
    else await prisma.repairRequest.update({where:{id:r.id},data:{status:state}});
    await drain();
    assert.equal(await prisma.requestBroadcast.count({where:{requestId:r.id}}),0);
    assert.equal(await prisma.emergencyNotificationDelivery.count({where:{requestId:r.id,eventKind:'REQUEST'}}),0);
  });
  await t.test('deadline is checked after waiting for a provider lock',async()=>{
    const f=await fixture(),r=await submit(f);let running;
    await prisma.repairRequest.update({where:{id:r.id},data:{biddingDeadline:new Date(Date.now()+5000)}});
    await prisma.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT id FROM "User" WHERE id=$1 FOR UPDATE',f.first.id);
      await tx.$queryRawUnsafe('SELECT id FROM "User" WHERE id=$1 FOR UPDATE',f.second.id);
      running=runEmergencyBroadcastBatch().then(value=>({value}),error=>({error}));
      await waitFor(async()=>{
        const [row]=await prisma.$queryRawUnsafe("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM \"User\"%FOR SHARE%') AS waiting");
        return row.waiting;
      });
      await delay(5100);
    }, {timeout:15000});
    assert.equal((await running).error,undefined);await drain();
    assert.equal(await prisma.requestBroadcast.count({where:{requestId:r.id}}),0);
  });
  await t.test('failed broadcast transaction rolls back recipient record, notification and checkpoint',async()=>{
    const f=await fixture(),r=await submit(f);
    const failed=new Proxy(prisma,{get(target,key){if(key==='$transaction')return(fn,options)=>target.$transaction(async tx=>{
      const value=await fn(tx);throw new Error('Fixture failure after '+value.state);
    },options);return target[key];}});
    await assert.rejects(runEmergencyBroadcastBatch({client:failed,batchSize:1}));
    assert.equal((await deliveries(r.id)).length,0);
    assert.equal(await prisma.requestBroadcast.count({where:{requestId:r.id}}),0);
    assert.equal((await prisma.emergencyBroadcastJob.findUniqueOrThrow({where:{requestId:r.id}})).providerCursor,'');
    await drain();assert.equal((await deliveries(r.id)).length,2);
  });
  await t.test('bid notification is atomic, revisions only use lifecycle delivery, acceptance retries create one provider notice',async()=>{
    const f=await fixture(),r=await submit(f),quote=await bid(f,r);
    assert.equal(await prisma.emergencyNotificationDelivery.count({where:{requestId:r.id,eventKind:'BID',userId:f.owner.id}}),1);
    await submitProviderBid({userId:f.first.id,requestId:r.id,bidId:quote.id,input:{price:'1600.00',note:'I can repair the valve.',etaMinutes:30}});
    assert.equal(await prisma.emergencyNotificationDelivery.count({where:{requestId:r.id,eventKind:'BID'}}),1);
    const { listLifecycle, readAlerts } = await import('../src/services/customerAlertService.js');
    const actor = { userId: f.owner.id, role: 'CUSTOMER', session: { tokenVersion: f.owner.tokenVersion } };
    assert.deepEqual((await listLifecycle(actor, {})).notifications.map(n => n.eventKind), ['OFFER_REVISED']);
    await readAlerts(actor);
    assert.equal((await api('', f.owner)).body.unreadCount, 0);
    const selected=await acceptCustomerBid({userId:f.owner.id,requestId:r.id,bidId:quote.id,input:{}});
    await acceptCustomerBid({userId:f.owner.id,requestId:r.id,bidId:quote.id,input:{}});
    const rows=await prisma.emergencyNotificationDelivery.findMany({where:{requestId:r.id,eventKind:'ACCEPTED'}});
    assert.equal(rows.length,1);assert.equal(rows[0].userId,f.first.id);assert.equal(rows[0].bookingId,selected.job.id);
    const notice=await api('/'+rows[0].notificationId,f.first);
    assert.equal(notice.body.notification.target.view,'PROVIDER_BOOKING');
    assert.equal(notice.body.notification.target.id,selected.job.id);
    const raw=await prisma.repairRequest.create({data:{customerId:f.owner.id,categoryId:f.category.id,description:'fixture',status:'OPEN',isEmergency:true,biddingDeadline:new Date(Date.now()+60000)}});
    await assert.rejects(prisma.$transaction(async tx=>{
      await tx.bid.create({data:{requestId:raw.id,providerId:f.second.id,price:'10.00',etaMinutes:10,status:'PENDING'}});
      throw new Error('Fixture bid rollback');
    }));
    assert.equal((await deliveries(raw.id)).length,0);
  });

  await t.test('concurrent bids/selection produce exactly one alert per committed event and reading offers never selects',async()=>{
    const f=await fixture(),r=await submit(f);
    const attempted=await Promise.allSettled([bid(f,r),bid(f,r)]);
    assert.equal(attempted.filter(x=>x.status==='fulfilled').length,1);
    const first=attempted.find(x=>x.status==='fulfilled').value;
    const second=await submitProviderBid({userId:f.second.id,requestId:r.id,input:{price:'1700.00',note:'I can repair the valve.',etaMinutes:20}});
    const read=await api('?limit=1',f.owner);
    assert.equal(read.body.pagination.total,2);assert.equal(read.body.unreadCount,2);
    await api('/'+read.body.notifications[0].id+'/read',f.owner,'POST',{});
    assert.equal((await api('?page=2&limit=1',f.owner)).body.unreadCount,1);
    assert.equal(await prisma.job.count({where:{requestId:r.id}}),0);
    const selected=await Promise.allSettled([first,second].map(quote=>acceptCustomerBid({userId:f.owner.id,requestId:r.id,bidId:quote.id,input:{}})));
    assert.equal(selected.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(await prisma.emergencyNotificationDelivery.count({where:{requestId:r.id,eventKind:'BID'}}),2);
    assert.equal(await prisma.emergencyNotificationDelivery.count({where:{requestId:r.id,eventKind:'ACCEPTED'}}),1);
    await drain();
  });
  await t.test('owned counts/read acknowledgements/page filters are consistent and essential notices are preserved',async()=>{
    const f=await fixture(),r=await submit(f);await drain();
    const essential=await prisma.notification.create({data:{userId:f.first.id,type:'STATUS_CHANGE',payload:{essential:true}}});
    const read=await api('?page=1&limit=1',f.first);
    assert.equal(read.status,200);assert.equal(read.cache,'private, no-store');assert.equal(read.body.unreadCount,1);
    const notice=read.body.notifications[0];
    for(const secret of ['PRIVATE','detailedAddress','latitude','longitude','email','phone'])assert.equal(JSON.stringify(read.body).includes(secret),false);
    assert.equal((await api('')).status,401);
    assert.equal((await api('/'+notice.id,f.foreign)).status,404);
    assert.equal((await api('/'+notice.id+'/read',f.foreign,'POST',{})).status,404);
    assert.equal((await api('/'+essential.id+'/read',f.first,'POST',{})).status,404);
    assert.equal((await api('/'+notice.id+'/read',f.first,'POST',{userId:f.foreign.id})).status,400);
    assert.equal((await api('?customerId='+f.foreign.id,f.first)).status,400);
    for(let i=0;i<2;i++)assert.equal((await api('/'+notice.id+'/read',f.first,'POST',{})).status,200);
    assert.equal((await api('',f.first)).body.unreadCount,0);
    assert.equal((await api('?state=UNREAD',f.first)).body.pagination.total,0);
    assert.equal((await api('?state=READ&page=2&limit=1',f.first)).body.notifications.length,0);
    assert.equal((await prisma.notification.findUniqueOrThrow({where:{id:essential.id}})).isRead,false);
    assert.equal(await prisma.bid.count({where:{requestId:r.id}}),0);
    assert.equal(await prisma.job.count({where:{requestId:r.id}}),0);
    await prisma.repairRequest.update({where:{id:r.id},data:{biddingDeadline:new Date(0)}});
    const stale=await api('/'+notice.id,f.first);
    assert.equal(stale.body.notification.available,false);assert.equal(stale.body.notification.target,null);
    assert.match(stale.body.notification.message,/expired|unavailable/);
  });
  await t.test('durable invalidation claims recover after restart, concurrent dispatch and read revisions',async()=>{
    const f=await fixture(),r=await submit(f);await drain();
    // Hold previous fixtures out of this bounded dispatcher test.
    await prisma.emergencyNotificationDelivery.updateMany({where:{requestId:{not:r.id}},data:{dispatchedAt:new Date()}});
    let attempts=0;
    await dispatchEmergencyNotifications(async()=>{attempts++;throw new Error('Fixture transport failure');});
    assert.equal(attempts,2);
    await prisma.emergencyNotificationDelivery.updateMany({where:{requestId:r.id},data:{availableAt:new Date(0)}});
    const sent=[];
    await Promise.all([dispatchEmergencyNotifications(async row=>sent.push(row.notificationId)),dispatchEmergencyNotifications(async row=>sent.push(row.notificationId))]);
    assert.equal(sent.length,2);assert.equal(new Set(sent).size,2);
    const [row]=await deliveries(r.id);
    await api('/'+row.notificationId+'/read',{...f.first,id:row.userId},'POST',{});
    await dispatchEmergencyNotifications(async()=>{});
    assert.ok((await prisma.emergencyNotificationDelivery.findUniqueOrThrow({where:{notificationId:row.notificationId}})).dispatchedAt);
    assert.equal((await deliveries(r.id)).length,2);
    await prisma.emergencyNotificationDelivery.updateMany({where:{requestId:r.id,revision:0},data:{dispatchedAt:null,availableAt:new Date(0)}});
    await prisma.repairRequest.update({where:{id:r.id},data:{biddingDeadline:new Date(0)}});
    await dispatchEmergencyNotifications(async()=>assert.fail('Expired broadcast must not emit'));
  });

  await t.test('a read committed during an in-flight publish cannot lose its count invalidation',async()=>{
    const f=await fixture(),r=await submit(f);await drain();
    const [chosen]=await deliveries(r.id);
    await prisma.emergencyNotificationDelivery.updateMany({where:{notificationId:{not:chosen.notificationId}},data:{dispatchedAt:new Date()}});
    const actor=chosen.userId===f.first.id?f.first:f.second;
    await dispatchEmergencyNotifications(async row=>{
      assert.equal(row.notificationId,chosen.notificationId);
      assert.equal((await api('/'+row.notificationId+'/read',actor,'POST',{})).status,200);
    });
    const after=await prisma.emergencyNotificationDelivery.findUniqueOrThrow({where:{notificationId:chosen.notificationId}});
    assert.equal(after.revision,1);assert.equal(after.dispatchedAt,null);
    let count=0;await dispatchEmergencyNotifications(async()=>{count++;});
    assert.equal(count,1);assert.equal((await api('',actor)).body.unreadCount,0);
  });
  await t.test('authenticated recipient-only sockets deliver empty invalidations after commit and reconnect REST recovers',async()=>{
    const f=await fixture(),target=await socket(f.first),foreign=await socket(f.foreign);
    const targetEvents=[],foreignEvents=[];
    target.on('emergencies:changed',data=>targetEvents.push(data));foreign.on('emergencies:changed',data=>foreignEvents.push(data));
    const r=await submit(f);assert.equal(targetEvents.length,0);await drain();
    await prisma.emergencyNotificationDelivery.updateMany({where:{requestId:{not:r.id}},data:{dispatchedAt:new Date()}});
    await dispatchEmergencyNotifications(publish);
    await waitFor(()=>targetEvents.length===1);
    assert.deepEqual(targetEvents,[{}]);assert.equal(foreignEvents.length,0);
    const data=await api('',f.first);assert.equal(data.body.unreadCount,1);
    target.disconnect();const ready=once(target,'cases:ready');target.connect();await ready;
    assert.equal((await api('',f.first)).body.unreadCount,1);
    const id=data.body.notifications[0].id;
    await api('/'+id+'/read',f.first,'POST',{});
    await dispatchEmergencyNotifications(publish);await waitFor(()=>targetEvents.length===2);
    assert.equal((await api('',f.first)).body.unreadCount,0);
    await prisma.user.update({where:{id:f.first.id},data:{tokenVersion:{increment:1}}});
    await prisma.emergencyNotificationDelivery.update({where:{notificationId:id},data:{dispatchedAt:null,availableAt:new Date(0)}});
    const disconnected=once(target,'disconnect');await dispatchEmergencyNotifications(publish);await disconnected;
    assert.equal(targetEvents.length,2);assert.equal(foreignEvents.length,0);
  });

  await t.test('uncommitted bid alerts cannot emit; committed bid and acceptance alerts reach only their recipients',async()=>{
    const f=await fixture(),ownerSocket=await socket(f.owner),providerSocket=await socket(f.first);
    const ownerEvents=[],providerEvents=[];
    ownerSocket.on('emergencies:changed',data=>ownerEvents.push(data));
    providerSocket.on('emergencies:changed',data=>providerEvents.push(data));
    const r=await submit(f);
    await prisma.emergencyNotificationDelivery.updateMany({data:{dispatchedAt:new Date()}});
    await assert.rejects(prisma.$transaction(async tx=>{
      await tx.bid.create({data:{requestId:r.id,providerId:f.second.id,price:'1500.00',note:'Fixture',etaMinutes:20,status:'PENDING'}});
      await dispatchEmergencyNotifications(publish);
      assert.equal(ownerEvents.length,0);throw new Error('Fixture rollback before commit');
    }));
    assert.equal((await deliveries(r.id)).length,0);
    const quote=await bid(f,r);await dispatchEmergencyNotifications(publish);
    await waitFor(()=>ownerEvents.length===1);
    assert.equal(providerEvents.length,0);assert.deepEqual(ownerEvents,[{}]);
    await acceptCustomerBid({userId:f.owner.id,requestId:r.id,bidId:quote.id,input:{}});
    await dispatchEmergencyNotifications(publish);
    await waitFor(()=>providerEvents.length===1);
    assert.equal(ownerEvents.length,1);assert.deepEqual(providerEvents,[{}]);
    await drain();
  });
  await t.test('additive migration leaves legacy notifications and broadcasts intact without backfill',async()=>{
    const db=new pg.Client({connectionString:databaseUrl});await db.connect();
    try{
      await db.query('BEGIN');
      const schema='emergency_notice_fixture_'+randomUUID().replaceAll('-','');
      await db.query('CREATE SCHEMA "'+schema+'"');await db.query('SET LOCAL search_path = "'+schema+'", public');
      for(const table of ['User','RepairRequest','Bid','Job','Notification','RequestBroadcast']){
        await db.query('CREATE TABLE "'+table+'" (LIKE public."'+table+'" INCLUDING ALL)');
        await db.query('INSERT INTO "'+table+'" SELECT * FROM public."'+table+'"');
      }
      const before=(await db.query('SELECT jsonb_agg(to_jsonb(n) ORDER BY id) AS rows FROM "Notification" n')).rows[0].rows;
      const broadcasts=(await db.query('SELECT jsonb_agg(to_jsonb(b) ORDER BY id) AS rows FROM "RequestBroadcast" b')).rows[0].rows;
      await db.query(await readFile(new URL('../prisma/migrations/20261214020000_emergency_broadcasting_notifications/migration.sql',import.meta.url),'utf8'));
      assert.deepEqual((await db.query('SELECT jsonb_agg(to_jsonb(n) ORDER BY id) AS rows FROM "Notification" n')).rows[0].rows,before);
      assert.deepEqual((await db.query('SELECT jsonb_agg(to_jsonb(b) ORDER BY id) AS rows FROM "RequestBroadcast" b')).rows[0].rows,broadcasts);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmergencyBroadcastJob"')).rows[0].n,0);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM "EmergencyNotificationDelivery"')).rows[0].n,0);
    }finally{await db.query('ROLLBACK');await db.end();}
  });

  const { runEmergencyDeadlineBatch: close } = await import('../src/services/emergencyDeadlineService.js');
  const { getMyRepairRequest, listMyRepairRequests, cancelRepairRequest } = await import('../src/services/repairRequestService.js');
  const { listBookings, getBooking } = await import('../src/services/bookingService.js');
  const expire = r => prisma.repairRequest.update({ where: { id: r.id }, data: { biddingDeadline: new Date(0) } });
  const owned = (f,r) => ({ userId: f.owner.id, requestId: r.id });
  const feedback = async (f,r) => (await getMyRepairRequest(owned(f,r))).request.emergencyFeedback;
  const state = async r => (await prisma.repairRequest.findUniqueOrThrow({where:{id:r.id}})).status;

  await t.test('completed empty broadcast, later discovery, bounded expiry and durable customer alerts', async () => {
    while (await close()) { /* drain expired fixtures from earlier cases */ }
    const f = await fixture();
    await prisma.providerProfile.updateMany({where:{userId:{in:[f.first.id,f.second.id]}},data:{emergencyAvailable:false}});
    const a = await submit(f), b = await submit(f), ordinary = await submit(f,false);
    assert.equal(await feedback(f,a), 'MATCHING');
    await drain(prisma,100);
    assert.equal(await feedback(f,a), 'NO_INITIAL_MATCH');
    await prisma.providerProfile.update({where:{userId:f.first.id},data:{emergencyAvailable:true}});
    const later = await submit(f);
    await bid(f,a);
    assert.equal(await feedback(f,a), 'BIDDING');
    await Promise.all([expire(a),expire(b),expire(ordinary)]);
    assert.equal(await close({batchSize:1}),1);
    const {PrismaClient}=await import('../src/generated/prisma/client.ts');
    const {PrismaPg}=await import('@prisma/adapter-pg');
    const fresh=new PrismaClient({adapter:new PrismaPg({connectionString:databaseUrl,options:'-c timezone=UTC'})});
    try {
      assert.equal(await close({client:fresh}),1);
      assert.equal(await close({client:fresh}),0);
    } finally { await fresh.$disconnect(); }
    assert.equal(await state(ordinary),'OPEN');
    assert.equal(await state(later),'OPEN');
    assert.equal(await feedback(f,a),'REVIEW_BIDS');
    assert.equal(await feedback(f,b),'NO_BIDS');
    await expire(later);
    await Promise.all([close(),close()]);
    for (const r of [b,later]) {
      assert.equal(await state(r),'BIDDING_CLOSED');
      const notices=(await deliveries(r.id)).filter(row=>row.eventKind==='NO_BIDS');
      assert.equal(notices.length,1);
      const path='/'+notices[0].notificationId;
      assert.equal((await api(path,f.foreign)).status,404);
      assert.equal((await api(path,f.owner)).body.notification.target.id,r.id);
    }
    await cancelRepairRequest(owned(f,b));
    assert.equal(await state(b),'CANCELLED');
  });

  await t.test('withdrawn quotes survive closure and failed alert writes roll back the entire batch', async () => {
    const f=await fixture(), r=await submit(f), quote=await bid(f,r);
    await prisma.bid.update({where:{id:quote.id},data:{status:'WITHDRAWN'}});
    await expire(r);
    const failing=prisma.$extends({query:{emergencyNotificationDelivery:{
      createMany() { throw new Error('fixture delivery failure'); },
    }}});
    const before=await prisma.notification.count({where:{userId:f.owner.id}});
    await assert.rejects(close({client:failing}),/fixture delivery failure/);
    assert.equal(await state(r),'OPEN');
    assert.equal(await prisma.notification.count({where:{userId:f.owner.id}}),before);
    await close();
    const {requests}=await listMyRepairRequests({userId:f.owner.id});
    assert.equal(requests[0].emergencyFeedback,'NO_BIDS');
    assert.equal(requests[0].canCancel,true);
    assert.equal((await prisma.bid.findUniqueOrThrow({where:{id:quote.id}})).status,'WITHDRAWN');
    assert.equal((await deliveries(r.id)).filter(row=>row.eventKind==='NO_BIDS').length,1);
  });

  await t.test('selection after closure preserves the quote only for booking participants', async () => {
    const f=await fixture(), r=await submit(f), quote=await bid(f,r);
    await expire(r);
    await close();
    assert.equal(await state(r),'BIDDING_CLOSED');
    assert.equal((await deliveries(r.id)).some(row=>row.eventKind==='NO_BIDS'),false);
    const {job}=await acceptCustomerBid({...owned(f,r),bidId:quote.id,input:{}});
    for (const actor of [f.owner,f.first]) {
      const scope={userId:actor.id,role:actor.role};
      const {bookings}=await listBookings(scope);
      const {booking}=await getBooking({...scope,bookingId:job.id});
      for (const item of [bookings[0],booking]) {
        assert.equal(item.request.isEmergency,true);
        assert.equal(item.request.emergencyType,'FLOODING');
        assert.equal(item.acceptedBid.etaMinutes,25);
      }
    }
    for (const actor of [f.foreign,f.second]) {
      const scope={userId:actor.id,role:actor.role};
      assert.deepEqual((await listBookings(scope)).bookings,[]);
      await assert.rejects(getBooking({...scope,bookingId:job.id}),/Booking not found/);
    }
  });

  await t.test('deadline processing cannot overwrite cancellation or acceptance', async () => {
    const f=await fixture(), r=await submit(f), quote=await bid(f,r);
    await expire(r);
    const [cancel,accept,worker]=await Promise.allSettled([
      cancelRepairRequest(owned(f,r)),
      acceptCustomerBid({...owned(f,r),bidId:quote.id,input:{}}),
      close(),
    ]);
    assert.equal(worker.status,'fulfilled');
    assert.equal([cancel,accept].filter(result=>result.status==='fulfilled').length,1);
    const booked=accept.status==='fulfilled';
    assert.equal(await state(r),booked?'CONFIRMED':'CANCELLED');
    assert.equal(await prisma.job.count({where:{requestId:r.id}}),Number(booked));
    assert.equal((await deliveries(r.id)).some(row=>row.eventKind==='NO_BIDS'),false);
  });
});
