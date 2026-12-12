import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { isRepairRequestId } from './providerRequestEligibility.js';
import { businessDay, dateOnly, defaultMaintenancePreferences, reminderKinds } from './maintenancePolicy.js';

export async function lockReminderCustomer(tx, actor) {
  if (actor.role !== 'CUSTOMER' || !actor.userId) throw new AppError('Customer access required.', 403);
  const [user] = await tx.$queryRaw`SELECT id,"tokenVersion" FROM "User" WHERE id=${actor.userId}
    AND role='CUSTOMER' AND "isVerified" AND NOT "customerSuspended" FOR UPDATE`;
  if (!user || user.tokenVersion !== actor.session?.tokenVersion ||
      (actor.session.expiresAt != null && actor.session.expiresAt <= Date.now())) {
    throw new AppError('Authentication required.', 401);
  }
}

export async function maintenancePreferences(tx, customerId) {
  const preferences = defaultMaintenancePreferences();
  for (const row of await tx.maintenancePreference.findMany({ where: { customerId } })) {
    preferences[row.kind] = { inApp: row.inApp, email: row.email, emailConsentAt: row.emailConsentAt };
  }
  return preferences;
}

export async function getMaintenancePreferences(actor) {
  return prisma.$transaction(async tx => {
    await lockReminderCustomer(tx, actor);
    return { preferences: await maintenancePreferences(tx, actor.userId) };
  });
}

export async function updateMaintenancePreferences(actor, body) {
  const input = body?.preferences;
  if (!body || Array.isArray(body) || Object.keys(body).some(key => key !== 'preferences') ||
      !input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length ||
      Object.keys(input).some(kind => !reminderKinds.includes(kind))) throw new AppError('Invalid reminder preferences.');
  for (const value of Object.values(input)) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length ||
        Object.keys(value).some(key => !['inApp', 'email', 'emailConsent'].includes(key)) ||
        Object.values(value).some(item => typeof item !== 'boolean') ||
        (value.email === true && value.emailConsent !== true) ||
        (value.emailConsent !== undefined && (value.email !== true || value.emailConsent !== true))) {
      throw new AppError('Use boolean channel preferences; enabling email requires explicit emailConsent: true.');
    }
  }
  return prisma.$transaction(async tx => {
    await lockReminderCustomer(tx, actor);
    const preferences = await maintenancePreferences(tx, actor.userId);
    for (const [kind, patch] of Object.entries(input)) {
      const before = preferences[kind];
      const value = { inApp: patch.inApp ?? before.inApp, email: patch.email ?? before.email,
        emailConsentAt: patch.email === false ? null : patch.email === true ? before.emailConsentAt ?? new Date() : before.emailConsentAt };
      await tx.maintenancePreference.upsert({ where: { customerId_kind: { customerId: actor.userId, kind } },
        create: { customerId: actor.userId, kind, ...value }, update: value });
      if (!value.email) await tx.maintenanceEmailDispatch.updateMany({
        where: { state: 'READY', delivery: { cycle: { customerId: actor.userId, kind } } }, data: { state: 'CANCELLED' },
      });
      if (!value.email) await tx.maintenanceDelivery.updateMany({
        where: { cycle: { customerId: actor.userId, kind }, emailState: 'PREPARED' }, data: { emailState: 'CANCELLED' },
      });
      if (!value.email && !value.inApp) await tx.maintenanceCycle.updateMany({
        where: { customerId: actor.userId, kind, followUpStatus: 'PENDING' }, data: { followUpStatus: 'SUPPRESSED' },
      });
    }
    return { preferences: await maintenancePreferences(tx, actor.userId) };
  });
}

export function availableMaintenanceRule(day) {
  return { active: true, startsOn: { lte: dateOnly(day) },
    AND: [{ OR: [{ endsOn: null }, { endsOn: { gte: dateOnly(day) } }] },
      { OR: [{ targetSubcategoryId: null }, { targetSubcategory: { status: 'ACTIVE' } }] }],
    targetCategory: { status: 'ACTIVE' } };
}

