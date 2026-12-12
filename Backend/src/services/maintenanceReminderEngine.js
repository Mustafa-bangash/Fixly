import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { addDays, addMonths, businessDay, businessStart, campaignOccurrence, dateOnly, dayString } from './maintenancePolicy.js';
import { availableMaintenanceRule, maintenancePreferences } from './maintenanceReminderService.js';

async function recordDelivery(tx, cycle, preference, phase, today, now) {
  const id = randomUUID();
  const notification = preference.inApp ? await tx.notification.create({ data: {
    userId: cycle.customerId, type: 'REMINDER', createdAt: now,
    payload: { maintenanceDeliveryId: id, kind: cycle.kind, ruleId: cycle.ruleId, phase, dueOn: dayString(cycle.dueOn) },
  } }) : null;
  await tx.maintenanceDelivery.create({ data: { id, cycleId: cycle.id, phase, businessDate: dateOnly(today), createdAt: now,
    notificationId: notification?.id ?? null, emailState: preference.email ? 'PREPARED' : 'NONE',
    emailConsentAt: preference.email ? preference.emailConsentAt : null } });
}

export async function latestEligibleJob(tx, customerId, rule, now) {
  // Original Jobs only: warranty revisits are stored in WarrantyRepairJourney.
  return tx.job.findFirst({ where: { customerId, status: 'COMPLETED', serviceOutcome: 'RESOLVED',
    outcomeReportedAt: { not: null }, completedAt: { gte: businessStart(dayString(rule.historicalFrom ?? rule.startsOn)), lte: now },
    request: { status: 'COMPLETED', categoryId: rule.sourceCategoryId,
      ...(rule.sourceSubcategoryId && { subcategoryId: rule.sourceSubcategoryId }) },
    acceptedBid: { status: 'ACCEPTED' },
  }, orderBy: [{ completedAt: 'desc' }, { id: 'desc' }], select: { id: true, completedAt: true } });
}

export async function hasApplicableBooking(tx, customerId, rule, after) {
  return Boolean(await tx.job.findFirst({ where: { customerId, confirmedAt: { gt: after },
    request: { categoryId: rule.targetCategoryId,
      ...(rule.targetSubcategoryId && { subcategoryId: rule.targetSubcategoryId }) },
    acceptedBid: { status: 'ACCEPTED' },
  }, select: { id: true } }));
}

async function processCustomer(tx, customerId, rule, today, now) {
  const preference = (await maintenancePreferences(tx, customerId))[rule.kind];
  const job = rule.kind === 'SEASONAL' ? null : await latestEligibleJob(tx, customerId, rule, now);
  if (rule.kind !== 'SEASONAL' && !job) return 0;
  const campaign = rule.kind === 'SEASONAL' ? campaignOccurrence(rule, today) : null;
  if (rule.kind === 'SEASONAL' && !campaign) return 0;
  const due = campaign ? campaign.start : rule.intervalMonths
    ? addMonths(businessDay(job.completedAt), rule.intervalMonths) : addDays(businessDay(job.completedAt), rule.intervalDays);
  const occurrenceKey = campaign?.key ?? job.id;
  if (rule.kind === 'DIRECT') await tx.maintenanceCycle.updateMany({
    where: { customerId, ruleId: rule.id, sourceJobId: { not: job.id }, followUpStatus: 'PENDING' }, data: { followUpStatus: 'SUPPRESSED' },
  });
  const existing = await tx.maintenanceCycle.findUnique({ where: { customerId_ruleId_occurrenceKey: { customerId, ruleId: rule.id, occurrenceKey } } });
  if (existing) {
    if (rule.kind !== 'DIRECT' || existing.followUpStatus !== 'PENDING') return 0;
    if (existing.dismissedAt || (!preference.inApp && !preference.email) || await hasApplicableBooking(tx, customerId, rule, job.completedAt)) {
      await tx.maintenanceCycle.update({ where: { id: existing.id }, data: { followUpStatus: 'SUPPRESSED' } });
      return 0;
    }
    if (dayString(existing.followUpDueOn) > today || +now < +existing.issuedAt + 30 * 86400000) return 0;
    await recordDelivery(tx, existing, preference, 'FOLLOW_UP', today, now);
    await tx.maintenanceCycle.update({ where: { id: existing.id }, data: { followUpStatus: 'SENT' } });
    return 1;
  }
  if (due > today || (!preference.inApp && !preference.email)) return 0;
  if (rule.kind !== 'DIRECT') {
    if (rule.kind === 'RELATED' && await tx.maintenanceCycle.count({ where: { customerId, kind: 'RELATED',
      issuedAt: { gt: new Date(+now - 30 * 86400000) } } })) return 0;
    const monthStart = businessStart(`${today.slice(0, 7)}-01`);
    const nextMonth = businessStart(addMonths(`${today.slice(0, 7)}-01`, 1));
    if (await tx.maintenanceCycle.count({ where: { customerId, kind: { in: ['RELATED', 'SEASONAL'] },
      issuedAt: { gte: monthStart, lt: nextMonth } } }) >= 2) return 0;
  }
  const cycle = await tx.maintenanceCycle.create({ data: { customerId, ruleId: rule.id, kind: rule.kind,
    sourceJobId: job?.id ?? null, occurrenceKey, dueOn: dateOnly(due), issuedAt: now,
    followUpDueOn: rule.kind === 'DIRECT' ? dateOnly(addDays(today, 30)) : null,
    followUpStatus: rule.kind === 'DIRECT' ? 'PENDING' : 'NOT_APPLICABLE' } });
  await recordDelivery(tx, cycle, preference, 'INITIAL', today, now);
  return 1;
}

