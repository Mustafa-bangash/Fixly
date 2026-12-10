import { createHash } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { positiveInteger } from '../utils/pagination.js';
import { isRepairRequestId } from './providerRequestEligibility.js';
import { hasAlignedRelations } from './bookingService.js';
import { withLockedWarrantyClaim } from './warrantyClaimService.js';
import { validatePhoto, photoLimit } from './validatedPhoto.js';
import { cleanPrivateEvidence, evidenceCleanupMs, evidenceLeaseMs, requirePrivateEvidenceStorage, signedPrivateEvidence, uploadPrivateEvidence } from './privateEvidence.js';

export const warrantyDisputeReasons = ['PROVIDER_REJECTION', 'NO_RESPONSE', 'MISSED_APPOINTMENT', 'IDENTITY_MISMATCH', 'UNSUCCESSFUL_REPAIR', 'COMPLETION_CONCERN', 'UNJUSTIFIED_CHARGES'];
const fail = (message, status = 409) => { throw new AppError(message, status); };
const assetId = (id, index) => `fixly/warranty-dispute-evidence/${id}/${index + 1}`;
const activeStatuses = ['OPEN', 'UNDER_REVIEW'];
function validArgs(a) {
  if (!a.userId) fail('Authentication required', 401);
  if (!['CUSTOMER', 'PROVIDER'].includes(a.role)) fail('Forbidden', 403);
  if (!isRepairRequestId(a.bookingId) || !isRepairRequestId(a.claimId)) fail('Invalid booking or claim ID', 400);
}
export function disputeEligibility(claim, job, context, now) {
  // Original activation/submission instants are immutable eligibility, not today's warranty status.
  const timely = job.warrantyActivatedAt && job.warrantyExpiresAt && +claim.createdAt >= +job.warrantyActivatedAt && +claim.createdAt < +job.warrantyExpiresAt;
  if (!timely || !['SUBMITTED', 'REJECTED', 'ACCEPTED', 'REPAIR_STARTED'].includes(claim.workflowStatus) || claim.closedAt || claim.withdrawnAt || claim.resolvedAt) return [];
  const { journey: j, appointment } = context;
  const reasons = [];
  if (claim.workflowStatus === 'REJECTED' && claim.rejectionReason && claim.respondedAt) reasons.push('PROVIDER_REJECTION');
  if (claim.workflowStatus === 'SUBMITTED' && !claim.respondedAt && claim.responseDueAt && +now >= +claim.responseDueAt) reasons.push('NO_RESPONSE');
  if (claim.workflowStatus === 'ACCEPTED' && appointment && +now >= +appointment.appointmentAt && !j?.arrivedAt && !j?.startedAt) reasons.push('MISSED_APPOINTMENT');
  const engaged = ['ACCEPTED', 'REPAIR_STARTED'].includes(claim.workflowStatus);
  if (engaged && j?.identityDecidedAt && j.identityMismatchReason) reasons.push('IDENTITY_MISMATCH');
  const after = engaged && j?.outcomeReportedAt && j.evidence.some(e => e.stage === 'AFTER' && +e.finalizedAt === +j.outcomeReportedAt);
  if (after && ['PARTIALLY_RESOLVED', 'UNRESOLVED'].includes(j.serviceOutcome)) reasons.push('UNSUCCESSFUL_REPAIR');
  if (after && j.concernAt && j.concernReason) reasons.push('COMPLETION_CONCERN');
  // This records an allegation, not a finding that a parts quote is improper.
  // The accepted claim also permits reports of demands made before scheduling.
  if (engaged) reasons.push('UNJUSTIFIED_CHARGES');
  return reasons;
}
async function contextFor(tx, claimId) {
  const journey = await tx.warrantyRepairJourney.findUnique({ where: { claimId }, include: {
    evidence: { where: { state: 'FINALIZED' }, orderBy: [{ stage: 'asc' }, { id: 'asc' }] },
    parts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  } });
  const appointment = await tx.warrantyRevisitProposal.findFirst({ where: { claimId, status: 'CONFIRMED' } });
  const pending = await tx.warrantyRevisitProposal.findFirst({ where: { claimId, status: 'PENDING' } });
  return { journey, appointment, pending };
}
function snapshotFor(c, job, context, now) {
  const j = context.journey;
  const appointment = p => p ? { id: p.id, appointmentAt: p.appointmentAt, proposerRole: p.proposerRole, status: p.status, createdAt: p.createdAt, respondedAt: p.respondedAt } : null;
  // No live coordinates, signed URLs, passwords, financial settlement or review records.
  return JSON.parse(JSON.stringify({ version: 1, capturedAt: now,
    bookingId: job.id, requestId: job.requestId, providerId: job.providerId, customerId: job.customerId,
    warranty: { activatedAt: job.warrantyActivatedAt, expiresAt: job.warrantyExpiresAt, durationDays: job.warrantyDays, coverage: 'WORKMANSHIP_ONLY' },
    claim: { id: c.id, workflowStatus: c.workflowStatus, description: c.description, createdAt: c.createdAt, responseDueAt: c.responseDueAt, respondedAt: c.respondedAt, rejectionReason: c.rejectionReason, evidenceId: c.evidenceId },
    confirmedAppointment: appointment(context.appointment), pendingProposal: appointment(context.pending),
    journey: j ? { id: j.id, stage: j.stage, journeyStartedAt: j.journeyStartedAt, arrivedAt: j.arrivedAt, identityDecidedAt: j.identityDecidedAt,
      identityMismatchReason: j.identityMismatchReason, identityMismatchDescription: j.identityMismatchDescription, startedAt: j.startedAt,
      serviceOutcome: j.serviceOutcome, outcomeReportedAt: j.outcomeReportedAt, completedAt: j.completedAt,
      concernAt: j.concernAt, concernReason: j.concernReason, concernDescription: j.concernDescription,
      evidence: j.evidence.map(e => ({ id: e.id, stage: e.stage, finalizedAt: e.finalizedAt, description: e.description, outcome: e.outcome })),
      parts: j.parts.map(p => ({ id: p.id, description: p.description, amount: p.amount.toFixed(2), currency: 'PKR', status: p.status, createdAt: p.createdAt, respondedAt: p.respondedAt })) } : null,
  }));
}
function disputeView(row, now) {
  return { id: row.id, claimId: row.claimId, reason: row.reason, description: row.description, status: row.status,
    createdAt: row.createdAt, reviewStartedAt: row.reviewStartedAt, resolvedAt: row.resolvedAt,
    snapshot: row.snapshot, evidence: signedPrivateEvidence(row.evidence, assetId, +now) };
}
export async function getWarrantyDisputes(a) {
  validArgs(a);
  const query = a.query ?? {};
  if (Object.keys(query).some(k => !['page', 'limit'].includes(k))) fail('Invalid dispute query', 400);
  const page = positiveInteger(query.page, 1, 1000000, 'page'), limit = positiveInteger(query.limit, 20, 100, 'limit');
  return prisma.$transaction(async tx => {
    const job = await tx.job.findFirst({ where: { id: a.bookingId, ...(a.role === 'CUSTOMER' ? { customerId: a.userId } : { providerId: a.userId }) }, include: { request: true, acceptedBid: true, warranty: true } });
    if (!job || !hasAlignedRelations(job)) fail('Booking not found', 404);
    const claim = job.warranty && await tx.warrantyClaim.findFirst({ where: { id: a.claimId, warrantyId: job.warranty.id, customerId: job.customerId } });
    if (!claim) fail('Claim not found', 404);
    const [{ now }] = await tx.$queryRaw`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`;
    const where = { claimId: claim.id };
    const total = await tx.warrantyDispute.count({ where });
    const rows = await tx.warrantyDispute.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit, include: { evidence: true } });
    const active = await tx.warrantyDispute.findFirst({ where: { ...where, status: { in: activeStatuses } }, include: { evidence: true } });
    const eligibleReasons = a.role === 'CUSTOMER' && !active ? disputeEligibility(claim, job, await contextFor(tx, claim.id), now) : [];
    return { disputes: rows.map(r => disputeView(r, now)), activeDispute: active ? disputeView(active, now) : null,
      claimStatus: claim.workflowStatus ?? claim.status, eligibleReasons, serverNow: now,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function escalateWarrantyClaim(a, input, files = []) {
  validArgs(a);
  if (a.role !== 'CUSTOMER') fail('Only the customer can escalate a warranty claim.', 403);
  if (Object.keys(a.query ?? {}).length || !isRepairRequestId(a.submissionKey)) fail('A valid Idempotency-Key and no query fields are required.', 400);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 ||
      !warrantyDisputeReasons.includes(input.reason) || Object.keys(input).some(k => !['reason', 'description'].includes(k)) ||
      typeof input.description !== 'string' || !input.description.trim() || input.description.trim().length > 1000 || input.description.includes('\0') || files.length > photoLimit) fail('Select an escalation reason and enter a supporting description of 1–1,000 characters, with up to five optional photos.', 400);
  const description = input.description.trim(), reason = input.reason;
  const hash = createHash('sha256').update(JSON.stringify([reason, description, files.length])), photos = [], formats = [];
  for (const file of files) { const photo = await validatePhoto(file.buffer, { stripMetadata: true }); photos.push(photo); formats.push(photo.format); hash.update(createHash('sha256').update(file.buffer).digest()); }
  const payloadHash = hash.digest('hex');
  async function previous(tx, c, now) {
    const row = await tx.warrantyDispute.findUnique({ where: { claimId_submissionKey: { claimId: c.id, submissionKey: a.submissionKey } }, include: { evidence: true } });
    if (!row) return null;
    if (row.payloadHash !== payloadHash) fail('Idempotency key already used with different content.');
    return { dispute: disputeView(row, now), claimStatus: c.workflowStatus, replayed: true, serverNow: now };
  }
  async function eligible(tx, c, job, now) {
    if (await tx.warrantyDispute.findFirst({ where: { claimId: c.id, status: { in: activeStatuses } }, select: { id: true } })) fail('This claim already has an active warranty dispute.');
    const context = await contextFor(tx, c.id);
    if (!disputeEligibility(c, job, context, now).includes(reason)) fail('This escalation reason is not eligible for the current persisted claim state. Refresh the claim.');
    return context;
  }
  async function finalize(tx, c, job, now, evidenceId, context) {
    const row = await tx.warrantyDispute.create({ data: { claimId: c.id, raisedById: a.userId, providerId: job.providerId, reason, description,
      submissionKey: a.submissionKey, payloadHash, snapshot: snapshotFor(c, job, context, now), evidenceId, createdAt: now }, include: { evidence: true } });
    await tx.warrantyClaim.update({ where: { id: c.id }, data: { workflowStatus: 'ESCALATED' } });
    if (context.journey) await tx.warrantyRepairLocation.deleteMany({ where: { journeyId: context.journey.id } });
    return { dispute: disputeView(row, now), claimStatus: 'ESCALATED', replayed: false, serverNow: now };
  }
  const reserve = await withLockedWarrantyClaim(a, async (tx, c, now, job) => {
    const replay = await previous(tx, c, now); if (replay) return { response: replay };
    const context = await eligible(tx, c, job, now);
    const active = await tx.warrantyDisputeEvidence.findFirst({ where: { claimId: c.id, state: 'UPLOADING' } });
    if (active && +active.cleanupAt > +now) {
      if (active.submissionKey === a.submissionKey && active.payloadHash !== payloadHash) fail('Idempotency key already used with different content.');
      fail('An escalation upload is already being processed. Refresh before retrying.');
    }
    if (active) await tx.warrantyDisputeEvidence.update({ where: { id: active.id }, data: { state: 'CLEANUP', cleanupAt: new Date(+now + evidenceCleanupMs) } });
    if (!photos.length) return { response: await finalize(tx, c, job, now, null, context) };
    requirePrivateEvidenceStorage();
    return { batch: await tx.warrantyDisputeEvidence.create({ data: { claimId: c.id, submissionKey: a.submissionKey, payloadHash, description, formats,
      createdAt: now, cleanupAt: new Date(+now + evidenceLeaseMs) } }) };
  });
  if (reserve.response) return reserve.response;
  const { batch } = reserve;
  try {
    await uploadPrivateEvidence(batch, photos, formats, assetId);
    return await withLockedWarrantyClaim(a, async (tx, c, now, job) => {
      const replay = await previous(tx, c, now); if (replay) return replay;
      const context = await eligible(tx, c, job, now);
      const updated = await tx.warrantyDisputeEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING', cleanupAt: { gt: now } }, data: { state: 'FINALIZED', finalizedAt: now, cleanupAt: null } });
      if (!updated.count) fail('The escalation upload expired. Please retry.');
      return finalize(tx, c, job, now, batch.id, context);
    });
  } finally {
    await prisma.warrantyDisputeEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING' }, data: { state: 'CLEANUP', cleanupAt: new Date(Date.now() + evidenceCleanupMs) } }).catch(() => {});
  }
}
export const cleanWarrantyDisputeEvidence = () => cleanPrivateEvidence('dispute');
