import { dispatchLifecycle } from './customerAlertService.js';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { validateCaseSession } from './complaintService.js';
import { visibleCasesSql } from './caseVisibility.js';
import { uuid } from './complaintPolicy.js';
export async function listCaseNotifications(actor, query = {}) {
  const state = query.state ?? 'ALL', page = Number(query.page ?? 1), limit = Number(query.limit ?? 20);
  if (Object.keys(query).some(k => !['state','page','limit'].includes(k)) || !['ALL','UNREAD','READ'].includes(state) || !Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new AppError('Invalid notification filters.');
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    const [result] = await tx.$queryRaw`
      WITH visible AS (${visibleCasesSql(actor)}), owned AS (
        SELECT n.id,n."isRead",v.category IN ('CUSTOMER_PAYMENT_CONCERN','PROVIDER_PAYMENT_CONCERN') AND v.source='BOOKING_DISPUTE' AS "paymentConcern",d.source,d."caseId",d."eventKind",d."createdAt"
        FROM "CaseNotificationDelivery" d JOIN "Notification" n ON n.id=d."notificationId" AND n."userId"=d."userId"
        JOIN visible v ON v.id=d."caseId" AND v.source=d.source WHERE d."userId"=${actor.userId} AND n.type::text='CASE_UPDATE'
      ), filtered AS (SELECT * FROM owned WHERE ${state}='ALL' OR (${state}='READ' AND "isRead") OR (${state}='UNREAD' AND NOT "isRead"))
      SELECT (SELECT count(*)::int FROM owned WHERE NOT "isRead") AS "unreadCount", (SELECT count(*)::int FROM filtered) AS total,
       COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."createdAt" DESC,p.id DESC) FROM
        (SELECT * FROM filtered ORDER BY "createdAt" DESC,id DESC LIMIT ${limit} OFFSET ${(page-1)*limit}) p),'[]'::jsonb) AS notifications`;
    return { notifications: result.notifications, unreadCount: result.unreadCount, pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total/limit) } };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function readCaseNotification(actor, id, body = {}) {
  if (!uuid(id)) throw new AppError('Notification unavailable.',404);
  if (!body || Object.keys(body).length) throw new AppError('Read action takes no fields.');
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx,actor);
    const rows = await tx.$queryRaw`
      WITH visible AS (${visibleCasesSql(actor)})
      SELECT n.id FROM "Notification" n JOIN "CaseNotificationDelivery" d ON d."notificationId"=n.id AND d."userId"=n."userId"
      JOIN visible v ON v.id=d."caseId" AND v.source=d.source
      WHERE n.id=${id} AND n."userId"=${actor.userId} AND n.type::text='CASE_UPDATE' FOR UPDATE OF n`;
    if (!rows.length) throw new AppError('Notification unavailable.',404);
    const changed = await tx.notification.updateMany({ where: { id,userId:actor.userId,isRead:false },data:{isRead:true} });
    if (changed.count) await tx.caseNotificationDelivery.update({ where:{notificationId:id},data:{dispatchedAt:null,availableAt:new Date(),revision:{increment:1}} });
    return { id,isRead:true };
  });
}
export async function canSeeCaseNotification(socketActor, source, id) {
  const rows=await prisma.$queryRaw`WITH visible AS (${visibleCasesSql({ userId:socketActor.id, role:socketActor.role })}) SELECT id FROM visible WHERE id=${id} AND source=${source} LIMIT 1`;
  return rows.length > 0;
}
// Durable rows are committed by source triggers; only post-commit invalidations happen here.
export async function dispatchCaseNotifications(publish) {
  const now=new Date();
  const rows=await prisma.$queryRaw`UPDATE "CaseNotificationDelivery" SET "availableAt"=${new Date(+now+30000)},attempts=attempts+1
    WHERE "notificationId" IN (SELECT "notificationId" FROM "CaseNotificationDelivery" WHERE "dispatchedAt" IS NULL AND "availableAt"<=${now}
     ORDER BY "availableAt","notificationId" LIMIT 50 FOR UPDATE SKIP LOCKED) RETURNING *`;
  for (const row of rows) {
    const identity={notificationId:row.notificationId,revision:row.revision,attempts:row.attempts,dispatchedAt:null};
    try {
      await publish(row);
      await prisma.caseNotificationDelivery.updateMany({where:identity,data:{dispatchedAt:new Date()}});
    } catch {
      await prisma.caseNotificationDelivery.updateMany({where:identity,data:{availableAt:new Date(Date.now()+Math.min(60000,1000*2**Math.min(row.attempts,6)))}});
    }
  }
}
export function startCaseNotificationDelivery(publish) {
  let running=false;
  const tick=async()=>{if(running)return;running=true;try{await Promise.all([dispatchCaseNotifications(publish), dispatchLifecycle(publish)]);}catch{console.error('Case notification dispatch unavailable');}finally{running=false;}};
  void tick(); const timer=setInterval(tick,1000); timer.unref(); return ()=>clearInterval(timer);
}