/** One rule / bounded customer page per atomic checkpoint. Not exposed over HTTP. */
export async function runMaintenanceBatch({ client = prisma, now = new Date(), batchSize = 25 } = {}) {
  if (!(now instanceof Date) || !Number.isFinite(+now) || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new Error('Invalid maintenance batch options');
  }
  const today = businessDay(now);
  return client.$transaction(async tx => {
    const [lock] = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(671244,1) AS acquired`;
    if (!lock.acquired) return { state: 'BUSY', processed: 0, issued: 0 };
    let state = await tx.maintenanceEngineState.findUniqueOrThrow({ where: { id: 'daily' } });
    if (!state.activeDay && state.lastCompletedDay && dayString(state.lastCompletedDay) >= today) {
      return { state: 'IDLE', processed: 0, issued: 0 };
    }
    if (!state.activeDay) state = await tx.maintenanceEngineState.update({ where: { id: 'daily' },
      data: { activeDay: dateOnly(today), ruleCursor: '', customerCursor: null } });
    if (dayString(state.activeDay) > today) return { state: 'IDLE', processed: 0, issued: 0 };
    const rule = await tx.maintenanceRule.findFirst({ where: { ...availableMaintenanceRule(today),
      id: state.customerCursor === null ? { gt: state.ruleCursor } : { gte: state.ruleCursor },
    }, orderBy: { id: 'asc' } });
    if (!rule) {
      await tx.maintenanceEngineState.update({ where: { id: 'daily' }, data: {
        lastCompletedDay: state.activeDay, activeDay: null, ruleCursor: '', customerCursor: null,
      } });
      return { state: 'COMPLETE', processed: 0, issued: 0 };
    }
    // Serialize future rule/catalog deactivation with issuance, then recheck availability.
    await tx.$queryRaw`SELECT id FROM "MaintenanceRule" WHERE id=${rule.id} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "ServiceCategory" WHERE id IN (${rule.sourceCategoryId},${rule.targetCategoryId}) ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "ServiceSubcategory" WHERE id IN (${rule.sourceSubcategoryId},${rule.targetSubcategoryId}) ORDER BY id FOR SHARE`;
    const fresh = await tx.maintenanceRule.findFirst({ where: { id: rule.id, ...availableMaintenanceRule(today),
      OR: [{ sourceCategoryId: null }, { sourceCategory: { status: 'ACTIVE' } }],
      AND: [...availableMaintenanceRule(today).AND,
        { OR: [{ sourceSubcategoryId: null }, { sourceSubcategory: { status: 'ACTIVE' } }] }],
    } });
    if (!fresh) {
      await tx.maintenanceEngineState.update({ where: { id: 'daily' }, data: { ruleCursor: rule.id, customerCursor: null } });
      return { state: 'CONTINUE', processed: 0, issued: 0 };
    }
    const cursor = state.ruleCursor === rule.id ? state.customerCursor ?? '' : '';
    // Preferences and dismissals take this same customer lock. No stale opt-in is used.
    const customers = await tx.$queryRaw`SELECT id FROM "User" WHERE role='CUSTOMER' AND "isVerified"
      AND NOT "customerSuspended" AND NOT "customerRestricted" AND id>${cursor} AND "createdAt"<=${now}
      ORDER BY id LIMIT ${batchSize} FOR UPDATE`;
    let issued = 0;
    for (const customer of customers) issued += await processCustomer(tx, customer.id, fresh, today, now);
    await tx.maintenanceEngineState.update({ where: { id: 'daily' }, data: { ruleCursor: rule.id,
      customerCursor: customers.length === batchSize ? customers.at(-1).id : null } });
    return { state: 'CONTINUE', processed: customers.length, issued };
  }, { timeout: 30000 });
}

// Polling resumes unfinished durable pages; a completed business day is a no-op.
export function startMaintenanceReminderScheduler() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runMaintenanceBatch(); }
    catch { console.error('Maintenance reminder batch unavailable; it will retry.'); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(tick, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
