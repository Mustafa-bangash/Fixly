import { createHash } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { providerAccessDenied } from './providerModerationPolicy.js';
import { normalizeComplaint, activeStatuses, categories, uuid } from './complaintPolicy.js';
import { validatePhoto } from './validatedPhoto.js';
import { evidenceLeaseMs, evidenceCleanupMs, requirePrivateEvidenceStorage, uploadPrivateEvidence, signedPrivateEvidence, cleanPrivateEvidence } from './privateEvidence.js';
const assetId = (id, index) => `fixly/complaint-evidence/${id}/${index + 1}`;
export const cleanComplaintEvidence = () => cleanPrivateEvidence('complaint');
const include = { evidence: true, events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } };
const conflict = () => new AppError('An active complaint or submission already exists for this interaction.', 409);
export function complaintDTO(c) {
  return { id: c.id, category: c.category, description: c.description, context: { type: c.contextType, ...(c.sourceId && { id: c.sourceId }) }, reportedUserId: c.reportedUserId, status: c.status, createdAt: c.createdAt, withdrawnAt: c.withdrawnAt, reviewStartedAt: c.reviewStartedAt, closedAt: c.closedAt,
    evidence: signedPrivateEvidence(c.evidence, assetId), events: c.events?.map(e => ({ id: e.id, kind: e.kind, createdAt: e.createdAt })) };
}
async function session(tx, actor) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.userId} FOR SHARE`;
  const u = await tx.user.findUnique({
    where: { id: actor.userId },
    select: { role: true, isVerified: true, tokenVersion: true, customerSuspended: true, providerModerationState: true },
  });
  if (!u || !['CUSTOMER', 'PROVIDER'].includes(u.role) || u.role !== actor.role || !u.isVerified || u.tokenVersion !== actor.session?.tokenVersion || (actor.session?.expiresAt !== undefined && actor.session.expiresAt <= Date.now()) || (u.role === 'CUSTOMER' && u.customerSuspended) || providerAccessDenied(u)) throw new AppError('Session expired.', 401);
}
async function resolve(tx, actor, input) {
  if (input.context.type === 'PLATFORM') { await session(tx, actor); return { contextType: 'PLATFORM', snapshot: { version: 1 } }; }
  const { type, id } = input.context;
  const model = { BOOKING: 'job', BID: 'bid', CONVERSATION: 'conversation' }[type];
  const first = await tx[model].findUnique({ where: { id } });
  if (!first) throw new AppError('Interaction unavailable.', 404);
  await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${first.requestId} FOR SHARE`;
  const table = { BOOKING: 'Job', BID: 'Bid', CONVERSATION: 'Conversation' }[type];
  await tx.$queryRawUnsafe(`SELECT id FROM "${table}" WHERE id = $1 FOR SHARE`, id);
  const source = await tx[model].findUnique({ where: { id }, include: { request: true, ...(type === 'BOOKING' && { acceptedBid: true }) } });
  if (!source || source.requestId !== first.requestId) throw new AppError('Interaction unavailable.', 404);
  const customerId = source.request.customerId, providerId = source.providerId;
  if ((actor.role === 'CUSTOMER' ? customerId : providerId) !== actor.userId || (source.customerId && source.customerId !== customerId)) throw new AppError('Interaction unavailable.', 404);
  if (type === 'BOOKING' && (source.acceptedBid.requestId !== source.requestId || source.acceptedBid.providerId !== providerId || source.acceptedBid.status !== 'ACCEPTED')) throw new AppError('Interaction unavailable.', 404);
  const reportedUserId = actor.role === 'CUSTOMER' ? providerId : customerId;
  if (input.reportedUserId && input.reportedUserId !== reportedUserId) throw new AppError('Reported user does not match the interaction.');
  if (type === 'CONVERSATION') {
    const bid = await tx.bid.findFirst({ where: { requestId: source.requestId, providerId } });
    const message = await tx.message.findFirst({ where: { conversationId: id, senderId: reportedUserId } });
    if (!bid && !message) throw new AppError('No qualifying marketplace interaction.', 404);
  }
  await session(tx, actor);
  return { contextType: type, sourceId: id, requestId: source.requestId, providerId, reportedUserId, interactionKey: `REQUEST_PROVIDER:${source.requestId}:${providerId}`, snapshot: { version: 1, customerId, providerId, requestId: source.requestId, proofType: type, proofId: id } };
}
async function locked(actor, fn) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${actor.userId}, 4917))::text`;
    return fn(tx);
  });
}
const hash = value => createHash('sha256').update(value).digest('hex');
function keyCheck(key) { if (!uuid(key)) throw new AppError('A UUID Idempotency-Key is required.'); }
async function replayOrGuard(tx, actor, input, context, payloadHash) {
  const prior = await tx.complaint.findUnique({ where: { complainantId_submissionKey: { complainantId: actor.userId, submissionKey: actor.submissionKey } }, include });
  if (prior) { if (prior.payloadHash !== payloadHash) throw new AppError('Idempotency key was used with different content.', 409); return prior; }
  if (context.interactionKey && await tx.complaint.findFirst({ where: { complainantId: actor.userId, category: input.category, interactionKey: context.interactionKey, status: { in: activeStatuses } } })) throw conflict();
}
async function create(tx, actor, input, context, payloadHash, evidenceId) {
  return tx.complaint.create({ data: { ...context, complainantId: actor.userId, category: input.category, description: input.description, submissionKey: actor.submissionKey, payloadHash, evidenceId,
    events: { create: { kind: 'CREATED', actorUserId: actor.userId, submissionKey: actor.submissionKey, payloadHash, metadata: { version: 1 } } } }, include });
}
export async function submitComplaint(actor, body, files = []) {
  keyCheck(actor.submissionKey);
  const input = normalizeComplaint(body, actor.role);
  if (files.length > 5) throw new AppError('At most five photos are allowed.');
  if (files.some(f => !Buffer.isBuffer(f.buffer))) throw new AppError('Invalid photo.');
  const payloadHash = hash(JSON.stringify({ input, photos: files.map(f => hash(f.buffer)) }));
  const early = await locked(actor, async tx => { const context = await resolve(tx, actor, input); return replayOrGuard(tx, actor, input, context, payloadHash); });
  if (early) return { complaint: complaintDTO(early), replayed: true };
  const validated = await Promise.all(files.map(f => validatePhoto(f.buffer, { stripMetadata: true })));
  if (files.length) requirePrivateEvidenceStorage();
  const reservation = await locked(actor, async tx => {
    const context = await resolve(tx, actor, input), prior = await replayOrGuard(tx, actor, input, context, payloadHash);
    if (prior) return { complaint: prior, replayed: true };
    if (!files.length) return { complaint: await create(tx, actor, input, context, payloadHash), replayed: false };
    const reservationKey = context.interactionKey ?? `PLATFORM:${actor.submissionKey}`;
    const old = await tx.complaintEvidence.findFirst({ where: { complainantId: actor.userId, category: input.category, reservationKey, state: 'UPLOADING' } });
    if (old && +old.cleanupAt > Date.now()) throw conflict();
    if (old) await tx.complaintEvidence.update({ where: { id: old.id }, data: { state: 'CLEANUP', cleanupAt: new Date(Date.now() + evidenceCleanupMs) } });
    return { batch: await tx.complaintEvidence.create({ data: { complainantId: actor.userId, category: input.category, reservationKey, submissionKey: actor.submissionKey, payloadHash, description: input.description, formats: validated.map(f => f.format), cleanupAt: new Date(Date.now() + evidenceLeaseMs) } }) };
  });
  if (reservation.complaint) return { complaint: complaintDTO(reservation.complaint), replayed: reservation.replayed };
  const batch = reservation.batch;
  try {
    await uploadPrivateEvidence(batch, validated, batch.formats, assetId);
    const complaint = await locked(actor, async tx => {
      const context = await resolve(tx, actor, input);
      const prior = await replayOrGuard(tx, actor, input, context, payloadHash);
      if (prior) throw conflict();
      const updated = await tx.complaintEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING', cleanupAt: { gt: new Date() } }, data: { state: 'FINALIZED', finalizedAt: new Date(), cleanupAt: null } });
      if (updated.count !== 1) throw conflict();
      return create(tx, actor, input, context, payloadHash, batch.id);
    });
    return { complaint: complaintDTO(complaint), replayed: false };
  } finally {
    await prisma.complaintEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING' }, data: { state: 'CLEANUP', cleanupAt: new Date(Date.now() + evidenceCleanupMs) } });
  }
}
export async function readComplaint(actor, id) {
  if (!uuid(id)) throw new AppError('Complaint unavailable.', 404);
  return prisma.$transaction(async tx => {
    await session(tx, actor);
    const row = await tx.complaint.findFirst({ where: { id, complainantId: actor.userId }, include });
    if (!row) throw new AppError('Complaint unavailable.', 404);
    return complaintDTO(row);
  });
}
export async function listComplaints(actor, query = {}) {
  if (Object.keys(query).some(k => !['page', 'limit', 'status', 'category'].includes(k))) throw new AppError('Invalid filters.');
  const page = Number(query.page ?? 1), limit = Number(query.limit ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger((page - 1) * limit)) throw new AppError('Invalid pagination.');
  if (query.status !== undefined && ![...activeStatuses, 'WITHDRAWN', 'RESOLVED', 'CLOSED'].includes(query.status)) throw new AppError('Invalid status.');
  if (query.category !== undefined && !categories.includes(query.category)) throw new AppError('Invalid category.');
  if (query.category) normalizeComplaint({ category: query.category, description: 'Filter', context: { type: query.category.startsWith('PLATFORM_') ? 'PLATFORM' : 'BID', id: '00000000-0000-0000-0000-000000000000' } }, actor.role);
  return prisma.$transaction(async tx => {
    await session(tx, actor);
    const where = { complainantId: actor.userId, ...(query.status && { status: query.status }), ...(query.category && { category: query.category }) };
    const total = await tx.complaint.count({ where });
    const rows = await tx.complaint.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit });
    return { complaints: rows.map(complaintDTO), page, limit, total };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function withdrawComplaint(actor, id, body = {}) {
  keyCheck(actor.submissionKey);
  if (!uuid(id)) throw new AppError('Complaint unavailable.', 404);
  if (!body || Object.keys(body).length) throw new AppError('Withdrawal takes no submission fields.');
  return locked(actor, async tx => {
    await session(tx, actor);
    await tx.$queryRaw`SELECT id FROM "Complaint" WHERE id = ${id} AND "complainantId" = ${actor.userId} FOR UPDATE`;
    const row = await tx.complaint.findFirst({ where: { id, complainantId: actor.userId }, include });
    if (!row) throw new AppError('Complaint unavailable.', 404);
    if (row.status === 'WITHDRAWN') return { complaint: complaintDTO(row), replayed: true };
    if (row.status !== 'SUBMITTED' || row.reviewStartedAt) throw new AppError('Complaint review has already begun.', 409);
    const complaint = await tx.complaint.update({ where: { id }, data: { status: 'WITHDRAWN', withdrawnAt: new Date(), events: { create: { kind: 'WITHDRAWN', actorUserId: actor.userId, submissionKey: actor.submissionKey, payloadHash: hash('{}'), metadata: { version: 1 } } } }, include });
    return { complaint: complaintDTO(complaint), replayed: false };
  });
}

// Read-only picker: never includes complaint existence, messages, addresses or asset URLs.
export async function listComplaintInteractions(actor, query = {}) {
  const type = query.type ?? 'BOOKING', page = Number(query.page ?? 1), limit = Number(query.limit ?? 20);
  if (Object.keys(query).some(k => !['type', 'page', 'limit', 'id'].includes(k)) || !['BOOKING', 'BID', 'CONVERSATION'].includes(type) || !Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50 || (query.id !== undefined && !uuid(query.id))) throw new AppError('Invalid interaction filters.');
  return prisma.$transaction(async tx => {
    await session(tx, actor);
    const rows = await tx.$queryRaw`
      WITH eligible AS (
        SELECT 'BOOKING'::text AS type, j.id, r.description AS label, j."customerId", j."providerId", j."confirmedAt" AS "occurredAt", r."categoryId", r."categoryNameSnapshot"
        FROM "Job" j JOIN "RepairRequest" r ON r.id = j."requestId" JOIN "Bid" b ON b.id = j."acceptedBidId"
        WHERE ${type} = 'BOOKING' AND r."customerId" = j."customerId" AND b."requestId" = j."requestId" AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
        UNION ALL
        SELECT 'BID', b.id, r.description, r."customerId", b."providerId", b."createdAt", r."categoryId", r."categoryNameSnapshot"
        FROM "Bid" b JOIN "RepairRequest" r ON r.id = b."requestId" WHERE ${type} = 'BID'
        UNION ALL
        SELECT 'CONVERSATION', c.id, r.description, c."customerId", c."providerId", c."createdAt", r."categoryId", r."categoryNameSnapshot"
        FROM "Conversation" c JOIN "RepairRequest" r ON r.id = c."requestId"
        WHERE ${type} = 'CONVERSATION' AND r."customerId" = c."customerId" AND (
          EXISTS (SELECT 1 FROM "Bid" b WHERE b."requestId" = c."requestId" AND b."providerId" = c."providerId") OR
          EXISTS (SELECT 1 FROM "Message" m WHERE m."conversationId" = c.id AND m."senderId" = CASE WHEN ${actor.role} = 'CUSTOMER' THEN c."providerId" ELSE c."customerId" END)
        )
      )
      SELECT e.type, e.id, left(e.label, 120) AS label, u."fullName" AS "otherPartyName", e."occurredAt",
        COALESCE(e."categoryNameSnapshot", category.name) AS "serviceName"
      FROM eligible e JOIN "User" u ON u.id = CASE WHEN ${actor.role} = 'CUSTOMER' THEN e."providerId" ELSE e."customerId" END
      LEFT JOIN "ServiceCategory" category ON category.id = e."categoryId"
      WHERE ((${actor.role} = 'CUSTOMER' AND e."customerId" = ${actor.userId}) OR (${actor.role} = 'PROVIDER' AND e."providerId" = ${actor.userId}))
      AND (${query.id?.toLowerCase() ?? null}::text IS NULL OR e.id = ${query.id?.toLowerCase() ?? null})
      ORDER BY e."occurredAt" DESC, e.id DESC LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`;
    const interactions = rows.slice(0, limit);
    if (actor.role !== 'PROVIDER') {
      for (const row of interactions) delete row.serviceName;
    }
    return { interactions, page, limit, hasMore: rows.length > limit };
  });
}

// Shared read authorization for private case projections; keeps moderation/session rules identical.
export { session as validateCaseSession };
