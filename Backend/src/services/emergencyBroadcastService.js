import { randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { lockEligibleBidProvider, providerRequestEligibility } from './providerRequestEligibility.js';

export async function runEmergencyBroadcastBatch({ client = prisma, batchSize = 25 } = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('Invalid broadcast batch size');
  return client.$transaction(async tx => {
    const [gate] = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(671246,1) AS acquired`;
    if (!gate.acquired) return { state: 'BUSY', issued: 0 };
    const job = await tx.emergencyBroadcastJob.findFirst({ where: { state: 'PENDING' },
      orderBy: [{ createdAt: 'asc' }, { requestId: 'asc' }] });
    if (!job) return { state: 'IDLE', issued: 0 };
    await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id=${job.requestId} FOR UPDATE`;
    const request = await tx.repairRequest.findUniqueOrThrow({ where: { id: job.requestId },
      select: { id: true, isEmergency: true, status: true, biddingDeadline: true, categoryId: true, serviceArea: true, job: { select: { id: true } }, bids: { where: { status: 'ACCEPTED' }, take: 1, select: { id: true } } } });
    const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
    if (!request.isEmergency || request.status !== 'OPEN' || request.job || request.bids.length || !request.biddingDeadline || request.biddingDeadline <= now) {
      await tx.emergencyBroadcastJob.update({ where: { requestId: job.requestId }, data: { state: 'SUPPRESSED' } });
      return { state: 'SUPPRESSED', issued: 0 };
    }
    const candidates = await tx.providerProfile.findMany({ where: {
      userId: { gt: job.providerCursor }, emergencyAvailable: true, isVerified: true, serviceCity: request.serviceArea,
      user: { role: 'PROVIDER', isVerified: true, providerModerationState: 'ACTIVE', createdAt: { lte: job.createdAt } },
      skills: { some: { categoryId: request.categoryId, removedAt: null, verificationStatus: 'APPROVED' } },
    }, orderBy: { userId: 'asc' }, take: batchSize, select: { userId: true } });
    let issued = 0;
    for (const { userId } of candidates) {
      if (!await lockEligibleBidProvider(tx, { providerId: userId, categoryId: request.categoryId, isEmergency: true, serviceArea: request.serviceArea })) continue;
      const [{ cutoff }] = await tx.$queryRaw`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS cutoff`;
      if (!await tx.repairRequest.findFirst({ where: { id: request.id, ...providerRequestEligibility([request.categoryId], cutoff, userId) }, select: { id: true } })) continue;
      // A final DB-clock guard includes time spent waiting for provider eligibility locks.
      const rows = await tx.$queryRaw`
        INSERT INTO "RequestBroadcast" (id,"requestId","providerId","notifiedAt")
        SELECT ${randomUUID()},id,${userId},clock_timestamp() AT TIME ZONE 'UTC'
        FROM "RepairRequest" WHERE id=${request.id} AND status='OPEN' AND "isEmergency"
          AND "biddingDeadline">clock_timestamp() AT TIME ZONE 'UTC'
          AND NOT EXISTS (SELECT FROM "Bid" WHERE status='ACCEPTED' AND "requestId"=${request.id})
          AND NOT EXISTS (SELECT FROM "Job" WHERE "requestId"=${request.id})
        ON CONFLICT ("requestId","providerId") DO NOTHING RETURNING id`;
      if (!rows.length) continue;
      const notice = await tx.notification.create({ data: { userId, type: 'STATUS_CHANGE',
        payload: { emergency: true, eventKind: 'REQUEST', requestId: request.id } } });
      await tx.emergencyNotificationDelivery.create({ data: { notificationId: notice.id, userId, requestId: request.id,
        eventKind: 'REQUEST', subjectId: request.id } });
      issued++;
    }
    await tx.emergencyBroadcastJob.update({ where: { requestId: job.requestId }, data: {
      providerCursor: candidates.at(-1)?.userId ?? job.providerCursor,
      state: candidates.length < batchSize ? 'COMPLETE' : 'PENDING',
    } });
    return { state: candidates.length < batchSize ? 'COMPLETE' : 'CONTINUE', issued };
  }, { timeout: 30000 });
}
