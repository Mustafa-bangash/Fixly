import { prisma } from '../config/prisma.js';
import { brevoRequest } from './brevoTransport.js';
import { availableMaintenanceRule, maintenancePreferences } from './maintenanceReminderService.js';
import { latestEligibleJob, hasApplicableBooking } from './maintenanceReminderEngine.js';
import { businessDay, campaignOccurrence, addDays, addMonths, dayString } from './maintenancePolicy.js';
import { DAY, emailConfiguration, maintenanceEmailContent, retryDelay, safelyRetryable } from './maintenanceEmailPolicy.js';
import { reserveReminderUsage } from './emailQuotaService.js';

const include = { delivery: { include: { cycle: { include: { customer: {
  select: { role: true, isVerified: true, customerSuspended: true, customerRestricted: true, email: true },
}, rule: { include: {
  targetCategory: true, targetSubcategory: true,
} } } } } } };
async function eligible(tx, row, now) {
  const d = row.delivery, c = d.cycle, customer = c.customer, rule = c.rule;
  if (d.emailState !== 'PREPARED' || !d.emailConsentAt || c.dismissedAt || customer.role !== 'CUSTOMER' ||
      !customer.isVerified || customer.customerSuspended || customer.customerRestricted) return false;
  const preference = (await maintenancePreferences(tx, c.customerId))[c.kind];
  if (!preference.email || !preference.emailConsentAt || +preference.emailConsentAt !== +d.emailConsentAt) return false;
  const today = businessDay(now);
  if (!await tx.maintenanceRule.findFirst({ where: { id: rule.id, ...availableMaintenanceRule(today),
    AND: [...availableMaintenanceRule(today).AND,
      { OR: [{ sourceCategoryId: null }, { sourceCategory: { status: 'ACTIVE' } }] },
      { OR: [{ sourceSubcategoryId: null }, { sourceSubcategory: { status: 'ACTIVE' } }] }] } })) return false;
  if (c.kind === 'SEASONAL') {
    if (campaignOccurrence(rule, today)?.key !== c.occurrenceKey) return false;
  } else {
    const job = await latestEligibleJob(tx, c.customerId, rule, now);
    if (!job || job.id !== c.sourceJobId || await hasApplicableBooking(tx, c.customerId, rule, job.completedAt)) return false;
    const due = rule.intervalMonths ? addMonths(businessDay(job.completedAt), rule.intervalMonths)
      : addDays(businessDay(job.completedAt), rule.intervalDays);
    if (due > today) return false;
  }
  // Never send an old initial direct notice after its follow-up has superseded it.
  if (c.kind === 'DIRECT' && d.phase === 'INITIAL' && await tx.maintenanceDelivery.count({ where: { cycleId: c.id, phase: 'FOLLOW_UP' } })) return false;
  if (d.phase === 'FOLLOW_UP' && (dayString(c.followUpDueOn) > today || +now < +c.issuedAt + 30 * DAY)) return false;
  // Deferred promotions are confined to the original business month and a rolling 30-day freshness window.
  if (c.kind !== 'DIRECT' && (businessDay(d.createdAt).slice(0, 7) !== today.slice(0, 7) || +now - +d.createdAt >= 30 * DAY)) return false;
  return true;
}
async function cancel(tx, row) {
  await tx.maintenanceEmailDispatch.update({ where: { id: row.id }, data: { state: 'CANCELLED', leaseUntil: null } });
  await tx.maintenanceDelivery.updateMany({ where: { id: row.deliveryId, emailState: 'PREPARED' }, data: { emailState: 'CANCELLED' } });
}
async function outcome(client, row, response, now, data = {}) {
  if (response.ok) {
    await client.maintenanceEmailDispatch.update({ where: { id: row.id }, data: { state: 'READY', attempts: 0, leaseUntil: null, ...data } });
    return;
  }
  const safe = safelyRetryable(response.status);
  await client.maintenanceEmailDispatch.update({ where: { id: row.id }, data: {
    state: safe && row.attempts < 3 ? 'READY' : safe || (response.status >= 400 && response.status < 500) ? 'FAILED' : 'UNKNOWN',
    leaseUntil: null, notBefore: new Date(+now + retryDelay(row.attempts)),
  } });
}
async function defer(tx, row, now) {
  await tx.maintenanceEmailDispatch.update({ where: { id: row.id }, data: {
    state: 'READY', attempts: { decrement: 1 }, leaseUntil: null, notBefore: new Date(+now + 15 * 60000),
  } });
}
async function parseId(response) {
  const value = (await response.json()).id;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Provider response unavailable');
  return value;
}
async function step(client, row, config, now, request) {
  // Consent and catalog changes serialize with the final provider handoff.
  return client.$transaction(async tx => {
    const cycle = row.delivery.cycle, rule = cycle.rule;
    // Same rule/catalog -> customer lock ordering as issuance.
    await tx.$queryRaw`SELECT id FROM "MaintenanceRule" WHERE id=${rule.id} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "ServiceCategory" WHERE id IN (${rule.sourceCategoryId},${rule.targetCategoryId}) ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "ServiceSubcategory" WHERE id IN (${rule.sourceSubcategoryId},${rule.targetSubcategoryId}) ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id=${cycle.customerId} FOR UPDATE`;
    row = await tx.maintenanceEmailDispatch.findUniqueOrThrow({ where: { id: row.id }, include });
    if (!await eligible(tx, row, now)) { await cancel(tx, row); return 'CANCELLED'; }
    if (row.stage === 'LIST') {
      const response = await request('/contacts/lists', { method: 'POST', body: { folderId: config.folderId, name: 'fixly-' + row.id } });
      await outcome(tx, row, response, now, response.ok ? { listId: await parseId(response), stage: 'CONTACT' } : {});
    } else if (row.stage === 'CONTACT') {
      // Never clear an existing Brevo blocklist or globally resubscribe a contact.
      const response = await request('/contacts', { method: 'POST', body: { email: row.delivery.cycle.customer.email, listIds: [row.listId], updateEnabled: true } });
      await outcome(tx, row, response, now, { stage: 'CAMPAIGN' });
    } else if (row.stage === 'CAMPAIGN') {
      const response = await request('/emailCampaigns', { method: 'POST', body: {
        name: 'fixly-' + row.id, sender: { email: process.env.BREVO_SENDER_EMAIL, name: process.env.BREVO_SENDER_NAME || 'Fixly' },
        type: 'classic', recipients: { listIds: [row.listId] }, ...maintenanceEmailContent(row, config),
      } });
      await outcome(tx, row, response, now, response.ok ? { campaignId: await parseId(response), stage: 'SEND' } : {});
    } else {
      const contacts = await request('/contacts/lists/' + row.listId + '/contacts?limit=2').catch(() => null);
      const campaign = await request('/emailCampaigns/' + row.campaignId + '?excludeHtmlContent=true').catch(() => null);
      if (!contacts?.ok || !campaign?.ok) {
        await defer(tx, row, now);
        return 'DEFERRED';
      }
      const members = await contacts.json();
      const target = await campaign.json();
      if (target.status !== 'draft' || target.recipients?.lists?.length !== 1 ||
          target.recipients.lists[0] !== row.listId || (target.recipients.segments?.length ?? 0) !== 0) throw new Error('Campaign verification unavailable');
      if (members.count !== 1 || members.contacts?.length !== 1 ||
          members.contacts[0].email !== row.delivery.cycle.customer.email || members.contacts[0].emailBlacklisted !== false || members.contacts[0].listUnsubscribed?.includes(row.listId)) {
        await cancel(tx, row); return 'CANCELLED';
      }
      // Commit accounting before calling sendNow. A rollback/crash can never erase a possible send.
      const usage = await reserveReminderUsage(row.id, config, now, client, request).catch(() => null);
      if (!usage) {
        await defer(tx, row, now);
        return 'DEFERRED';
      }
      await client.maintenanceEmailDispatch.update({ where: { id: row.id }, data: { sendAttempts: { increment: 1 } } });
      const response = await request('/emailCampaigns/' + row.campaignId + '/sendNow', { method: 'POST' });
      await tx.emailUsage.update({ where: { id: usage.id }, data: {
        state: response.ok ? 'ACCEPTED' : response.status >= 500 ? 'UNKNOWN' : 'REJECTED',
      } });
      if (response.ok) await tx.maintenanceEmailDispatch.update({ where: { id: row.id }, data: {
        state: 'ACCEPTED', acceptedAt: now, leaseUntil: null, notBefore: new Date(+now + 15 * 60000),
      } });
      else await outcome(tx, row, response, now);
    }
    return 'PROCESSED';
  }, { timeout: 45000, maxWait: 5000 });
}

