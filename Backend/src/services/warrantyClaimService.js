import { createHash } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { positiveInteger } from '../utils/pagination.js';
import { isRepairRequestId } from './providerRequestEligibility.js';
import { hasAlignedRelations, withLockedBooking } from './bookingService.js';
import { warrantySnapshot } from './warrantyService.js';
import { validatePhoto, photoLimit } from './validatedPhoto.js';
import { uploadAuthenticatedImage } from './uploadService.js';
import { signAuthenticatedAsset } from '../utils/providerDocumentPreview.js';

const fail = (message, status = 409) => { throw new AppError(message, status); };
const active = c => c.workflowStatus ? !['CLOSED', 'WITHDRAWN'].includes(c.workflowStatus) : !c.resolvedAt;
export function claimView(c, now) {
  const expires = Math.floor(+now / 1000) + 300;
  return { id: c.id, description: c.description, status: c.workflowStatus ?? c.status, statusLabel: c.workflowStatus === 'ESCALATED' ? 'Under Dispute' : null, historical: !c.workflowStatus,
    createdAt: c.createdAt, responseDueAt: c.responseDueAt, respondedAt: c.respondedAt,
    rejectionReason: c.rejectionReason, closedAt: c.closedAt, withdrawnAt: c.withdrawnAt,
    active: active(c), overdue: c.workflowStatus === 'SUBMITTED' && +now >= +c.responseDueAt,
    photos: c.evidence?.state === 'FINALIZED' ? c.evidence.formats.map((format, index) => ({
      url: signAuthenticatedAsset({ publicId: `fixly/repair-evidence/${c.evidence.id}/${index + 1}`, resourceType: 'image', format }, expires),
    })) : [] };
}
const owner = a => {
  if (!['CUSTOMER', 'PROVIDER'].includes(a.role)) fail('Forbidden', 403);
  return a.role === 'CUSTOMER' ? { customerId: a.userId } : { providerId: a.userId };
};
async function instant(tx) {
  const [row] = await tx.$queryRaw`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`;
  return row.now;
}
// The provider listing needs workflow facts only. Notes and signed media stay in claim history.
function providerClaimSummary(claim, now, userId) {
  const { id, status, statusLabel, historical, active, overdue, responseDueAt } = claimView(claim, now);
  const pending = claim.revisitProposals.find(p => p.status === 'PENDING');
  const journey = claim.repairJourney;
  return {
    id, status, statusLabel, historical, active, overdue, responseDueAt,
    journeyStage: journey?.stage,
    resolved: Boolean(journey?.completedAt && journey.serviceOutcome === 'RESOLVED' && !journey.concernAt),
    revisitResponseDue: status === 'ACCEPTED' && !journey && Boolean(pending && pending.proposerId !== userId),
    needsAppointment: status === 'ACCEPTED' && !journey && !claim.revisitProposals.length,
  };
}
export async function listWarranties(a) {
  const query = a.query ?? {};
  const summary = a.role === 'PROVIDER' && query.view === 'summary';
  if (Object.keys(query).some(k => !['page', 'limit'].includes(k) && !(summary && k === 'view'))) fail('Invalid query', 400);
  const page = positiveInteger(query.page, 1, 1000000, 'page');
  const limit = positiveInteger(query.limit, 20, 100, 'limit');
  return prisma.$transaction(async tx => {
    const where = { ...owner(a), ...(a.role === 'PROVIDER' && !summary && { warranty: { is: { claims: { some: {} } } } }), OR: [{ warrantyDays: { gt: 0 } }, { warranty: { isNot: null } }] };
    const total = await tx.job.count({ where });
    const jobs = await tx.job.findMany({ where, orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit,
      include: {
        request: { select: { customerId: true, categoryNameSnapshot: true, category: { select: { name: true } } } },
        acceptedBid: { select: { requestId: true, providerId: true, status: true } },
        ...(summary && { customer: { select: { fullName: true } } }),
        warranty: { include: { claims: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1,
          ...(summary ? { select: {
            id: true, customerId: true, workflowStatus: true, status: true, responseDueAt: true, resolvedAt: true,
            revisitProposals: { where: { status: { in: ['PENDING', 'CONFIRMED'] } }, select: { status: true, proposerId: true } },
            repairJourney: { select: { stage: true, serviceOutcome: true, completedAt: true, concernAt: true } },
          } } : { include: { evidence: true } }),
        } } },
      } });
    const now = await instant(tx);
    if (!jobs.every(hasAlignedRelations)) fail('Inconsistent booking relations', 409);
    return { warranties: jobs.map(j => ({ bookingId: j.id, warrantyId: j.warranty?.id ?? null,
      ...(summary && { customerName: j.customer.fullName }),
      ...((summary || a.role === 'CUSTOMER') && { serviceName: j.request.categoryNameSnapshot ?? j.request.category?.name }),
      warranty: warrantySnapshot(j, now), legacy: !j.warrantyActivatedAt && Boolean(j.warranty),
      legacyWarranty: !j.warrantyActivatedAt && j.warranty ? { issuedAt: j.warranty.issuedAt, expiresAt: j.warranty.expiresAt, status: j.warranty.status } : null,
      claims: (j.warranty?.claims ?? []).filter(c => c.customerId === j.customerId).map(c => summary ? providerClaimSummary(c, now, a.userId) : claimView(c, now)) })),
      serverNow: now, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function claimHistory(a) {
  if (!isRepairRequestId(a.bookingId)) fail('Invalid booking ID', 400);
  const query = a.query ?? {};
  if (Object.keys(query).some(k => !['page', 'limit'].includes(k))) fail('Invalid query', 400);
  const page = positiveInteger(query.page, 1, 1000000, 'page'), limit = positiveInteger(query.limit, 20, 100, 'limit');
  return prisma.$transaction(async tx => {
    const job = await tx.job.findFirst({ where: { id: a.bookingId, ...owner(a) }, include: { request: true, acceptedBid: true, warranty: true } });
    if (!job || !hasAlignedRelations(job)) fail('Booking not found', 404);
    const where = { warrantyId: job.warranty?.id ?? '', customerId: job.customerId };
    const total = await tx.warrantyClaim.count({ where });
    const rows = await tx.warrantyClaim.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit, include: { evidence: true } });
    const now = await instant(tx);
    return { claims: rows.map(c => claimView(c, now)), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }, serverNow: now };
  }, { isolationLevel: 'RepeatableRead' });
}
async function lock(a, fn) {
  owner(a);
  if (!isRepairRequestId(a.bookingId)) fail('Invalid booking ID', 400);
  return withLockedBooking({ ...a, allowHistoricalCompletion: true, action: 'Warranty claim', tokenVersion: a.session?.tokenVersion, expiresAt: a.session?.expiresAt }, async (tx, job) => {
    const [user] = await tx.$queryRaw`SELECT "tokenVersion", "isVerified", "customerSuspended" FROM "User" WHERE id = ${a.userId} AND role::text = ${a.role} FOR SHARE`;
    if (!user?.isVerified || user.tokenVersion !== a.session?.tokenVersion || (a.role === 'CUSTOMER' && user.customerSuspended) || (a.session?.expiresAt != null && a.session.expiresAt <= Date.now())) fail('Authentication required', 401);
    const full = await tx.job.findUniqueOrThrow({ where: { id: job.id }, include: { warranty: { include: { claims: true } } } });
    return fn(tx, full, await instant(tx));
  });
}
// Share the exact booking lock/session/claim ownership boundary with revisit scheduling.
export async function withLockedWarrantyClaim(a, operation) {
  if (!isRepairRequestId(a.claimId)) fail('Invalid claim ID', 400);
  return lock(a, async (tx, job, now) => {
    const claim = job.warranty?.claims.find(c => c.id === a.claimId && c.customerId === job.customerId);
    if (!claim) fail('Claim not found', 404);
    return operation(tx, claim, now, job);
  });
}
export async function submitClaim(a, input, files = []) {
  if (a.role !== 'CUSTOMER') fail('Forbidden', 403);
  if (!isRepairRequestId(a.submissionKey)) fail('A valid Idempotency-Key is required.', 400);
  const description = typeof input?.description === 'string' ? input.description.trim() : '';
  if (!description || description.length > 1000 || description.includes('\0') || Object.keys(input).some(k => k !== 'description') || files.length > photoLimit) fail('Enter a problem description of 1–1,000 characters and up to 5 photos.', 400);
  const photos = [];
  const hash = createHash('sha256').update(description);
  for (const file of files) { photos.push(await validatePhoto(file.buffer, { stripMetadata: true })); hash.update(createHash('sha256').update(file.buffer).digest()); }
  const payloadHash = hash.digest('hex');
  const reserve = await lock(a, async (tx, job, now) => {
    const previous = job.warranty?.claims.find(c => c.submissionKey === a.submissionKey);
    if (previous) {
      if (previous.payloadHash !== payloadHash) fail('Idempotency key already used with different content.');
      return { replayed: true, claim: claimView(previous, now) };
    }
    if (warrantySnapshot(job, now).status !== 'ACTIVE') fail('An active booking warranty is required.');
    if (job.warranty?.claims.some(active)) fail('This warranty already has an active claim.');
    // Existing legacy dates must never be extended or silently replaced.
    if (job.warranty && (+job.warranty.issuedAt !== +job.warrantyActivatedAt || +job.warranty.expiresAt !== +job.warrantyExpiresAt)) fail('Historical warranty terms require review.');
    if (!photos.length) return finalize(tx, job, now, null);
    const batch = await tx.repairEvidence.create({ data: { jobId: job.id, stage: 'CLAIM', submissionKey: a.submissionKey, payloadHash, description,
      formats: photos.map(p => p.format), cleanupAt: new Date(+now + 900000) } });
    return { batch, submittedAt: now };
  });
  if (!reserve.batch) return reserve;
  const { batch } = reserve;
  try {
    for (const [i, photo] of photos.entries()) {
      const uploaded = await uploadAuthenticatedImage(photo.buffer, `fixly/repair-evidence/${batch.id}/${i + 1}`);
      if (uploaded.format !== photo.format) fail('Photo format verification failed.', 503);
    }
    return await lock(a, async (tx, job, now) => {
      const previous = job.warranty?.claims.find(c => c.submissionKey === a.submissionKey);
      if (previous) {
        if (previous.payloadHash !== payloadHash) fail('Idempotency key already used with different content.');
        return { replayed: true, claim: claimView(previous, now) };
      }
      if (warrantySnapshot(job, reserve.submittedAt).status !== 'ACTIVE' || job.warranty?.claims.some(active)) fail('Warranty is unavailable for a new claim.');
      const updated = await tx.repairEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING', cleanupAt: { gt: now } }, data: { state: 'FINALIZED', finalizedAt: now, cleanupAt: null } });
      if (!updated.count) fail('Photo upload expired.');
      return finalize(tx, job, reserve.submittedAt, batch.id);
    });
  } finally {
    await prisma.repairEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING' }, data: { state: 'CLEANUP', cleanupAt: new Date(Date.now() + 300000) } }).catch(() => {});
  }
  async function finalize(tx, job, now, evidenceId) {
    const warranty = job.warranty ?? await tx.warranty.create({ data: { jobId: job.id, issuedAt: job.warrantyActivatedAt, expiresAt: job.warrantyExpiresAt } });
    const claim = await tx.warrantyClaim.create({ data: { warrantyId: warranty.id, customerId: a.userId, description, submissionKey: a.submissionKey, payloadHash,
      workflowStatus: 'SUBMITTED', createdAt: now, responseDueAt: new Date(+now + 86400000), evidenceId } });
    return { claim: claimView(claim, now), replayed: false };
  }
}
export async function changeClaim(a, input) {
  if (!isRepairRequestId(a.claimId) || !input || Object.keys(input).some(k => !['action', 'reason'].includes(k))) fail('Invalid action', 400);
  const { action } = input;
  const provider = ['accept', 'reject'].includes(action), customer = ['withdraw', 'acknowledge'].includes(action);
  if (!(a.role === 'PROVIDER' && provider || a.role === 'CUSTOMER' && customer)) fail('Forbidden', 403);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (action === 'reject' ? !reason || reason.length > 1000 || reason.includes('\0') : input.reason !== undefined) fail('Rejection requires a reason of 1–1,000 characters.', 400);
  return lock(a, async (tx, job, now) => {
    const c = job.warranty?.claims.find(c => c.id === a.claimId && c.customerId === job.customerId);
    if (!c) fail('Claim not found', 404);
    if (!c.workflowStatus) fail('Historical claim is read-only.');
    const target = { accept: 'ACCEPTED', reject: 'REJECTED', withdraw: 'WITHDRAWN', acknowledge: 'CLOSED' }[action];
    if (c.workflowStatus === target) {
      if (action === 'reject' && c.rejectionReason !== reason) fail('Claim was rejected with a different reason.');
      return { claim: claimView(c, now), replayed: true };
    }
    if (provider && c.workflowStatus !== 'SUBMITTED' || action === 'withdraw' && !['SUBMITTED', 'ACCEPTED', 'REJECTED'].includes(c.workflowStatus) || action === 'acknowledge' && c.workflowStatus !== 'REJECTED') fail('Claim action is unavailable.');
    const data = { workflowStatus: target,
      ...(provider && { respondedAt: now, status: action === 'accept' ? 'APPROVED' : 'REJECTED' }),
      ...(action === 'reject' && { rejectionReason: reason }),
      ...(action === 'withdraw' && { withdrawnAt: now, resolvedAt: now }),
      ...(action === 'acknowledge' && { closedAt: now, resolvedAt: now }) };
    if (action === 'withdraw') {
      const journey = await tx.warrantyRepairJourney.findUnique({ where: { claimId: c.id } });
      if (journey?.startedAt) fail('The claim cannot be withdrawn after warranty repair starts.');
      if (journey && !journey.withdrawnAt) {
        await tx.warrantyRepairJourney.update({ where: { id: journey.id }, data: { stage: 'WITHDRAWN', withdrawnAt: now } });
        await tx.warrantyRepairLocation.deleteMany({ where: { journeyId: journey.id } });
        await tx.warrantyPartsAgreement.updateMany({ where: { journeyId: journey.id, status: 'PENDING' }, data: { status: 'CANCELLED', respondedAt: now } });
      }
      // Preserve accepted appointment history while cancelling all outstanding scheduling atomically.
      await tx.warrantyRevisitProposal.updateMany({ where: { claimId: c.id, status: 'PENDING' },
        data: { status: 'CANCELLED', respondedAt: now, responderId: a.userId, finishedAt: now } });
      await tx.warrantyRevisitProposal.updateMany({ where: { claimId: c.id, status: 'CONFIRMED' },
        data: { status: 'CANCELLED', finishedAt: now } });
    }
    return { claim: claimView(await tx.warrantyClaim.update({ where: { id: c.id }, data }), now), replayed: false };
  });
}
