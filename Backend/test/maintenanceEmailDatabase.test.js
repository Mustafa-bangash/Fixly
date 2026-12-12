import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import test from 'node:test';
import { DAY } from '../src/services/maintenanceEmailPolicy.js';
import jwt from 'jsonwebtoken';
import { addDays, businessStart, dateOnly } from '../src/services/maintenancePolicy.js';

const databaseUrl = process.env.FIXLY_MAINTENANCE_TEST_DATABASE_URL;
test('maintenance email delivery on disposable PostgreSQL with mocked Brevo', {
  skip: !databaseUrl && 'Requires migrated disposable fixly_maintenance_test database', timeout: 120000,
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_maintenance_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import('../src/config/prisma.js');
  const { runMaintenanceEmailBatch } = await import('../src/services/maintenanceEmailService.js');
  const { unsubscribeMaintenanceEmail } = await import('../src/services/maintenanceUnsubscribeService.js');
  const { unsubscribeToken } = await import('../src/services/maintenanceEmailPolicy.js');
  const { postBrevoEmail } = await import('../src/services/emailService.js');
  const { runMaintenanceBatch } = await import('../src/services/maintenanceReminderEngine.js');
  const { createApp } = await import('../src/createApp.js');
  // Retained fixtures from earlier runs cannot enlarge this run's candidate pages.
  await prisma.user.updateMany({ where: { role: 'CUSTOMER', fullName: 'Reminder fixture' }, data: { customerRestricted: true } });
  let customerIds = [];
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await prisma.$disconnect(); });
  const api = async (path, user, method = 'GET', input) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/customer/maintenance-reminders${path}`, {
      method, headers: { ...(user && { Authorization: `Bearer ${jwt.sign({ id: user.id, role: user.role, tokenVersion: user.tokenVersion }, process.env.JWT_SECRET)}` }),
        ...(input !== undefined && { 'Content-Type': 'application/json' }) },
      ...(input !== undefined && { body: JSON.stringify(input) }),
    });
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  };
  const user = async (role = 'CUSTOMER', extra = {}) => {
    const created = await prisma.user.create({ data: { role, email: `${randomUUID()}@example.invalid`,
    fullName: 'Reminder fixture', phone: randomUUID(), passwordHash: 'fixture', isVerified: true, createdAt: new Date('2000-01-01'),
    ...(role === 'PROVIDER' && { providerProfile: { create: {} } }), ...extra } });
    if (role === 'CUSTOMER') customerIds.push(created.id);
    return created;
  };
  const provider = await user('PROVIDER');
  const category = () => prisma.serviceCategory.create({ data: { name: randomUUID() } });
  const at = day => new Date(+businessStart(day) + 12 * 3600000);
  const configure = (source, target = source, extra = {}) => prisma.maintenanceRule.create({ data: {
    kind: 'DIRECT', name: 'Fixture only', active: true, sourceCategoryId: source.id, targetCategoryId: target.id,
    intervalDays: 10, startsOn: dateOnly('2026-01-01'), historicalFrom: dateOnly('2020-01-01'), ...extra,
  } });
  const seasonal = (target, extra = {}) => configure(target, target, { kind: 'SEASONAL', sourceCategoryId: null,
    intervalDays: null, historicalFrom: null, seasonStartMonth: 6, seasonStartDay: 1, seasonEndMonth: 8, seasonEndDay: 31, ...extra });
  async function booking(customer, service, day, outcome = 'RESOLVED', status = 'COMPLETED') {
    return prisma.$transaction(async tx => {
      const request = await tx.repairRequest.create({ data: { customerId: customer.id, categoryId: service.categoryId ?? service.id,
        ...(service.categoryId && { subcategoryId: service.id }), description: 'Private fixture', detailedAddress: 'Private fixture address',
        serviceArea: 'Islamabad', biddingDeadline: at(day), status: status === 'DISPUTED' ? 'IN_PROGRESS' : status } });
      const bid = await tx.bid.create({ data: { requestId: request.id, providerId: provider.id, status: 'ACCEPTED', price: 1000 } });
      return tx.job.create({ data: { requestId: request.id, acceptedBidId: bid.id, customerId: customer.id, providerId: provider.id,
        status, confirmedAt: at(addDays(day, -1)), startedAt: outcome ? at(day) : null,
        completedAt: status === 'COMPLETED' ? at(day) : null, serviceOutcome: outcome,
        outcomeReportedAt: outcome ? at(day) : null } });
    });
  }
  const reset = () => prisma.maintenanceEngineState.update({ where: { id: 'daily' }, data: { activeDay: null, lastCompletedDay: null, ruleCursor: '', customerCursor: null } });
  async function sweep(day, restart = true, batchSize = 10, instant = at(day)) {
    if (restart) await reset();
    for (let attempt = 0; attempt < 500; attempt++) {
      const result = await runMaintenanceBatch({ now: instant, batchSize });
      if (['COMPLETE', 'IDLE'].includes(result.state)) return;
    }
    throw new Error('Fixture exceeded bounded sweep count');
  }
  const cycles = customer => prisma.maintenanceCycle.findMany({ where: { customerId: customer.id }, include: { deliveries: true }, orderBy: { issuedAt: 'asc' } });
  const disableRules = async () => {
    await prisma.maintenanceRule.updateMany({ data: { active: false } });
    await prisma.user.updateMany({ where: { id: { in: customerIds } }, data: { customerRestricted: true } });
    customerIds = [];
  };
  const enable = async (customer, kinds, email = false) => {
    const result = await api('/preferences', customer, 'PATCH', { preferences: Object.fromEntries(kinds.map(kind => [kind,
      { inApp: true, ...(email && { email: true, emailConsent: true }) }])) });
    assert.equal(result.status, 200);
  };

  const secret = randomUUID() + randomUUID();
  const config = { enabled: true, limit: 50, reserve: 250, folderId: 123, key: secret,
    clientOrigin: 'https://fixly.example', apiOrigin: 'https://api.fixly.example' };
  process.env.BREVO_SENDER_EMAIL = 'sender@example.invalid';
  process.env.BREVO_API_KEY = 'fake-key-never-real';
  process.env.MAINTENANCE_UNSUBSCRIBE_SECRET = secret;
  const now = at('2027-06-01');
  let calls, credits, mode, sequence = Math.max((await prisma.maintenanceEmailDispatch.aggregate({_max:{listId:true}}))._max.listId ?? 0, (await prisma.maintenanceEmailDispatch.aggregate({_max:{campaignId:true}}))._max.campaignId ?? 0), recipients, reports, campaigns;
  const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const mockBrevo = async (path, options = {}) => {
    calls.push({ path, ...options });
    if (path === '/account') return mode === 'quota-error' ? json({},503) : json({ plan: [{ type: 'free', creditsType: 'sendLimit', credits }] });
    if (path === '/contacts/lists') return json({ id: ++sequence }, 201);
    if (path === '/contacts') { recipients.set(options.body.listIds[0], options.body.email); return json({}, 201); }
    if (/^\/contacts\/lists\/\d+\/contacts/.test(path)) {
      const id = Number(path.split('/')[3]);
      return json({ count: 1, contacts: [{ email: recipients.get(id), emailBlacklisted: mode === 'blacklisted' }] });
    }
    if (path === '/emailCampaigns') { const id=++sequence; campaigns.set(id,options.body.recipients.listIds); return json({id},201); }
    if (path.endsWith('/sendNow')) {
      if (mode === 'timeout') throw new Error('private provider body should never be logged');
      if (mode === '429') return json({},429);
      if (mode === '503') return json({},503);
      if (mode === '403') return json({},403);
      return json({},204);
    }
    if (path.startsWith('/emailCampaigns/')) return json(reports ?? { status: 'draft', recipients: { lists: campaigns.get(Number(path.split('/')[2].split('?')[0])), segments: [] }, statistics: { globalStats: {} } });
    throw new Error('Unexpected mocked endpoint');
  };
  async function fresh(kind = 'DIRECT') {
    await disableRules();
    await prisma.maintenanceDelivery.updateMany({where:{emailState:'PREPARED'},data:{emailState:'CANCELLED'}});
    await prisma.maintenanceEmailDispatch.updateMany({ where: { state: 'READY' }, data: { state: 'CANCELLED' } });
    await prisma.emailUsage.deleteMany();
    await prisma.emailQuotaSafety.update({ where: { id: 'brevo' }, data: { safeAfter: new Date('2000-01-01') } });
    calls = []; credits = 300; mode = 'ok'; recipients = new Map(); reports = null; campaigns = new Map();
    const customer = await user(), cat = await category();
    const rule = kind === 'SEASONAL' ? await seasonal(cat) : await configure(cat, cat, { kind });
    if (kind !== 'SEASONAL') await booking(customer, cat, '2027-05-01');
    await enable(customer, [kind], true); await sweep('2027-06-01');
    const delivery = (await cycles(customer))[0].deliveries[0];
    return { customer, cat, rule, delivery };
  }
  async function run(instant = now) { return runMaintenanceEmailBatch({ now: instant, config, request: mockBrevo }); }
  const dispatch = delivery => prisma.maintenanceEmailDispatch.findUniqueOrThrow({ where: { deliveryId: delivery.id } });
  async function prepare() { for (let i = 0; i < 3; i++) assert.equal((await run()).state,'PROCESSED'); }

  await t.test('disabled worker makes no calls or dispatch records', async () => {
    const { delivery } = await fresh();
    assert.equal((await runMaintenanceEmailBatch({ config: { ...config, enabled: false }, request: mockBrevo })).state, 'DISABLED');
    assert.equal(await prisma.maintenanceEmailDispatch.count({ where: { deliveryId: delivery.id } }), 0);
    assert.equal(calls.length,0);
  });
  for (const kind of ['DIRECT','RELATED','SEASONAL']) await t.test(kind + ' consented email uses marketing API, safe links and acceptance separate from delivery', async () => {
    const { delivery, customer } = await fresh(kind);
    await prepare(); await run();
    const row = await dispatch(delivery);
    assert.equal(row.state,'ACCEPTED'); assert.equal(row.sendAttempts,1);
    assert.equal(row.deliveredAt,null); assert.ok(row.acceptedAt);
    const campaign = calls.find(c => c.path === '/emailCampaigns').body;
    assert.equal(calls.some(c => c.path.startsWith('/smtp')),false);
    assert.match(campaign.htmlContent,/https:\/\/fixly.example\/repair-requests\/new\?categoryId=/);
    assert.match(campaign.htmlContent,/Unsubscribe from this type/);
    assert.match(campaign.htmlContent,/\{\{ unsubscribe \}\}/);
    if (kind !== 'DIRECT') assert.match(campaign.subject,/Optional promotion/);
    assert.deepEqual(calls.find(c=>c.path==='/contacts').body,{ email:customer.email,listIds:[row.listId],updateEnabled:true });
    assert.equal((await prisma.emailUsage.findFirstOrThrow({ where:{dispatchId:row.id} })).state,'ACCEPTED');
    reports = { status:'sent',statistics:{globalStats:{delivered:1}} };
    await run(new Date(+now + 16 * 60000));
    assert.equal((await dispatch(delivery)).state,'DELIVERED');
    const before = calls.filter(c=>c.path.endsWith('/sendNow')).length;
    await run(new Date(+now + 32 * 60000));
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,before);
  });
  await t.test('quota cap, shared essential usage and unavailable provider quota defer without touching in-app notices', async () => {
    const { delivery } = await fresh();
    await prepare();
    const notifyBefore = await prisma.notification.findUniqueOrThrow({where:{id:delivery.notificationId}});
    assert.equal((await runMaintenanceEmailBatch({now,config:{...config,limit:0},request:mockBrevo})).state,'DEFERRED');
    assert.equal(calls.some(c=>c.path.endsWith('/sendNow')),false);
    await prisma.emailUsage.create({data:{kind:'ESSENTIAL',units:50,createdAt:now}});
    assert.equal((await run(new Date(+now + 16*60000))).state,'DEFERRED');
    await prisma.emailUsage.deleteMany(); credits = 250;
    assert.equal((await run(new Date(+now + 32*60000))).state,'DEFERRED');
    credits = 300; mode = 'quota-error';
    assert.equal((await run(new Date(+now + 48*60000))).state,'DEFERRED');
    assert.deepEqual(await prisma.notification.findUniqueOrThrow({where:{id:delivery.notificationId}}),notifyBefore);
    mode='ok';
    await prisma.emailQuotaSafety.update({where:{id:'brevo'},data:{safeAfter:new Date(+now+2*DAY)}});
    assert.equal((await run(new Date(+now + 64*60000))).state,'DEFERRED');
  });
  await t.test('at most three rate-limited send attempts with bounded persisted backoff', async () => {
    const { delivery } = await fresh(); await prepare(); mode='429';
    await run(); let row = await dispatch(delivery);
    assert.equal(row.attempts,1); assert.equal(row.state,'READY');
    await run(new Date(+now + 59000));
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
    await run(new Date(+now+60000));
    row=await dispatch(delivery); assert.equal(row.sendAttempts,2);
    await run(new Date(+now+180000));
    row=await dispatch(delivery); assert.equal(row.state,'FAILED'); assert.equal(row.sendAttempts,3);
    await run(new Date(+now+3600000));
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,3);
  });
  for (const failure of ['timeout','503']) await t.test('ambiguous '+failure+' is held, never blindly resent; restart recovers in-flight state', async () => {
    const {delivery}=await fresh(); await prepare(); mode=failure; await run();
    assert.equal((await dispatch(delivery)).state,'UNKNOWN');
    for(let i=1;i<=3;i++) await run(new Date(+now+i*DAY));
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
    const row=await dispatch(delivery);
    await prisma.maintenanceEmailDispatch.update({where:{id:row.id},data:{state:'IN_FLIGHT',leaseUntil:new Date(+now-1)}});
    await run();
    assert.equal((await dispatch(delivery)).state,'UNKNOWN');
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
  });
  await t.test('an ambiguous send can be reconciled as delivered without dispatching again', async () => {
    const {delivery}=await fresh();await prepare();mode='timeout';await run();
    const row=await dispatch(delivery);
    // Other retained ambiguous fixtures are deliberately held out of this report check.
    await prisma.maintenanceEmailDispatch.updateMany({where:{id:{not:row.id},state:{in:['UNKNOWN','ACCEPTED']}},data:{notBefore:new Date('2099-01-01')}});
    reports={status:'sent',statistics:{globalStats:{delivered:1}}};
    await run(new Date(+now+16*60000));
    assert.equal((await dispatch(delivery)).state,'DELIVERED');
    assert.equal((await prisma.emailUsage.findFirstOrThrow({where:{dispatchId:row.id}})).state,'ACCEPTED');
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
  });
  await t.test('concurrent workers do not duplicate dispatch', async () => {
    const {delivery}=await fresh(); await prepare();
    await Promise.all([run(),run(),run()]);
    assert.equal((await dispatch(delivery)).state,'ACCEPTED');
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
    assert.equal(await prisma.emailUsage.count({where:{dispatchId:(await dispatch(delivery)).id}}),1);
  });
  await t.test('direct maintenance is selected before promotions', async () => {
    await fresh('RELATED');
    const customer=await user(),cat=await category();
    await configure(cat); await booking(customer,cat,'2027-05-01'); await enable(customer,['DIRECT'],true); await sweep('2027-06-01');
    await run();
    const first=await prisma.maintenanceEmailDispatch.findFirstOrThrow({where:{listId:{not:null},state:'READY'},include:{delivery:{include:{cycle:true}}}});
    assert.equal(first.delivery.cycle.kind,'DIRECT');
  });
  for (const reason of ['consent','dismissal','booking','catalog','rule','account','expired','blacklisted','newer']) await t.test('pre-dispatch suppression: '+reason, async () => {
    const {delivery,customer,cat,rule}=await fresh(reason==='expired'?'SEASONAL':'DIRECT');
    await prepare();
    if(reason==='consent') await api('/preferences',customer,'PATCH',{preferences:{DIRECT:{email:false}}});
    if(reason==='dismissal') await api('/notifications/'+delivery.notificationId+'/dismiss',customer,'POST',{});
    if(reason==='booking') await booking(customer,cat,'2027-05-25',null,'CONFIRMED');
    if(reason==='newer') await booking(customer,cat,'2027-05-28');
    if(reason==='catalog') await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('fixly.catalog_actor','fixture',true),set_config('fixly.catalog_reason','Fixture disable',true)`;
      await tx.serviceCategory.update({where:{id:cat.id},data:{status:'DISABLED'}});
    });
    if(reason==='rule') await prisma.maintenanceRule.update({where:{id:rule.id},data:{active:false}});
    if(reason==='account') await prisma.user.update({where:{id:customer.id},data:{customerRestricted:true}});
    if(reason==='blacklisted') mode='blacklisted';
    await run(reason==='expired'?at('2027-09-01'):now);
    assert.equal((await dispatch(delivery)).state,'CANCELLED');
    assert.equal(calls.some(c=>c.path.endsWith('/sendNow')),false);
  });
  await t.test('scoped unauthenticated unsubscribe is idempotent, preserves in-app/other types and cannot undo later consent', async () => {
    const {delivery,customer}=await fresh(); await prepare();
    await enable(customer,['RELATED'],true);
    const row=await dispatch(delivery),token=unsubscribeToken(row.id,secret);
    const base='http://127.0.0.1:'+server.address().port+'/api/maintenance-email/unsubscribe/';
    const confirm=await fetch(base+token);
    assert.equal(confirm.status,200); assert.match(confirm.headers.get('cache-control'),/no-store/);
    assert.equal((await api('/preferences',customer)).body.preferences.DIRECT.email,true);
    assert.equal((await fetch(base+token,{method:'POST'})).status,200);
    assert.equal((await fetch(base+token,{method:'POST'})).status,200);
    const prefs=(await api('/preferences',customer)).body.preferences;
    assert.equal(prefs.DIRECT.email,false); assert.equal(prefs.DIRECT.inApp,true); assert.equal(prefs.RELATED.email,true);
    assert.equal((await dispatch(delivery)).state,'CANCELLED');
    assert.equal((await fetch(base+token.slice(0,-1)+'!',{method:'POST'})).status,404);
    await enable(customer,['DIRECT'],true);
    await unsubscribeMaintenanceEmail(token,{secret});
    assert.equal((await api('/preferences',customer)).body.preferences.DIRECT.email,true);
    assert.equal((await prisma.notification.findUniqueOrThrow({where:{id:delivery.notificationId}})).isRead,false);
  });
  await t.test('essential sender ignores reminder cap and reserves shared usage', async () => {
    await fresh();
    const original=globalThis.fetch;
    globalThis.fetch=async(url,options)=>{
      assert.equal(url,'https://api.brevo.com/v3/smtp/email');
      assert.equal(JSON.parse(options.body).subject,'Essential fixture');
      return json({},201);
    };
    try {
      const response=await postBrevoEmail({to:[{email:'test@example.invalid'}],subject:'Essential fixture'},'fake');
      assert.equal(response.status,201);
      const usage=await prisma.emailUsage.findFirstOrThrow({where:{kind:'ESSENTIAL'}});
      assert.equal(usage.units,1); assert.equal(usage.state,'ACCEPTED');
    } finally {globalThis.fetch=original;}
  });
  await t.test('quota reservations serialize across concurrent callers at the last available slot', async () => {
    await fresh();
    const {reserveReminderUsage}=await import('../src/services/emailQuotaService.js');
    await prisma.emailUsage.create({data:{kind:'ESSENTIAL',units:49,createdAt:now}});
    const reservations=await Promise.all(Array.from({length:5},()=>reserveReminderUsage(null,config,now,prisma,mockBrevo)));
    assert.equal(reservations.filter(Boolean).length,1);
    assert.equal((await prisma.emailUsage.aggregate({_sum:{units:true}}))._sum.units,50);
  });
  await t.test('provider acceptance followed by transaction failure is held without a duplicate send', async () => {
    const {delivery}=await fresh();await prepare();
    const failedClient=new Proxy(prisma,{get(target,key){
      if(key==='$transaction') return (fn,options)=>target.$transaction(async tx=>{
        const value=await fn(tx);
        if(value==='PROCESSED') throw new Error('Simulated post-provider commit failure');
        return value;
      },options);
      return target[key];
    }});
    await runMaintenanceEmailBatch({client:failedClient,now,config,request:mockBrevo});
    assert.equal((await dispatch(delivery)).state,'UNKNOWN');
    assert.equal((await prisma.emailUsage.findFirstOrThrow()).state,'RESERVED');
    await run(new Date(+now+DAY));
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
  });
  await t.test('consent withdrawal committed while a worker waits for the customer lock wins', async () => {
    const {delivery,customer}=await fresh();await prepare();
    let locked,release;
    const acquired=new Promise(resolve=>{locked=resolve;});
    const hold=new Promise(resolve=>{release=resolve;});
    const withdrawal=prisma.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${customer.id} FOR UPDATE`;
      await tx.maintenancePreference.update({where:{customerId_kind:{customerId:customer.id,kind:'DIRECT'}},data:{email:false,emailConsentAt:null}});
      locked();await hold;
    });
    await acquired;
    const worker=run();
    await new Promise(resolve=>setTimeout(resolve,30));
    release();await withdrawal;await worker;
    assert.equal((await dispatch(delivery)).state,'CANCELLED');
    assert.equal(calls.some(c=>c.path.endsWith('/sendNow')),false);
  });
  await t.test('provider rejection is terminal and accepted-report failure cannot cause a resend', async () => {
    const {delivery}=await fresh();await prepare();mode='403';
    await run();assert.equal((await dispatch(delivery)).state,'FAILED');
    await run(new Date(+now+DAY));
    assert.equal(calls.filter(c=>c.path.endsWith('/sendNow')).length,1);
  });

  await t.test('new email migration preserves prepared delivery rows and seeds no dispatches', async () => {
    const connection=new pg.Client({connectionString:databaseUrl});await connection.connect();
    try {
      await connection.query('BEGIN');
      const schema='maintenance_email_fixture_'+randomUUID().replaceAll('-','');
      await connection.query(`CREATE SCHEMA "${schema}"`);
      await connection.query(`SET LOCAL search_path = "${schema}", public`);
      await connection.query('CREATE TABLE "MaintenanceDelivery" (LIKE public."MaintenanceDelivery" INCLUDING ALL)');
      await connection.query('INSERT INTO "MaintenanceDelivery" SELECT * FROM public."MaintenanceDelivery"');
      const before=(await connection.query('SELECT jsonb_agg(to_jsonb(d) ORDER BY id) AS rows FROM "MaintenanceDelivery" d')).rows[0].rows;
      await connection.query(await readFile(new URL('../prisma/migrations/20261213010000_maintenance_email_delivery/migration.sql',import.meta.url),'utf8'));
      assert.deepEqual((await connection.query('SELECT jsonb_agg(to_jsonb(d) ORDER BY id) AS rows FROM "MaintenanceDelivery" d')).rows[0].rows,before);
      assert.equal((await connection.query('SELECT count(*)::int AS n FROM "MaintenanceEmailDispatch"')).rows[0].n,0);
      assert.equal((await connection.query('SELECT count(*)::int AS n FROM "EmailUsage"')).rows[0].n,0);
      assert.equal((await connection.query('SELECT "safeAfter">CURRENT_TIMESTAMP AS warmup FROM "EmailQuotaSafety"')).rows[0].warmup,true);
    } finally {await connection.query('ROLLBACK');await connection.end();}
  });
  await t.test('essential email still sends if shared accounting fails, and persists a safety quarantine', async () => {
    await fresh();
    const quarantine=new Date('2099-01-01');
    await prisma.emailQuotaSafety.update({where:{id:'brevo'},data:{safeAfter:quarantine}});
    const originalFetch=globalThis.fetch,originalTransaction=prisma.$transaction;
    let sent=0;
    prisma.$transaction=async()=>{throw new Error('Accounting unavailable');};
    globalThis.fetch=async()=>{sent++;return json({},201);};
    try {assert.equal((await postBrevoEmail({to:[{email:'essential@example.invalid'}]},'fake')).status,201);}
    finally {globalThis.fetch=originalFetch;prisma.$transaction=originalTransaction;}
    assert.equal(sent,1);
    assert.equal(+(await prisma.emailQuotaSafety.findUniqueOrThrow({where:{id:'brevo'}})).safeAfter,+quarantine);
  });

});
