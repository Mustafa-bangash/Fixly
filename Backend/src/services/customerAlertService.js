import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { validateCaseSession } from './complaintService.js';
import { visibleCasesSql } from './caseVisibility.js';
import { uuid } from './complaintPolicy.js';
import { availableMaintenanceRule } from './maintenanceReminderService.js';
import { businessDay } from './maintenancePolicy.js';

export async function listLifecycle(actor, query) {
  const { state = 'ALL' } = query;
  const page = Number(query.page ?? 1), limit = Number(query.limit ?? 10);
  if (Object.keys(query).some(k => !['page', 'limit', 'state'].includes(k)) ||
      !['ALL', 'UNREAD'].includes(state) || !Number.isSafeInteger(page) || page < 1 || page > 100000 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new AppError('Invalid notification filters.', 400);
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    const [result] = await tx.$queryRaw`
      WITH owned AS (
        SELECT id,"isRead","createdAt" AT TIME ZONE 'UTC' AS "createdAt",
          payload->>'eventKind' AS "eventKind",payload->>'requestId' AS "requestId",
          payload->>'bookingId' AS "bookingId",payload->>'claimId' AS "claimId"
        FROM "Notification" WHERE "userId"=${actor.userId} AND payload->>'channel'='lifecycle'
      ), filtered AS (SELECT * FROM owned WHERE ${state}='ALL' OR NOT "isRead")
      SELECT (SELECT count(*)::int FROM owned WHERE NOT "isRead") AS "unreadCount",
        (SELECT count(*)::int FROM filtered) AS total,
        COALESCE((SELECT jsonb_agg(p ORDER BY "createdAt" DESC,id DESC) FROM
          (SELECT * FROM filtered ORDER BY "createdAt" DESC,id DESC LIMIT ${limit} OFFSET ${(page-1)*limit}) p),'[]'::jsonb) AS notifications`;
    // Resolve the destination using the same ordering and default page size
    // as My Warranties, including older bookings beyond the first page.
    const warrantyRows = result.notifications.filter(row => row.claimId || row.eventKind === 'WARRANTY_ACTIVE');
    if (warrantyRows.length) {
      const pages = await tx.$queryRaw`
        SELECT id, page FROM (
          SELECT j.id, (1 + (row_number() OVER (ORDER BY j."confirmedAt" DESC,j.id DESC)-1)/20)::int AS page
          FROM "Job" j WHERE j."customerId"=${actor.userId} AND (j."warrantyDays">0 OR
            EXISTS (SELECT 1 FROM "Warranty" w WHERE w."jobId"=j.id))
        ) ranked WHERE id=ANY(${warrantyRows.map(row => row.bookingId)}::text[])`;
      for (const row of warrantyRows) row.warrantyPage = pages.find(p => p.id === row.bookingId)?.page;
    }
    return { notifications: result.notifications, unreadCount: result.unreadCount,
      pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) } };
  });
}

export async function readAlerts(actor, id) {
  if (id !== undefined && !uuid(id)) throw new AppError('Notification unavailable.', 404);
  const userId = actor.userId;
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    if (id !== undefined) {
      const rows = await tx.$queryRaw`SELECT id FROM "Notification"
        WHERE id=${id} AND "userId"=${userId} AND payload->>'channel'='lifecycle' FOR UPDATE`;
      if (!rows.length) throw new AppError('Notification unavailable.', 404);
    }
    await tx.$executeRaw`UPDATE "Notification" SET "isRead"=true, payload=(payload - 'lease') || '{"pending":true}'::jsonb
      WHERE "userId"=${userId} AND payload->>'channel'='lifecycle' AND NOT "isRead"
        AND (${id === undefined} OR id=${id ?? ''})`;
    if (id !== undefined) return { id, isRead: true };

    // Match the other three inbox projections. Never acknowledge unrelated
    // moderation records, hidden cases or dismissed reminders.
    await tx.$executeRaw`WITH visible AS (${visibleCasesSql(actor)}), changed AS (
      UPDATE "Notification" n SET "isRead"=true FROM "CaseNotificationDelivery" d
      JOIN visible v ON v.id=d."caseId" AND v.source=d.source
      WHERE d."notificationId"=n.id AND d."userId"=${userId} AND n."userId"=d."userId"
        AND n.type='CASE_UPDATE' AND NOT n."isRead" RETURNING n.id
    ) UPDATE "CaseNotificationDelivery" SET "dispatchedAt"=NULL,"availableAt"=now(),revision=revision+1
      WHERE "notificationId" IN (SELECT id FROM changed)`;
    await tx.$executeRaw`WITH changed AS (
      UPDATE "Notification" n SET "isRead"=true FROM "EmergencyNotificationDelivery" d
      WHERE d."notificationId"=n.id AND d."userId"=${userId} AND n."userId"=d."userId" AND NOT n."isRead" RETURNING n.id
    ) UPDATE "EmergencyNotificationDelivery" SET "dispatchedAt"=NULL,"availableAt"=now(),revision=revision+1
      WHERE "notificationId" IN (SELECT id FROM changed)`;
    await tx.notification.updateMany({ where: { userId, isRead: false, maintenanceDelivery: {
      cycle: { customerId: userId, dismissedAt: null, rule: availableMaintenanceRule(businessDay(new Date())) },
    } }, data: { isRead: true } });
    return { isRead: true };
  });
}

// Lease only committed rows. A read during publication changes isRead and
// leaves a fresh invalidation pending. Clients always reconcile via REST.
export async function dispatchLifecycle(publish) {
  const lease = Date.now() + 30000;
  const rows = await prisma.$queryRaw`UPDATE "Notification"
    SET payload=payload || jsonb_build_object('lease',${lease}::bigint)
    WHERE id IN (SELECT id FROM "Notification" WHERE payload->>'channel'='lifecycle'
      AND payload->>'pending'='true' AND COALESCE((payload->>'lease')::bigint,0)<=${Date.now()}
      ORDER BY "createdAt",id LIMIT 100 FOR UPDATE SKIP LOCKED)
    RETURNING id,"userId","isRead"`;
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.userId)) groups.set(row.userId, []);
    groups.get(row.userId).push(row);
  }
  for (const [userId, notices] of groups) {
    try {
      await publish({ userId, lifecycle: true });
      await prisma.$executeRaw`UPDATE "Notification" n SET payload=payload - 'pending' - 'lease'
        FROM jsonb_to_recordset(${JSON.stringify(notices)}::jsonb) AS sent(id text,"isRead" boolean)
        WHERE n.id=sent.id AND n."isRead"=sent."isRead" AND (n.payload->>'lease')::bigint=${lease}`;
    } catch { console.error('Customer notification delivery will retry'); }
  }
}
