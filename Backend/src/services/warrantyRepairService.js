import { createHash } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { isRepairRequestId } from './providerRequestEligibility.js';
import { hasAlignedRelations } from './bookingService.js';
import { withLockedWarrantyClaim } from './warrantyClaimService.js';
import { validatePhoto, photoLimit } from './validatedPhoto.js';
import { evidenceLeaseMs, evidenceCleanupMs, requirePrivateEvidenceStorage, uploadPrivateEvidence, signedPrivateEvidence, cleanPrivateEvidence } from './privateEvidence.js';
const fail = (message, status = 409) => { throw new AppError(message, status); };
const assetId = (id, index) => `fixly/warranty-repair-evidence/${id}/${index + 1}`;
const include = { evidence: { where: { state: 'FINALIZED' } }, parts: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } };
function validArgs(a) {
  if (!['CUSTOMER', 'PROVIDER'].includes(a.role)) fail('Forbidden', 403);
  if (!isRepairRequestId(a.bookingId) || !isRepairRequestId(a.claimId) || Object.keys(a.query ?? {}).length) fail('Invalid warranty tracking request', 400);
}
function text(value, maximum, required = true) {
  if (value === undefined && !required) return null;
  if (typeof value !== 'string' || value.includes('\0') || value.trim().length > maximum || (required && !value.trim())) fail(`Enter ${required ? 'a required' : 'an optional'} description of up to ${maximum} characters.`, 400);
  return value.trim() || null;
}
export function warrantyJourneyView(j, now = new Date()) {
  if (!j) return null;
  const { id, claimId, appointmentId, stage, journeyStartedAt, arrivedAt, identityDecidedAt, identityMismatchReason, identityMismatchDescription, startedAt,
    serviceOutcome, outcomeReportedAt, completedAt, withdrawnAt, concernReason, concernDescription, concernAt } = j;
  return { id, claimId, appointmentId, stage, journeyStartedAt, arrivedAt, identityDecidedAt, identityMismatchReason, identityMismatchDescription, startedAt,
    serviceOutcome, outcomeReportedAt, completedAt, withdrawnAt, concernReason, concernDescription, concernAt,
    successfullyResolved: Boolean(completedAt && serviceOutcome === 'RESOLVED' && !concernAt),
    escalationPending: Boolean(identityMismatchReason || concernAt || serviceOutcome && serviceOutcome !== 'RESOLVED'),
    evidence: (j.evidence ?? []).map(b => ({ stage: b.stage, ...signedPrivateEvidence(b, assetId, +now) })),
    parts: (j.parts ?? []).map(p => ({ id: p.id, description: p.description, amount: p.amount.toFixed(2), currency: 'PKR', status: p.status, createdAt: p.createdAt, respondedAt: p.respondedAt })) };
}
async function result(tx, claim, now, replayed = false) {
  const j = await tx.warrantyRepairJourney.findUnique({ where: { claimId: claim.id }, include });
  return { journey: warrantyJourneyView(j, now), claimStatus: claim.workflowStatus, replayed, serverNow: now };
}
export async function getWarrantyRepair(a) {
  validArgs(a);
  return prisma.$transaction(async tx => {
    const job = await tx.job.findFirst({ where: { id: a.bookingId, ...(a.role === 'CUSTOMER' ? { customerId: a.userId } : { providerId: a.userId }) },
      include: { request: true, acceptedBid: true, warranty: true, provider: { select: { isVerified: true, user: { select: { id: true, fullName: true, profilePhotoUrl: true } } } } } });
    if (!job || !hasAlignedRelations(job)) fail('Booking not found', 404);
    const c = job.warranty && await tx.warrantyClaim.findFirst({ where: { id: a.claimId, warrantyId: job.warranty.id, customerId: job.customerId } });
    if (!c) fail('Claim not found', 404);
    const [{ now }] = await tx.$queryRaw`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`;
    const appointment = await tx.warrantyRevisitProposal.findFirst({ where: { claimId: c.id, status: 'CONFIRMED' } });
    const pending = await tx.warrantyRevisitProposal.findFirst({ where: { claimId: c.id, status: 'PENDING' }, select: { id: true } });
    const current = await result(tx, c, now);
    return { ...current, claim: { id: c.id, description: c.description, historical: !c.workflowStatus },
      canStartJourney: a.role === 'PROVIDER' && c.workflowStatus === 'ACCEPTED' && Boolean(appointment) && !pending && !current.journey,
      appointment: appointment ? { id: appointment.id, appointmentAt: appointment.appointmentAt } : null,
      provider: { ...job.provider.user, administrativelyVerified: job.provider.isVerified },
      request: { serviceArea: job.request.serviceArea, detailedAddress: job.request.detailedAddress, landmark: job.request.landmark,
        latitude: job.request.latitude, longitude: job.request.longitude, locationSource: job.request.locationSource },
      coverage: 'Covered workmanship, travel, inspection and labour are free. Additional parts require separate customer agreement.' };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function changeWarrantyRepair(a, input) {
  validArgs(a);
  if (!isRepairRequestId(a.submissionKey) || !input || typeof input !== 'object' || Array.isArray(input)) fail('A valid Idempotency-Key and JSON action are required.', 400);
  const { action } = input;
  const fields = { 'start-journey': ['appointmentId'], arrival: [], identity: ['decision', 'reason', 'description'],
    'confirm-completion': [], concern: ['reason', 'description'], 'propose-parts': ['description', 'amount'], 'accept-parts': ['agreementId'], 'reject-parts': ['agreementId'] }[action];
  if (!Array.isArray(fields) || Object.keys(input).some(k => k !== 'action' && !fields.includes(k))) fail('Invalid tracking action fields', 400);
  const providerAction = ['start-journey', 'arrival', 'propose-parts'].includes(action);
  if (a.role !== (providerAction ? 'PROVIDER' : 'CUSTOMER')) fail('Forbidden', 403);
  const normalized = { action };
  if (action === 'start-journey') { if (!isRepairRequestId(input.appointmentId)) fail('Select a confirmed appointment.', 400); normalized.appointmentId = input.appointmentId; }
  if (action === 'identity') {
    if (!['CONFIRMED', 'MISMATCH'].includes(input.decision)) fail('Choose an identity decision.', 400);
    normalized.decision = input.decision;
    if (input.decision === 'MISMATCH') { normalized.reason = text(input.reason, 120); normalized.description = text(input.description, 1000, false); }
    else if (input.reason !== undefined || input.description !== undefined) fail('Identity confirmation takes no report fields.', 400);
  }
  if (action === 'concern') { normalized.reason = text(input.reason, 120); normalized.description = text(input.description, 1000, false); }
  if (action === 'propose-parts') {
    normalized.description = text(input.description, 1000);
    if (typeof input.amount !== 'string' || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(input.amount) || Number(input.amount) <= 0) fail('Enter a positive parts amount in PKR with at most two decimal places.', 400);
    normalized.amount = Number(input.amount).toFixed(2);
  }
  if (['accept-parts', 'reject-parts'].includes(action)) { if (!isRepairRequestId(input.agreementId)) fail('Invalid parts agreement', 400); normalized.agreementId = input.agreementId; }
  const payloadHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  return withLockedWarrantyClaim(a, async (tx, c, now) => {
    let j = await tx.warrantyRepairJourney.findUnique({ where: { claimId: c.id } });
    if (j) {
      const previous = await tx.warrantyRepairAction.findUnique({ where: { journeyId_actorId_submissionKey: { journeyId: j.id, actorId: a.userId, submissionKey: a.submissionKey } } });
      if (previous) { if (previous.payloadHash !== payloadHash) fail('Idempotency key already used with different content.'); return result(tx, c, now, true); }
    }
    if (!['ACCEPTED', 'REPAIR_STARTED'].includes(c.workflowStatus)) fail('The warranty claim is unavailable for repair tracking.');
    if (action === 'start-journey') {
      if (j || c.workflowStatus !== 'ACCEPTED') fail('The warranty journey has already begun.');
      const appointment = await tx.warrantyRevisitProposal.findFirst({ where: { id: normalized.appointmentId, claimId: c.id, status: 'CONFIRMED' } });
      if (!appointment || await tx.warrantyRevisitProposal.findFirst({ where: { claimId: c.id, status: 'PENDING' } })) fail('Confirm the appointment and finish any pending rescheduling before travel.');
      j = await tx.warrantyRepairJourney.create({ data: { claimId: c.id, appointmentId: appointment.id, journeyStartedAt: now } });
    } else {
      if (!j || ['WITHDRAWN', 'COMPLETED'].includes(j.stage)) fail('An active warranty repair journey is required.');
      if (action === 'arrival') {
        if (j.stage !== 'ON_THE_WAY') fail('Arrival requires an on-the-way journey.');
        await tx.warrantyRepairJourney.update({ where: { id: j.id }, data: { stage: 'ARRIVED', arrivedAt: now } });
        await tx.warrantyRepairLocation.deleteMany({ where: { journeyId: j.id } });
      } else if (action === 'identity') {
        if (j.stage !== 'ARRIVED') fail('Identity can only be decided once after arrival.');
        await tx.warrantyRepairJourney.update({ where: { id: j.id }, data: { stage: normalized.decision === 'CONFIRMED' ? 'IDENTITY_CONFIRMED' : 'IDENTITY_MISMATCH', identityDecidedAt: now,
          ...(normalized.decision === 'MISMATCH' && { identityMismatchReason: normalized.reason, identityMismatchDescription: normalized.description }) } });
      } else if (action === 'concern' || action === 'confirm-completion') {
        if (j.stage !== 'SERVICE_OUTCOME') fail('Wait for the provider to submit the warranty repair outcome.');
        const after = await tx.warrantyRepairEvidence.findFirst({ where: { journeyId: j.id, stage: 'AFTER', state: 'FINALIZED', finalizedAt: j.outcomeReportedAt } });
        if (!after) fail('Finalized after-repair evidence is required.');
        if (j.concernAt) fail('An open customer concern prevents successful closure.');
        if (action === 'concern') await tx.warrantyRepairJourney.update({ where: { id: j.id }, data: { concernAt: now, concernReason: normalized.reason, concernDescription: normalized.description } });
        else {
          if (j.serviceOutcome !== 'RESOLVED') fail('An unsuccessful outcome must remain open for escalation.');
          await tx.warrantyRepairJourney.update({ where: { id: j.id }, data: { stage: 'COMPLETED', completedAt: now } });
          c = await tx.warrantyClaim.update({ where: { id: c.id }, data: { workflowStatus: 'CLOSED', closedAt: now, resolvedAt: now } });
        }
      } else {
        if (j.identityMismatchReason || !['IDENTITY_CONFIRMED', 'REPAIR_STARTED'].includes(j.stage)) fail('Parts agreement requires confirmed identity before the outcome.');
        if (action === 'propose-parts') {
          if (await tx.warrantyPartsAgreement.findFirst({ where: { journeyId: j.id, status: 'PENDING' } })) fail('A parts quote is already pending customer agreement.');
          await tx.warrantyPartsAgreement.create({ data: { journeyId: j.id, description: normalized.description, amount: normalized.amount, createdAt: now } });
        } else {
          const quote = await tx.warrantyPartsAgreement.findFirst({ where: { id: normalized.agreementId, journeyId: j.id, status: 'PENDING' } });
          if (!quote) fail('This parts quote is no longer pending.');
          await tx.warrantyPartsAgreement.update({ where: { id: quote.id }, data: { status: action === 'accept-parts' ? 'ACCEPTED' : 'REJECTED', respondedAt: now } });
        }
      }
    }
    await tx.warrantyRepairAction.create({ data: { journeyId: j.id, actorId: a.userId, submissionKey: a.submissionKey, payloadHash, action, createdAt: now } });
    return result(tx, c, now);
  });
}
function evidenceState(j, c, after) {
  if (!j || !['ACCEPTED', 'REPAIR_STARTED'].includes(c.workflowStatus) || j.identityMismatchReason ||
      (after ? j.stage !== 'REPAIR_STARTED' : j.stage !== 'IDENTITY_CONFIRMED')) fail(after ? 'Report an outcome only after warranty repair starts.' : 'Before-repair evidence requires customer identity confirmation.');
}
export async function submitWarrantyRepairEvidence(a, input, files, stage) {
  validArgs(a);
  if (a.role !== 'PROVIDER') fail('Forbidden', 403);
  if (!isRepairRequestId(a.submissionKey) || !['BEFORE', 'AFTER'].includes(stage)) fail('A valid Idempotency-Key is required.', 400);
  const after = stage === 'AFTER';
  const description = text(input?.description, 1000);
  if (Object.keys(input ?? {}).some(k => !['description', ...(after ? ['outcome'] : [])].includes(k)) ||
      (after && !['RESOLVED', 'PARTIALLY_RESOLVED', 'UNRESOLVED'].includes(input.outcome))) fail('Select a valid repair outcome and description.', 400);
  if (!files?.length || files.length > photoLimit) fail('Select 1–5 repair photos.', 400);
  const photos = [], formats = [], hash = createHash('sha256').update(JSON.stringify([description, input.outcome ?? null, files.length]));
  for (const file of files) { const photo = await validatePhoto(file.buffer, { stripMetadata: true }); photos.push(photo); formats.push(photo.format); hash.update(createHash('sha256').update(file.buffer).digest()); }
  const payloadHash = hash.digest('hex');
  const reserve = await withLockedWarrantyClaim(a, async (tx, c, now) => {
    const j = await tx.warrantyRepairJourney.findUnique({ where: { claimId: c.id } });
    const active = j && await tx.warrantyRepairEvidence.findFirst({ where: { journeyId: j.id, stage, state: { in: ['UPLOADING', 'FINALIZED'] } } });
    if (active?.state === 'FINALIZED') {
      if (active.submissionKey !== a.submissionKey || active.payloadHash !== payloadHash) fail('This evidence has already been recorded.');
      return { response: await result(tx, c, now, true) };
    }
    evidenceState(j, c, after);
    if (after && await tx.warrantyPartsAgreement.findFirst({ where: { journeyId: j.id, status: 'PENDING' } })) fail('The customer must accept or reject the pending parts quote first.');
    if (active && +active.cleanupAt > +now) fail('An evidence upload is already being processed.');
    if (active) await tx.warrantyRepairEvidence.update({ where: { id: active.id }, data: { state: 'CLEANUP', cleanupAt: new Date(+now + evidenceCleanupMs) } });
    requirePrivateEvidenceStorage();
    const batch = await tx.warrantyRepairEvidence.create({ data: { journeyId: j.id, stage, submissionKey: a.submissionKey, payloadHash, description, formats,
      ...(after && { outcome: input.outcome }), createdAt: now, cleanupAt: new Date(+now + evidenceLeaseMs) } });
    return { batch };
  });
  if (reserve.response) return reserve.response;
  const { batch } = reserve;
  try {
    await uploadPrivateEvidence(batch, photos, formats, assetId);
    return await withLockedWarrantyClaim(a, async (tx, c, now) => {
      const j = await tx.warrantyRepairJourney.findUnique({ where: { claimId: c.id } });
      evidenceState(j, c, after);
      if (after && await tx.warrantyPartsAgreement.findFirst({ where: { journeyId: j.id, status: 'PENDING' } })) fail('A parts quote is awaiting customer agreement.');
      const updated = await tx.warrantyRepairEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING', cleanupAt: { gt: now } }, data: { state: 'FINALIZED', finalizedAt: now, cleanupAt: null } });
      if (!updated.count) fail('The evidence upload expired.');
      await tx.warrantyRepairJourney.update({ where: { id: j.id }, data: after ? { stage: 'SERVICE_OUTCOME', serviceOutcome: input.outcome, outcomeReportedAt: now } : { stage: 'REPAIR_STARTED', startedAt: now } });
      if (!after) c = await tx.warrantyClaim.update({ where: { id: c.id }, data: { workflowStatus: 'REPAIR_STARTED' } });
      return result(tx, c, now);
    });
  } finally {
    await prisma.warrantyRepairEvidence.updateMany({ where: { id: batch.id, state: 'UPLOADING' }, data: { state: 'CLEANUP', cleanupAt: new Date(Date.now() + evidenceCleanupMs) } }).catch(() => {});
  }
}
export const cleanWarrantyEvidence = () => cleanPrivateEvidence('warranty');
