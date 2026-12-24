import { runEmergencyDeadlineBatch } from './emergencyDeadlineService.js';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { validateCaseSession } from './complaintService.js';
import { isRepairRequestId, providerRequestEligibility } from './providerRequestEligibility.js';
import { runEmergencyBroadcastBatch } from './emergencyBroadcastService.js';

const include = { notification: { select: { isRead: true } }, request: { select: {
  id: true, customerId: true, categoryId: true, status: true, isEmergency: true, emergencyType: true,
  serviceArea: true, biddingDeadline: true, category: { select: { name: true } },
} }, bid: { select: { id: true, requestId: true, providerId: true } },
booking: { select: { id: true, requestId: true, providerId: true, customerId: true, acceptedBidId: true } } };

const recipientRole = kind => ['BID', 'NO_BIDS'].includes(kind) ? 'CUSTOMER' : 'PROVIDER';

async function projection(tx, row, actor) {
  const request = row.request;
  let target = null, message = 'This emergency update is no longer available.';
  if (row.eventKind === 'REQUEST' && actor.role === 'PROVIDER') {
    const [{ cutoff }] = await tx.$queryRaw`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS cutoff`;
    if (await tx.repairRequest.findFirst({ where: { id: row.requestId, bids: { none: { status: 'ACCEPTED' } },
      ...providerRequestEligibility([request.categoryId], cutoff, actor.userId) }, select: { id: true } })) {
      target = { view: 'PROVIDER_REQUEST', id: row.requestId };
      message = 'Review the emergency request. Opening it does not commit you to bid.';
    } else message = 'This request has expired, is unavailable, or you are no longer eligible. No action is required.';
  } else if (row.eventKind === 'NO_BIDS' && actor.role === 'CUSTOMER' && request.customerId === actor.userId) {
    message = 'Emergency bidding ended with no pending offers.';
    if (request.status === 'BIDDING_CLOSED') {
      target = { view: 'CUSTOMER_OFFERS', id: row.requestId };
      message += ' You can cancel this request and create another if needed.';
    } else message += ' This request is no longer open for selection.';
  } else if (row.eventKind === 'BID' && actor.role === 'CUSTOMER' && request.customerId === actor.userId &&
      row.bid?.requestId === request.id) {
    if (!['CANCELLED','EXPIRED','SUSPENDED','DEACTIVATED'].includes(request.status)) {
      target = { view: 'CUSTOMER_OFFERS', id: row.requestId };
      const [{ cutoff }] = await tx.$queryRaw`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS cutoff`;
      message = request.biddingDeadline && +request.biddingDeadline <= +cutoff
        ? 'Bidding has ended. You can review existing offers.' : 'A provider submitted an emergency offer. Review it before making a selection.';
    } else message = 'This emergency request is closed or unavailable. No offer has been accepted by opening this alert.';
  } else if (row.eventKind === 'ACCEPTED' && actor.role === 'PROVIDER' &&
      row.booking?.providerId === actor.userId && row.booking.requestId === request.id &&
      row.booking.customerId === request.customerId && row.booking.acceptedBidId === row.bidId) {
    target = { view: 'PROVIDER_BOOKING', id: row.bookingId };
    message = 'The customer accepted your emergency bid. Review the existing booking.';
  }
  return { id: row.notificationId, eventKind: row.eventKind, isRead: row.notification.isRead,
    createdAt: row.createdAt, emergencyType: request.emergencyType, category: request.category.name,
    serviceArea: request.serviceArea, biddingDeadline: request.biddingDeadline,
    requestStatus: request.status, available: target !== null, target, message };
}
function owned(actor, id) { return { ...(id && { notificationId: id }), userId: actor.userId, notification: { userId: actor.userId } }; }