export async function listMaintenanceNotifications(actor, query = {}) {
  const page = Number(query.page ?? 1), limit = Number(query.limit ?? 20), state = query.state ?? 'ACTIVE';
  if (Object.keys(query).some(key => !['page', 'limit', 'state', 'kind'].includes(key)) ||
      !/^[1-9]\d*$/.test(String(query.page ?? 1)) || !/^[1-9]\d*$/.test(String(query.limit ?? 20)) ||
      !Number.isSafeInteger(page) || page > 100000 || !Number.isSafeInteger(limit) || limit > 100 ||
      !['ACTIVE', 'DISMISSED', 'ALL'].includes(state) || (query.kind !== undefined && !reminderKinds.includes(query.kind))) {
    throw new AppError('Invalid reminder notification filters.');
  }
  return prisma.$transaction(async tx => {
    await lockReminderCustomer(tx, actor);
    const where = { notificationId: { not: null }, cycle: { customerId: actor.userId,
      ...(query.kind && { kind: query.kind }), ...(state !== 'ALL' && { dismissedAt: state === 'ACTIVE' ? null : { not: null } }),
      rule: availableMaintenanceRule(businessDay(new Date())) } };
    const total = await tx.maintenanceDelivery.count({ where });
    const unreadCount = await tx.maintenanceDelivery.count({ where: { ...where, notification: { isRead: false } } });
    const rows = await tx.maintenanceDelivery.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit, skip: (page - 1) * limit, include: { notification: { select: { isRead: true } }, cycle: { include: { rule: {
        include: { targetCategory: { select: { id: true, name: true } }, targetSubcategory: { select: { id: true, name: true } } },
      } } } } });
    return { notifications: rows.map(row => ({ id: row.notificationId, kind: row.cycle.kind, phase: row.phase,
      isRead: row.notification.isRead, createdAt: row.createdAt, dueOn: row.cycle.dueOn, dismissedAt: row.cycle.dismissedAt,
      category: row.cycle.rule.targetCategory, service: row.cycle.rule.targetSubcategory })),
    unreadCount, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function dismissMaintenanceNotification(actor, id) {
  if (!isRepairRequestId(id)) throw new AppError('Reminder notification unavailable.', 404);
  return prisma.$transaction(async tx => {
    await lockReminderCustomer(tx, actor);
    const delivery = await tx.maintenanceDelivery.findFirst({ where: { notificationId: id, cycle: { customerId: actor.userId } }, include: { cycle: true } });
    if (!delivery) throw new AppError('Reminder notification unavailable.', 404);
    await tx.maintenanceCycle.update({ where: { id: delivery.cycleId }, data: {
      dismissedAt: delivery.cycle.dismissedAt ?? new Date(),
      ...(delivery.cycle.followUpStatus === 'PENDING' && { followUpStatus: 'SUPPRESSED' }),
    } });
    await tx.maintenanceEmailDispatch.updateMany({ where: { state: 'READY', delivery: { cycleId: delivery.cycleId } }, data: { state: 'CANCELLED' } });
    await tx.maintenanceDelivery.updateMany({ where: { cycleId: delivery.cycleId, emailState: 'PREPARED' }, data: { emailState: 'CANCELLED' } });
    await tx.notification.updateMany({ where: { userId: actor.userId, maintenanceDelivery: { cycleId: delivery.cycleId } }, data: { isRead: true } });
    return { id, dismissed: true };
  });
}

export async function readMaintenanceNotification(actor, id) {
  if (!isRepairRequestId(id)) throw new AppError('Reminder notification unavailable.', 404);
  return prisma.$transaction(async tx => {
    await lockReminderCustomer(tx, actor);
    const row = await tx.maintenanceDelivery.findFirst({ where: { notificationId: id,
      cycle: { customerId: actor.userId, dismissedAt: null, rule: availableMaintenanceRule(businessDay(new Date())) } } });
    if (!row) throw new AppError('Reminder notification unavailable.', 404);
    await tx.notification.updateMany({ where: { id, userId: actor.userId }, data: { isRead: true } });
    return { id, isRead: true };
  });
}