/** One persistent step. The outer advisory transaction is only a distributed worker gate. */
export async function runMaintenanceEmailBatch({ client = prisma, now = new Date(), request = brevoRequest, config } = {}) {
  if (!config) {
    if (process.env.MAINTENANCE_EMAIL_ENABLED !== 'true') return { state: 'DISABLED' };
    try { config = emailConfiguration(); } catch { return { state: 'UNCONFIGURED' }; }
  }
  if (!config.enabled) return { state: 'DISABLED' };
  return client.$transaction(async gate => {
    const [lock] = await gate.$queryRaw`SELECT pg_try_advisory_xact_lock(671245,1) AS acquired`;
    if (!lock.acquired) return { state: 'BUSY' };
    await client.maintenanceEmailDispatch.updateMany({ where: { state: 'IN_FLIGHT', leaseUntil: { lte: now } },
      data: { state: 'UNKNOWN', leaseUntil: null } });
    const pending = await client.maintenanceDelivery.findMany({ where: { emailState: 'PREPARED', emailDispatch: null },
      orderBy: [{ cycle: { kind: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }], take: 100 });
    for (const delivery of pending) await client.maintenanceEmailDispatch.upsert({
      where: { deliveryId: delivery.id }, create: { deliveryId: delivery.id }, update: {},
    });
    // Opt-outs cancel queued dispatches even while delivery is quota-deferred.
    await client.maintenanceEmailDispatch.updateMany({ where: { state: 'READY', delivery: { emailState: 'CANCELLED' } }, data: { state: 'CANCELLED' } });
    const row = await client.maintenanceEmailDispatch.findFirst({ where: { state: 'READY', notBefore: { lte: now } },
      orderBy: [{ delivery: { cycle: { kind: 'asc' } } }, { createdAt: 'asc' }, { id: 'asc' }], include });
    if (!row) return reconcile(client, now, request);
    if (row.attempts >= 3 || row.sendAttempts >= 3) {
      await client.maintenanceEmailDispatch.update({ where: { id: row.id }, data: { state: 'FAILED' } });
      return { state: 'FAILED' };
    }
    const claimed = await client.maintenanceEmailDispatch.update({ where: { id: row.id }, data: {
      state: 'IN_FLIGHT', attempts: { increment: 1 }, leaseUntil: new Date(+now + 5 * 60000),
    }, include });
    try { return { state: await step(client, claimed, config, now, request) }; }
    catch {
      // Includes timeouts, malformed successful responses and failed DB commit after provider handoff.
      // The persisted pre-call claim guarantees restart recovery never repeats an uncertain operation.
      await client.maintenanceEmailDispatch.updateMany({ where: { id: row.id, state: 'IN_FLIGHT' }, data: { state: 'UNKNOWN', leaseUntil: null } });
      return { state: 'UNKNOWN' };
    }
  }, { timeout: 60000, maxWait: 5000 });
}
async function reconcile(client, now, request) {
  const row = await client.maintenanceEmailDispatch.findFirst({ where: {
    state: { in: ['ACCEPTED','UNKNOWN'] }, campaignId: { not: null }, notBefore: { lte: now },
  }, orderBy: { notBefore: 'asc' } });
  if (!row) return { state: 'IDLE' };
  try {
    const response = await request('/emailCampaigns/' + row.campaignId + '?statistics=globalStats&excludeHtmlContent=true');
    if (!response.ok) throw new Error('Report unavailable');
    const report = await response.json(), stats = report.statistics?.globalStats;
    let state = row.state;
    if (stats?.delivered === 1) state = 'DELIVERED';
    else if (stats?.hardBounces === 1) state = 'BOUNCED';
    else if (['sent','queued'].includes(report.status)) state = 'ACCEPTED';
    await client.$transaction(async tx => {
      await tx.maintenanceEmailDispatch.update({ where: { id: row.id }, data: {
        state, ...(state === 'DELIVERED' ? { deliveredAt: now } : {}),
        ...(['ACCEPTED','DELIVERED','BOUNCED'].includes(state) && !row.acceptedAt ? { acceptedAt: now } : {}),
        notBefore: new Date(+now + 15 * 60000),
      } });
      if (['ACCEPTED','DELIVERED','BOUNCED'].includes(state)) await tx.emailUsage.updateMany({
        where: { dispatchId: row.id, state: { in: ['RESERVED','UNKNOWN'] } }, data: { state: 'ACCEPTED' },
      });
    });
    return { state };
  } catch {
    await client.maintenanceEmailDispatch.update({ where: { id: row.id }, data: { notBefore: new Date(+now + 15 * 60000) } });
    return { state: 'HELD' };
  }
}
export function startMaintenanceEmailScheduler() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runMaintenanceEmailBatch(); }
    catch { console.error('Maintenance email worker unavailable.'); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(tick, 10000); timer.unref();
  return () => clearInterval(timer);
}
