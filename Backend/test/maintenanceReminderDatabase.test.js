import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { addDays, businessDay, businessStart, dateOnly } from '../src/services/maintenancePolicy.js';

const databaseUrl = process.env.FIXLY_MAINTENANCE_TEST_DATABASE_URL;
test('maintenance reminders on migrated disposable PostgreSQL and authorized HTTP', {
  skip: !databaseUrl && 'Requires migrated disposable fixly_maintenance_test database', timeout: 120000,
}, async t => {
  assert.match(new URL(databaseUrl).pathname, /^\/fixly_maintenance_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  const { prisma } = await import('../src/config/prisma.js');
  const { runMaintenanceBatch } = await import('../src/services/maintenanceReminderEngine.js');
  const { confirmCompletion } = await import('../src/services/serviceCompletionService.js');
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

  await t.test('no configured campaigns, safe defaults, email consent and customer-owned authorization', async () => {
    await disableRules();
    const customer = await user(), other = await user();
    assert.equal((await api('/preferences')).status, 401);
    assert.equal((await api('/preferences', provider)).status, 403);
    const read = await api('/preferences', customer);
    assert.equal(read.status, 200); assert.equal(read.cache, 'private, no-store');
    assert.deepEqual(read.body.preferences, { DIRECT: { inApp: true, email: false, emailConsentAt: null },
      RELATED: { inApp: false, email: false, emailConsentAt: null }, SEASONAL: { inApp: false, email: false, emailConsentAt: null } });
    for (const input of [{ preferences: { DIRECT: { email: true } } }, { preferences: { DIRECT: { inApp: 'true' } } },
      { preferences: { OTHER: { inApp: true } } }, { preferences: { DIRECT: { inApp: true } }, customerId: other.id }]) {
      assert.equal((await api('/preferences', customer, 'PATCH', input)).status, 400);
    }
    await enable(customer, ['RELATED'], true);
    const saved = (await api('/preferences', customer)).body.preferences;
    assert.equal(saved.RELATED.email, true); assert.ok(saved.RELATED.emailConsentAt);
    assert.equal(saved.SEASONAL.inApp, false);
    assert.equal((await api('/preferences', other)).body.preferences.RELATED.email, false);
    assert.equal((await api('/notifications?customerId=spoof', customer)).status, 400);
    await sweep('2027-06-01');
    assert.equal((await cycles(customer)).length, 0);
    assert.equal((await api('/notifications', customer)).body.pagination.total, 0);
  });

  await t.test('only resolved confirmed originals qualify; latest history and controlled historical activation', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    const old = await booking(customer, cat, '2026-11-01');
    const latest = await booking(customer, cat, '2026-12-01');
    const rule = await configure(cat, cat, { historicalFrom: null, startsOn: dateOnly('2027-01-01') });
    await sweep('2027-06-01'); assert.equal((await cycles(customer)).length, 0);
    await prisma.maintenanceRule.update({ where: { id: rule.id }, data: { historicalFrom: dateOnly('2026-01-01') } });
    await sweep('2027-06-02');
    const result = await cycles(customer);
    assert.equal(result.length, 1); assert.equal(result[0].sourceJobId, latest.id); assert.notEqual(result[0].sourceJobId, old.id);
    assert.equal(result[0].dueOn.toISOString().slice(0, 10), '2026-12-11');
    for (const [outcome, status] of [['PARTIALLY_RESOLVED', 'COMPLETED'], ['UNRESOLVED', 'COMPLETED'],
      [null, 'COMPLETED'], ['RESOLVED', 'IN_PROGRESS'], [null, 'DISPUTED']]) {
      const excluded = await user(), service = await category();
      await configure(service); await booking(excluded, service, '2027-05-01', outcome, status);
      await sweep('2027-06-03'); assert.equal((await cycles(excluded)).length, 0);
    }
    const warranty = await prisma.warranty.create({ data: { jobId: latest.id, issuedAt: at('2026-12-01'), expiresAt: at('2027-12-01') } });
    const claim = await prisma.warrantyClaim.create({ data: { warrantyId: warranty.id, customerId: customer.id, description: 'Fixture revisit', status: 'APPROVED' } });
    const appointment = await prisma.warrantyRevisitProposal.create({ data: { claimId: claim.id, proposerId: customer.id, proposerRole: 'CUSTOMER',
      appointmentAt: at('2027-06-02'), status: 'CONFIRMED', createdAt: at('2027-06-01'), respondedAt: at('2027-06-01'), responderId: provider.id } });
    await prisma.warrantyRepairJourney.create({ data: { claimId: claim.id, appointmentId: appointment.id, stage: 'COMPLETED',
      journeyStartedAt: at('2027-06-02'), arrivedAt: at('2027-06-02'), identityDecidedAt: at('2027-06-02'), startedAt: at('2027-06-02'),
      serviceOutcome: 'RESOLVED', outcomeReportedAt: at('2027-06-02'), completedAt: at('2027-06-02') } });
    await sweep('2027-06-04');
    assert.equal((await cycles(customer)).length, 1);
    assert.equal((await cycles(customer))[0].sourceJobId, latest.id);
  });

  await t.test('direct reminder has only one follow-up after 30 days and no promotional limits', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    await configure(cat); await booking(customer, cat, '2027-05-01');
    await sweep('2027-06-01'); await sweep('2027-06-30');
    assert.equal((await cycles(customer))[0].deliveries.length, 1);
    await sweep('2027-07-01', true, 10, businessStart('2027-07-01'));
    assert.equal((await cycles(customer))[0].deliveries.length, 1);
    await sweep('2027-07-01'); await sweep('2027-09-01');
    const result = (await cycles(customer))[0];
    assert.equal(result.deliveries.length, 2); assert.equal(result.followUpStatus, 'SENT');
    assert.deepEqual(new Set(result.deliveries.map(row => row.phase)), new Set(['INITIAL', 'FOLLOW_UP']));
  });

  await t.test('existing customer confirmation workflow makes a resolved job eligible without new completion writes', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    const today = businessDay(new Date());
    await configure(cat, cat, { startsOn: dateOnly(addDays(today, -5)), historicalFrom: dateOnly(addDays(today, -10)) });
    const job = await booking(customer, cat, addDays(today, -2), 'RESOLVED', 'IN_PROGRESS');
    await sweep(today); assert.equal((await cycles(customer)).length, 0);
    await prisma.repairEvidence.create({ data: { jobId: job.id, stage: 'AFTER', state: 'FINALIZED', submissionKey: randomUUID(),
      payloadHash: 'a'.repeat(64), description: 'Fixture resolved repair', formats: ['jpg'], createdAt: job.outcomeReportedAt, finalizedAt: job.outcomeReportedAt } });
    await confirmCompletion({ userId: customer.id, bookingId: job.id, input: {}, session: { tokenVersion: 0 } });
    const completed = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    await sweep(addDays(businessDay(completed.completedAt), 10)); assert.equal((await cycles(customer)).length, 1);
    assert.equal((await cycles(customer))[0].sourceJobId, job.id);
  });

  await t.test('dismissal and applicable bookings suppress follow-ups; new eligible completion recalculates due date', async () => {
    await disableRules();
    const customer = await user(), other = await user(), cat = await category();
    await configure(cat); await booking(customer, cat, '2027-05-01');
    await sweep('2027-06-01');
    const initial = (await cycles(customer))[0].deliveries[0];
    assert.equal((await api(`/notifications/${initial.notificationId}/dismiss`, other, 'POST', {})).status, 404);
    assert.equal((await api(`/notifications/${initial.notificationId}/dismiss`, customer, 'POST', { customerId: other.id })).status, 400);
    assert.equal((await api(`/notifications/${initial.notificationId}/dismiss`, customer, 'POST', {})).status, 200);
    assert.equal((await api(`/notifications/${initial.notificationId}/dismiss`, customer, 'POST', {})).status, 200);
    await sweep('2027-07-02'); assert.equal((await cycles(customer))[0].deliveries.length, 1);
    const next = await booking(customer, cat, '2027-07-03');
    await sweep('2027-07-12'); assert.equal((await cycles(customer)).length, 1);
    await sweep('2027-07-13');
    assert.equal((await cycles(customer)).length, 2);
    assert.equal((await cycles(customer))[1].sourceJobId, next.id);
    assert.equal((await cycles(customer))[1].dueOn.toISOString().slice(0, 10), '2027-07-13');
    const booked = await user(); await booking(booked, cat, '2027-05-01');
    await sweep('2027-06-01'); await booking(booked, cat, '2027-06-20', null, 'CONFIRMED');
    await sweep('2027-07-01');
    assert.equal((await cycles(booked))[0].followUpStatus, 'SUPPRESSED');
    assert.equal((await cycles(booked))[0].deliveries.length, 1);
  });

  await t.test('related rolling limit, seasonal occurrence uniqueness and combined Karachi calendar-month cap', async () => {
    await disableRules();
    const customer = await user(), source = await category(), a = await category(), b = await category();
    await enable(customer, ['RELATED', 'SEASONAL']);
    await booking(customer, source, '2027-05-01');
    await configure(source, a, { kind: 'RELATED', intervalDays: 1 });
    await configure(source, b, { kind: 'RELATED', intervalDays: 1 });
    await sweep('2027-06-01');
    assert.equal((await cycles(customer)).filter(row => row.kind === 'RELATED').length, 1);
    await sweep('2027-06-30');
    assert.equal((await cycles(customer)).filter(row => row.kind === 'RELATED').length, 1);
    await sweep('2027-07-01');
    assert.equal((await cycles(customer)).filter(row => row.kind === 'RELATED').length, 2);
    const campaignRules = await Promise.all([seasonal(a), seasonal(a), seasonal(b)]);
    await sweep('2027-07-02'); await sweep('2027-07-30');
    const result = await cycles(customer);
    assert.equal(result.filter(row => row.kind === 'RELATED').length, 2);
    assert.equal(result.length, 3);
    assert.equal(result.filter(row => row.issuedAt >= businessStart('2027-07-01')).length, 2);
    const seasonalKeys = result.filter(row => row.kind === 'SEASONAL').map(row => `${row.ruleId}:${row.occurrenceKey}`);
    assert.equal(new Set(seasonalKeys).size, seasonalKeys.length);
    assert.ok(result.filter(row => row.kind === 'SEASONAL').every(row => campaignRules.some(rule => rule.id === row.ruleId)));
    const direct = await category(); await configure(direct); await booking(customer, direct, '2027-05-01');
    await sweep('2027-07-31'); assert.equal((await cycles(customer)).filter(row => row.kind === 'DIRECT').length, 1);
    const noHistory = await user(); await enable(noHistory, ['SEASONAL']);
    await sweep('2027-08-01'); assert.equal((await cycles(noHistory)).length, 2);
    await sweep('2027-09-01'); assert.equal((await cycles(noHistory)).length, 2);
  });

  await t.test('email intents are consented only, never sent, and opt-out cancels pending intents without touching essentials', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    await configure(cat); await booking(customer, cat, '2027-05-01');
    await enable(customer, ['DIRECT'], true);
    const essential = await prisma.notification.create({ data: { userId: customer.id, type: 'STATUS_CHANGE', payload: { fixture: true } } });
    await sweep('2027-06-01');
    const delivery = (await cycles(customer))[0].deliveries[0];
    assert.equal(delivery.emailState, 'PREPARED'); assert.ok(delivery.emailConsentAt);
    const read = await api('/notifications', customer);
    assert.equal(read.body.notifications.length, 1);
    assert.equal(read.body.unreadCount, 1);
    assert.equal(read.body.notifications[0].isRead, false);
    const foreign = await user();
    assert.equal((await api(`/notifications/${delivery.notificationId}/read`, foreign, 'POST', {})).status, 404);
    assert.equal((await api(`/notifications/${essential.id}/read`, customer, 'POST', {})).status, 404);
    assert.equal((await api(`/notifications/${delivery.notificationId}/read`, customer, 'POST', { isRead: true })).status, 400);
    assert.equal((await api(`/notifications/${delivery.notificationId}/read`, customer, 'POST', {})).status, 200);
    assert.equal((await api(`/notifications/${delivery.notificationId}/read`, customer, 'POST', {})).status, 200);
    const afterRead = await api('/notifications', customer);
    assert.equal(afterRead.body.unreadCount, 0);
    assert.equal(afterRead.body.notifications[0].isRead, true);
    const nextPage = await api('/notifications?page=2&limit=1', customer);
    assert.equal(nextPage.body.notifications.length, 0);
    assert.equal(nextPage.body.pagination.total, 1);
    assert.equal(nextPage.body.unreadCount, 0);
    assert.equal(JSON.stringify(read.body).includes('emailConsentAt'), false);
    assert.equal((await api('/preferences', customer, 'PATCH', { preferences: { DIRECT: { email: false, inApp: false } } })).status, 200);
    assert.equal((await prisma.maintenanceDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).emailState, 'CANCELLED');
    await sweep('2027-07-01'); assert.equal((await cycles(customer))[0].deliveries.length, 1);
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: essential.id } })).isRead, false);
    const emailOnly = await user(); await booking(emailOnly, cat, '2027-05-01');
    assert.equal((await api('/preferences', emailOnly, 'PATCH', { preferences: { DIRECT: { inApp: false, email: true, emailConsent: true } } })).status, 200);
    await sweep('2027-06-02');
    assert.equal((await cycles(emailOnly))[0].deliveries[0].notificationId, null);
    assert.equal((await api('/notifications', emailOnly)).body.pagination.total, 0);
  });

  await t.test('inactive/unavailable catalog rules and ineligible accounts are suppressed', async () => {
    await disableRules();
    const cat = await category(), customer = await user();
    const rule = await configure(cat, cat, { active: false });
    await booking(customer, cat, '2027-05-01'); await sweep('2027-06-01');
    assert.equal((await cycles(customer)).length, 0);
    await prisma.maintenanceRule.update({ where: { id: rule.id }, data: { active: true } });
    await sweep('2027-06-02'); assert.equal((await cycles(customer)).length, 1);
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('fixly.catalog_actor','fixture',true),set_config('fixly.catalog_reason','Fixture disable',true)`;
      await tx.serviceCategory.update({ where: { id: cat.id }, data: { status: 'DISABLED' } });
    });
    await sweep('2027-07-02'); assert.equal((await cycles(customer))[0].deliveries.length, 1);
    assert.equal((await api('/notifications', customer)).body.pagination.total, 0);
    const active = await category(); await configure(active);
    for (const extra of [{ customerRestricted: true }, { customerSuspended: true }, { isVerified: false }]) {
      const excluded = await user(); await booking(excluded, active, '2027-05-01');
      await prisma.user.update({ where: { id: excluded.id }, data: extra });
      await sweep('2027-06-02'); assert.equal((await cycles(excluded)).length, 0);
    }
  });

  await t.test('subcategory targeting, independent seasonal schedules and next annual occurrence', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    const child = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('fixly.catalog_actor','fixture',true),set_config('fixly.catalog_reason','Fixture child',true)`;
      return tx.serviceSubcategory.create({ data: { categoryId: cat.id, name: randomUUID() } });
    });
    await configure(cat, cat, { sourceSubcategoryId: child.id, targetSubcategoryId: child.id });
    await booking(customer, cat, '2027-05-01');
    await sweep('2027-06-01'); assert.equal((await cycles(customer)).length, 0);
    await booking(customer, child, '2027-05-02');
    await sweep('2027-06-02'); assert.equal((await cycles(customer)).length, 1);
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('fixly.catalog_actor','fixture',true),set_config('fixly.catalog_reason','Fixture child disable',true)`;
      await tx.serviceSubcategory.update({ where: { id: child.id }, data: { status: 'DISABLED' } });
    });
    assert.equal((await api('/notifications', customer)).body.pagination.total, 0);
    await sweep('2027-07-03'); assert.equal((await cycles(customer))[0].deliveries.length, 1);
    await disableRules();
    const seasonalCustomer = await user(), target = await category();
    await enable(seasonalCustomer, ['SEASONAL']);
    await seasonal(target);
    await sweep('2027-05-31'); assert.equal((await cycles(seasonalCustomer)).length, 0);
    await sweep('2027-06-01'); await sweep('2027-08-01');
    assert.equal((await cycles(seasonalCustomer)).length, 1);
    await sweep('2028-06-01');
    assert.deepEqual((await cycles(seasonalCustomer)).map(row => row.occurrenceKey), ['2027', '2028']);
  });

  await t.test('database-configured calendar-month interval clamps the next maintenance date', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    await configure(cat, cat, { intervalDays: null, intervalMonths: 1 });
    await booking(customer, cat, '2027-01-31');
    await sweep('2027-02-27'); assert.equal((await cycles(customer)).length, 0);
    await sweep('2027-02-28');
    assert.equal((await cycles(customer))[0].dueOn.toISOString().slice(0, 10), '2027-02-28');
  });

  await t.test('database rule constraints, read ownership and dismissed listing preserve essential notifications', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    await assert.rejects(configure(cat, cat, { intervalDays: null }));
    await assert.rejects(configure(cat, cat, { intervalDays: 0 }));
    await assert.rejects(seasonal(cat, { seasonStartMonth: 13 }));
    const rule = await configure(cat);
    await assert.rejects(configure(cat)); // Only one active direct rule per exact catalog scope.
    await assert.rejects(prisma.maintenanceRule.update({ where: { id: rule.id }, data: { kind: 'RELATED' } }));
    await booking(customer, cat, '2027-05-01');
    await sweep('2027-06-01');
    const delivery = (await cycles(customer))[0].deliveries[0];
    const essential = await prisma.notification.create({ data: { userId: customer.id, type: 'STATUS_CHANGE' } });
    assert.equal((await api(`/notifications/${essential.id}/dismiss`, customer, 'POST')).status, 404);
    assert.equal((await api('/notifications?page=0', customer)).status, 400);
    assert.equal((await api('/notifications?limit=101', customer)).status, 400);
    assert.equal((await api('/notifications', provider)).status, 403);
    await api(`/notifications/${delivery.notificationId}/dismiss`, customer, 'POST');
    assert.equal((await api('/notifications', customer)).body.pagination.total, 0);
    assert.equal((await api('/notifications?state=DISMISSED', customer)).body.pagination.total, 1);
    assert.equal((await api('/notifications?state=ALL&kind=DIRECT', customer)).body.notifications[0].id, delivery.notificationId);
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: essential.id } })).isRead, false);
  });

  await t.test('customer lock orders concurrent preference opt-out before worker processing', async () => {
    await disableRules();
    const cat = await category(), customer = await user();
    await configure(cat); await booking(customer, cat, '2027-05-01'); await reset();
    const connection = new pg.Client({ connectionString: databaseUrl });
    await connection.connect();
    try {
      await connection.query('BEGIN');
      await connection.query('SELECT id FROM "User" WHERE id=$1 FOR UPDATE', [customer.id]);
      const processing = runMaintenanceBatch({ now: at('2027-06-01'), batchSize: 100 });
      // The worker must observe this committed opt-out when its customer lock is acquired.
      await connection.query(`INSERT INTO "MaintenancePreference" ("customerId",kind,"inApp",email,"updatedAt")
        VALUES ($1,'DIRECT',false,false,now())`, [customer.id]);
      await connection.query('COMMIT');
      await processing;
      await sweep('2027-06-01', false, 100);
      assert.equal((await cycles(customer)).length, 0);
    } finally { await connection.query('ROLLBACK'); await connection.end(); }
  });

  await t.test('transaction failure rolls back delivery and checkpoint, then resumes safely', async () => {
    await disableRules();
    const customer = await user(), cat = await category();
    await configure(cat); await booking(customer, cat, '2027-05-01'); await reset();
    const before = await prisma.maintenanceEngineState.findUniqueOrThrow({ where: { id: 'daily' } });
    await prisma.$executeRaw`CREATE FUNCTION fixly_maintenance_fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.type='REMINDER' THEN RAISE EXCEPTION 'Fixture delivery failure'; END IF; RETURN NEW; END $$`;
    try {
      await prisma.$executeRaw`CREATE TRIGGER fixly_maintenance_fixture_failure BEFORE INSERT ON "Notification"
        FOR EACH ROW EXECUTE FUNCTION fixly_maintenance_fixture_failure()`;
      await assert.rejects(runMaintenanceBatch({ now: at('2027-06-01'), batchSize: 100 }));
      assert.equal((await cycles(customer)).length, 0);
      assert.deepEqual(await prisma.maintenanceEngineState.findUniqueOrThrow({ where: { id: 'daily' } }), before);
    } finally {
      await prisma.$executeRaw`DROP TRIGGER IF EXISTS fixly_maintenance_fixture_failure ON "Notification"`;
      await prisma.$executeRaw`DROP FUNCTION fixly_maintenance_fixture_failure()`;
    }
    await sweep('2027-06-01', false, 100);
    assert.equal((await cycles(customer)).length, 1);
  });

  await t.test('bounded concurrent batches, persistent restart/missed-run recovery and database deduplication', async () => {
    await disableRules();
    const cat = await category(); await configure(cat);
    const customers = await Promise.all(Array.from({ length: 4 }, () => user()));
    for (const customer of customers) await booking(customer, cat, '2027-05-01');
    await reset();
    const results = await Promise.all(Array.from({ length: 4 }, () => runMaintenanceBatch({ now: at('2027-06-01'), batchSize: 1 })));
    assert.ok(results.every(result => result.processed <= 1));
    assert.ok(results.some(result => result.state === 'BUSY'));
    // Continue the saved checkpoint at a later date; do not reset it.
    await sweep('2027-06-05', false, 1);
    await sweep('2027-06-05', false, 1);
    for (const customer of customers) assert.equal((await cycles(customer)).length, 1);
    assert.equal((await runMaintenanceBatch({ now: at('2027-06-05') })).state, 'IDLE');
    const cycle = (await cycles(customers[0]))[0];
    await assert.rejects(prisma.maintenanceCycle.create({ data: { customerId: customers[0].id, ruleId: cycle.ruleId, kind: 'DIRECT',
      sourceJobId: cycle.sourceJobId, occurrenceKey: cycle.occurrenceKey, dueOn: cycle.dueOn, issuedAt: at('2027-06-05'),
      followUpDueOn: cycle.followUpDueOn, followUpStatus: 'PENDING' } }));
    await assert.rejects(prisma.maintenanceDelivery.create({ data: { cycleId: cycle.id, phase: 'INITIAL', businessDate: dateOnly('2027-06-05'),
      createdAt: at('2027-06-05'), emailState: 'PREPARED', emailConsentAt: at('2027-06-05') } }));
    const state = await prisma.maintenanceEngineState.findUniqueOrThrow({ where: { id: 'daily' } });
    assert.equal(state.lastCompletedDay.toISOString().slice(0, 10), '2027-06-05');
  });

  await t.test('additive migration preserves populated legacy records and seeds no rules or notices', async () => {
    const customer = await user(), cat = await category();
    await prisma.maintenanceReminder.create({ data: { customerId: customer.id, categoryId: cat.id, nextReminderDate: at('2027-06-01') } });
    const connection = new pg.Client({ connectionString: databaseUrl });
    await connection.connect();
    try {
      await connection.query('BEGIN');
      const schema = `maintenance_fixture_${randomUUID().replaceAll('-', '')}`;
      await connection.query(`CREATE SCHEMA "${schema}"`);
      await connection.query(`SET LOCAL search_path = "${schema}", public`);
      const tables = ['User', 'ServiceCategory', 'ServiceSubcategory', 'Job', 'Notification', 'MaintenanceReminder'];
      const before = {};
      for (const name of tables) {
        await connection.query(`CREATE TABLE "${name}" (LIKE public."${name}" INCLUDING ALL)`);
        await connection.query(`INSERT INTO "${name}" SELECT * FROM public."${name}"`);
        before[name] = (await connection.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) AS rows FROM "${name}" t`)).rows[0].rows;
      }
      await connection.query(await readFile(new URL('../prisma/migrations/20261212010000_maintenance_reminder_backend/migration.sql', import.meta.url), 'utf8'));
      for (const name of tables) assert.deepEqual(
        (await connection.query(`SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) AS rows FROM "${name}" t`)).rows[0].rows, before[name], name);
      assert.equal((await connection.query('SELECT count(*)::int AS count FROM "MaintenanceRule"')).rows[0].count, 0);
      assert.equal((await connection.query('SELECT count(*)::int AS count FROM "MaintenanceCycle"')).rows[0].count, 0);
    } finally { await connection.query('ROLLBACK'); await connection.end(); }
  });
});
