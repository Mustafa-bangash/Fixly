import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { complaintDTO, validateCaseSession } from './complaintService.js';
import { hasAlignedRelations } from './bookingService.js';
import { signedPrivateEvidence } from './privateEvidence.js';
import { uuid } from './complaintPolicy.js';
export const caseSources = ['COMPLAINT', 'BOOKING_DISPUTE', 'WARRANTY_DISPUTE'];
const statuses = ['ALL', 'ACTIVE', 'SUBMITTED', 'OPEN', 'UNDER_REVIEW', 'ESCALATED', 'RESOLVED', 'CLOSED', 'WITHDRAWN'];
const publicEvents = ['CREATED', 'WITHDRAWN', 'REVIEW_STARTED', 'ESCALATED', 'RESOLVED', 'CLOSED'];
const communication = Object.freeze({ enabled: false, scope: 'CASE', message: 'Case messaging is not available yet.' });
export async function listCases(actor, query = {}) {
  const source = query.source ?? 'ALL', status = query.status ?? 'ALL', page = Number(query.page ?? 1), limit = Number(query.limit ?? 20);
  if (Object.keys(query).some(k => !['source', 'status', 'page', 'limit'].includes(k)) || !['ALL', ...caseSources].includes(source) || !statuses.includes(status) || !Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new AppError('Invalid case filters.');
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    const [result] = await tx.$queryRaw`
      WITH visible AS (
        SELECT c.id, 'COMPLAINT'::text AS source, c.category, c.status::text AS status, c."createdAt",
          NULL::text AS "bookingId", NULL::text AS "claimId",
          (c.status = 'SUBMITTED' AND c."reviewStartedAt" IS NULL) AS "canWithdraw"
        FROM "Complaint" c WHERE c."complainantId" = ${actor.userId}
        UNION ALL
        SELECT d.id, 'BOOKING_DISPUTE', COALESCE(d.kind::text, 'LEGACY_BOOKING_DISPUTE'), d.status::text, d."createdAt", j.id, NULL::text, false
        FROM "Dispute" d JOIN "Job" j ON j.id = d."jobId" JOIN "RepairRequest" r ON r.id = j."requestId" JOIN "Bid" b ON b.id = j."acceptedBidId"
        WHERE r."customerId" = j."customerId" AND b."requestId" = j."requestId" AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
        AND ((${actor.role} = 'CUSTOMER' AND j."customerId" = ${actor.userId}) OR (${actor.role} = 'PROVIDER' AND j."providerId" = ${actor.userId}))
        UNION ALL
        SELECT d.id, 'WARRANTY_DISPUTE', d.reason, d.status::text, d."createdAt", j.id, c.id, false
        FROM "WarrantyDispute" d JOIN "WarrantyClaim" c ON c.id = d."claimId" JOIN "Warranty" w ON w.id = c."warrantyId" JOIN "Job" j ON j.id = w."jobId"
          JOIN "RepairRequest" r ON r.id = j."requestId" JOIN "Bid" b ON b.id = j."acceptedBidId"
        WHERE c."customerId" = j."customerId" AND r."customerId" = j."customerId" AND b."requestId" = j."requestId" AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
        AND ((${actor.role} = 'CUSTOMER' AND j."customerId" = ${actor.userId}) OR (${actor.role} = 'PROVIDER' AND j."providerId" = ${actor.userId}))
      ), filtered AS (
        SELECT * FROM visible WHERE (${source} = 'ALL' OR source = ${source}) AND
        (${status} = 'ALL' OR status = ${status} OR (${status} = 'ACTIVE' AND status IN ('SUBMITTED','OPEN','UNDER_REVIEW','ESCALATED')))
      )
      SELECT (SELECT count(*)::int FROM filtered) AS total,
        COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."createdAt" DESC, p.source, p.id DESC)
          FROM (SELECT * FROM filtered ORDER BY "createdAt" DESC, source, id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}) p), '[]'::jsonb) AS cases`;
    return { cases: result.cases, pagination: { page, limit, total: result.total, totalPages: Math.ceil(result.total / limit) } };
  }, { isolationLevel: 'RepeatableRead' });
}
function timeline(row, events = []) {
  const history = events.filter(e => publicEvents.includes(e.kind)).map(e => ({ id: e.id, kind: e.kind, at: e.createdAt }));
  const add = (kind, at) => { if (at && !history.some(e => e.kind === kind)) history.push({ id: `${kind}:${new Date(at).toISOString()}`, kind, at }); };
  add('CREATED', row.createdAt); add('REVIEW_STARTED', row.reviewStartedAt); add('RESOLVED', row.resolvedAt);
  add('WITHDRAWN', row.withdrawnAt); add(row.status === 'RESOLVED' ? 'RESOLVED' : 'CLOSED', row.closedAt);
  return history.sort((a, b) => +new Date(a.at) - +new Date(b.at) || a.id.localeCompare(b.id));
}
function participant(job, actor) {
  return job && hasAlignedRelations(job) && (actor.role === 'CUSTOMER' ? job.customerId : job.providerId) === actor.userId;
}
const jobInclude = { request: true, acceptedBid: true };
export async function readCase(actor, source, id) {
  if (!caseSources.includes(source) || !uuid(id)) throw new AppError('Case unavailable.', 404);
  return prisma.$transaction(async tx => {
    await validateCaseSession(tx, actor);
    if (source === 'COMPLAINT') {
      const row = await tx.complaint.findFirst({ where: { id, complainantId: actor.userId }, include: { evidence: true, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } });
      if (!row) throw new AppError('Case unavailable.', 404);
      const dto = complaintDTO({ ...row, events: row.events.filter(e => publicEvents.includes(e.kind)) });
      const job = row.requestId && await tx.job.findUnique({ where: { requestId: row.requestId }, include: jobInclude });
      return { ...dto, source, category: row.category, timeline: timeline(row, row.events),
        bookingId: participant(job, actor) && job.providerId === row.providerId ? job.id : null,
        canWithdraw: row.status === 'SUBMITTED' && row.reviewStartedAt === null, communication };
    }
    let row, job, claimId = null;
    if (source === 'BOOKING_DISPUTE') {
      row = await tx.dispute.findUnique({ where: { id }, include: { job: { include: jobInclude } } });
      job = row?.job;
    } else {
      row = await tx.warrantyDispute.findUnique({ where: { id }, include: { evidence: true, claim: { include: { warranty: { include: { job: { include: jobInclude } } } } } } });
      job = row?.claim.warranty.job;
      if (row?.claim.customerId !== job?.customerId) throw new AppError('Case unavailable.', 404);
      claimId = row?.claimId;
    }
    if (!row || !participant(job, actor)) throw new AppError('Case unavailable.', 404);
    return { id: row.id, source, category: source === 'BOOKING_DISPUTE' ? row.kind ?? 'LEGACY_BOOKING_DISPUTE' : row.reason,
      reason: row.reason, description: row.description, status: row.status, createdAt: row.createdAt,
      bookingId: job.id, claimId, canWithdraw: false, timeline: timeline(row), communication,
      evidence: source === 'WARRANTY_DISPUTE' ? signedPrivateEvidence(row.evidence, (batchId, index) => `fixly/warranty-dispute-evidence/${batchId}/${index + 1}`) : null };
  }, { isolationLevel: 'RepeatableRead' });
}