export async function listEmergencyNotifications(actor, query = {}) {
  const page = Number(query.page ?? 1), limit = Number(query.limit ?? 10), state = query.state ?? 'ALL';
  if (Object.keys(query).some(key => !['page','limit','state'].includes(key)) ||
      !/^[1-9]\d*$/.test(String(query.page ?? 1)) || !/^[1-9]\d*$/.test(String(query.limit ?? 10)) ||
      !Number.isSafeInteger(page) || page > 100000 || !Number.isSafeInteger(limit) || limit > 50 ||
      !['ALL','UNREAD','READ'].includes(state)) throw new AppError('Invalid emergency notification filters.');
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    const where = { ...owned(actor), ...(state !== 'ALL' && { notification: { userId: actor.userId, isRead: state === 'READ' } }) };
    const total = await tx.emergencyNotificationDelivery.count({ where });
    const unreadCount = await tx.emergencyNotificationDelivery.count({ where: { ...owned(actor), notification: { userId: actor.userId, isRead: false } } });
    const rows = await tx.emergencyNotificationDelivery.findMany({ where, include,
      orderBy: [{ createdAt: 'desc' }, { notificationId: 'desc' }], skip: (page - 1) * limit, take: limit });
    const notifications = [];
    for (const row of rows) notifications.push(await projection(tx, row, actor));
    return { notifications, unreadCount, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function getEmergencyNotification(actor, id) {
  if (!isRepairRequestId(id)) throw new AppError('Notification unavailable.', 404);
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    const row = await tx.emergencyNotificationDelivery.findFirst({ where: owned(actor, id), include });
    if (!row) throw new AppError('Notification unavailable.', 404);
    return { notification: await projection(tx, row, actor) };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function readEmergencyNotification(actor, id, body = {}) {
  if (!isRepairRequestId(id)) throw new AppError('Notification unavailable.', 404);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new AppError('Read action takes no fields.');
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    if (!await tx.emergencyNotificationDelivery.findFirst({ where: owned(actor, id), select: { notificationId: true } }))
      throw new AppError('Notification unavailable.', 404);
    const changed = await tx.notification.updateMany({ where: { id, userId: actor.userId, isRead: false }, data: { isRead: true } });
    if (changed.count) await tx.emergencyNotificationDelivery.update({ where: { notificationId: id },
      data: { dispatchedAt: null, availableAt: new Date(), revision: { increment: 1 } } });
    return { id, isRead: true };
  });
}
export async function canReceiveEmergencyNotification(actor, id, client = prisma) {
  const row = await client.emergencyNotificationDelivery.findFirst({ where: { notificationId: id, userId: actor.id, notification: { userId: actor.id } }, include });
  if (!row || actor.role !== recipientRole(row.eventKind)) return false;
  // Initial unavailable opportunities are suppressed; read revisions still invalidate owned counts.
  return row.eventKind !== 'REQUEST' || row.revision > 0 || (await projection(client, row, { userId: actor.id, role: actor.role })).available;
}
export async function dispatchEmergencyNotifications(publish, { client = prisma, batchSize = 25 } = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('Invalid dispatch batch size');
  const rows = await client.$queryRaw`
    UPDATE "EmergencyNotificationDelivery" SET "availableAt"=clock_timestamp()+interval '30 seconds',attempts=attempts+1
    WHERE "notificationId" IN (SELECT "notificationId" FROM "EmergencyNotificationDelivery"
      WHERE "dispatchedAt" IS NULL AND "availableAt"<=clock_timestamp()
      ORDER BY "availableAt","notificationId" LIMIT ${batchSize} FOR UPDATE SKIP LOCKED) RETURNING *`;
  for (const row of rows) {
    const where = { notificationId: row.notificationId, revision: row.revision, attempts: row.attempts, dispatchedAt: null };
    try {
      if (await canReceiveEmergencyNotification({ id: row.userId, role: recipientRole(row.eventKind) }, row.notificationId, client)) await publish(row);
      await client.emergencyNotificationDelivery.updateMany({ where, data: { dispatchedAt: new Date() } });
    } catch {
      await client.emergencyNotificationDelivery.updateMany({ where,
        data: { availableAt: new Date(Date.now() + Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6))) } });
    }
  }
  return { processed: rows.length };
}
export function startEmergencyNotificationDelivery(publish) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runEmergencyDeadlineBatch(); }
    catch { console.error('Emergency deadline processing unavailable.'); }
    try { await runEmergencyBroadcastBatch(); await dispatchEmergencyNotifications(publish); }
    catch { console.error('Emergency notification delivery unavailable.'); }
    finally { running = false; }
  };
  void tick(); const timer = setInterval(tick, 1000); timer.unref();
  return () => clearInterval(timer);
}
