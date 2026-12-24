import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';

export async function runEmergencyDeadlineBatch({ client = prisma, batchSize = 25 } = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new RangeError('Invalid deadline batch size');
  return client.$transaction(async tx => {
    const locked = await tx.$queryRaw`
      SELECT r.id FROM "RepairRequest" r
      WHERE r."isEmergency" AND r.status = 'OPEN'
        AND r."biddingDeadline" <= (statement_timestamp() AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT FROM "Job" j WHERE j."requestId" = r.id)
        AND NOT EXISTS (SELECT FROM "Bid" b WHERE b."requestId" = r.id AND b.status = 'ACCEPTED')
      ORDER BY r."biddingDeadline", r.id LIMIT ${batchSize} FOR UPDATE OF r SKIP LOCKED`;
    if (!locked.length) return 0;

    // Fresh snapshot after request locks, shared with bidding, cancellation and acceptance.
    const rows = await tx.repairRequest.findMany({
      where: { id: { in: locked.map(row => row.id) }, status: 'OPEN', isEmergency: true,
        job: null, bids: { none: { status: 'ACCEPTED' } } },
      select: { id: true, customerId: true, bids: { where: { status: 'PENDING' }, take: 1, select: { id: true } } },
    });
    await tx.repairRequest.updateMany({ where: { id: { in: rows.map(row => row.id) } }, data: { status: 'BIDDING_CLOSED' } });
    const events = rows.filter(row => !row.bids.length).map(row => ({
      notificationId: randomUUID(), userId: row.customerId, requestId: row.id, subjectId: row.id, eventKind: 'NO_BIDS',
    }));
    if (events.length) {
      await tx.notification.createMany({ data: events.map(({ notificationId, userId, requestId, eventKind }) => ({
        id: notificationId, userId, type: 'STATUS_CHANGE', payload: { emergency: true, requestId, eventKind },
      })) });
      await tx.emergencyNotificationDelivery.createMany({ data: events });
    }
    return rows.length;
  }, { isolationLevel: 'ReadCommitted' });
}
