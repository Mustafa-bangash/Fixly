import { createHash } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { positiveInteger } from '../utils/pagination.js';
import { isRepairRequestId } from './providerRequestEligibility.js';
import { hasAlignedRelations } from './bookingService.js';
import { withLockedWarrantyClaim } from './warrantyClaimService.js';

const fail = (message, status = 409) => { throw new AppError(message, status); };
const proposalView = p => p ? {
  id: p.id, appointmentAt: p.appointmentAt, proposerRole: p.proposerRole, status: p.status,
  createdAt: p.createdAt, respondedAt: p.respondedAt, finishedAt: p.finishedAt,
  previousProposalId: p.previousProposalId,
} : null;

// Require an explicit instant, never the API host's local timezone or Date's calendar rollover.
export function revisitInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)) {
    fail('Enter an ISO date and time with an explicit timezone.', 400);
  }
  const parts = value.match(/^(.*?)(Z|[+-]\d{2}:\d{2})$/);
  const wall = new Date(`${parts[1]}Z`);
  const canonical = parts[1].includes('.') ? parts[1].padEnd(23, '0') : `${parts[1]}.000`;
  const result = new Date(value);
  if (!Number.isFinite(+wall) || wall.toISOString() !== `${canonical}Z` || !Number.isFinite(+result) || /[+-]14:(?!00)/.test(parts[2])) {
    fail('Enter a valid calendar date and time.', 400);
  }
  return result;
}
function validateParticipant(a) {
  if (!['CUSTOMER', 'PROVIDER'].includes(a.role)) fail('Forbidden', 403);
  if (!isRepairRequestId(a.bookingId) || !isRepairRequestId(a.claimId)) fail('Invalid booking or claim ID', 400);
}
async function scheduleView(tx, claim, a, now) {
  const [pending, confirmed] = await Promise.all([
    tx.warrantyRevisitProposal.findFirst({ where: { claimId: claim.id, status: 'PENDING' } }),
    tx.warrantyRevisitProposal.findFirst({ where: { claimId: claim.id, status: 'CONFIRMED' } }),
  ]);
  const journey = await tx.warrantyRepairJourney.findUnique({ where: { claimId: claim.id }, select: { id: true } });
  const eligible = claim.workflowStatus === 'ACCEPTED' && !journey;
  const actions = !eligible ? [] : !pending ? ['propose'] : pending.proposerId === a.userId ? [] :
    [...(+pending.appointmentAt > +now ? ['accept'] : []), 'reject', 'counter'];
  return { eligible, pending: proposalView(pending), confirmed: proposalView(confirmed), actions };
}
export async function getRevisitSchedule(a) {
  validateParticipant(a);
  const query = a.query ?? {};
  if (Object.keys(query).some(k => !['page', 'limit'].includes(k))) fail('Invalid schedule query', 400);
  const page = positiveInteger(query.page, 1, 1000000, 'page'), limit = positiveInteger(query.limit, 20, 100, 'limit');
  return prisma.$transaction(async tx => {
    const job = await tx.job.findFirst({ where: { id: a.bookingId, ...(a.role === 'CUSTOMER' ? { customerId: a.userId } : { providerId: a.userId }) },
      include: { request: true, acceptedBid: true, warranty: true } });
    if (!job || !hasAlignedRelations(job)) fail('Booking not found', 404);
    const claim = job.warranty && await tx.warrantyClaim.findFirst({ where: { id: a.claimId, warrantyId: job.warranty.id, customerId: job.customerId } });
    if (!claim) fail('Claim not found', 404);
    const [{ now }] = await tx.$queryRaw`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`;
    const where = { claimId: claim.id };
    const total = await tx.warrantyRevisitProposal.count({ where });
    const history = await tx.warrantyRevisitProposal.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit });
    return { schedule: await scheduleView(tx, claim, a, now), history: history.map(proposalView),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }, serverNow: now };
  }, { isolationLevel: 'RepeatableRead' });
}
export async function changeRevisitSchedule(a, input) {
  validateParticipant(a);
  if (Object.keys(a.query ?? {}).length || !input || typeof input !== 'object' || Array.isArray(input)) fail('Invalid scheduling request', 400);
  const { action } = input;
  if (!['propose', 'accept', 'reject', 'counter'].includes(action)) fail('Invalid scheduling action', 400);
  const proposing = action === 'propose' || action === 'counter';
  const fields = ['action', ...(action !== 'propose' ? ['proposalId'] : []), ...(proposing ? ['appointmentAt'] : [])];
  if (Object.keys(input).length !== fields.length || Object.keys(input).some(k => !fields.includes(k)) ||
      (action !== 'propose' && !isRepairRequestId(input.proposalId))) fail('Invalid scheduling fields', 400);
  if (!isRepairRequestId(a.submissionKey)) fail('A valid Idempotency-Key is required.', 400);
  const appointmentAt = proposing ? revisitInstant(input.appointmentAt) : null;
  const payloadHash = createHash('sha256').update(JSON.stringify([action, input.proposalId ?? null, appointmentAt?.toISOString() ?? null])).digest('hex');
  return withLockedWarrantyClaim(a, async (tx, claim, now) => {
    const key = { claimId: claim.id, actorId: a.userId, submissionKey: a.submissionKey };
    const previous = await tx.warrantyRevisitAction.findUnique({ where: { claimId_actorId_submissionKey: key } });
    if (previous) {
      if (previous.payloadHash !== payloadHash) fail('Idempotency key already used with different content.');
      // Return the recorded result ID and current state without applying an old action again.
      return { proposalId: previous.proposalId, replayed: true, schedule: await scheduleView(tx, claim, a, now), serverNow: now };
    }
    if (claim.workflowStatus !== 'ACCEPTED') fail('Revisit scheduling requires an accepted warranty claim.');
    if (await tx.warrantyRepairJourney.findUnique({ where: { claimId: claim.id }, select: { id: true } })) fail('Scheduling is locked after the warranty journey begins.');
    if (appointmentAt && +appointmentAt <= +now) fail('The revisit date and time must be in the future.', 400);
    const pending = await tx.warrantyRevisitProposal.findFirst({ where: { claimId: claim.id, status: 'PENDING' } });
    let result;
    if (action === 'propose') {
      if (pending) fail('A scheduling proposal is already awaiting a response.');
      result = await tx.warrantyRevisitProposal.create({ data: { claimId: claim.id, proposerId: a.userId, proposerRole: a.role, appointmentAt, createdAt: now } });
    } else {
      if (!pending || pending.id !== input.proposalId) fail('This proposal is no longer pending. Refresh the schedule.');
      if (pending.proposerId === a.userId) fail('Only the other participant can respond to a proposal.', 403);
      if (action === 'accept' && +pending.appointmentAt <= +now) fail('This proposed time has passed. Reject it or counter-propose.', 409);
      if (action === 'counter' && +pending.appointmentAt === +appointmentAt) fail('Choose a different time for a counter-proposal.', 400);
      if (action === 'accept') {
        // Preserve the old confirmed appointment throughout negotiation; replace it only on acceptance.
        await tx.warrantyRevisitProposal.updateMany({ where: { claimId: claim.id, status: 'CONFIRMED' }, data: { status: 'REPLACED', finishedAt: now } });
      }
      result = await tx.warrantyRevisitProposal.update({ where: { id: pending.id }, data: {
        status: { accept: 'CONFIRMED', reject: 'REJECTED', counter: 'COUNTERED' }[action],
        respondedAt: now, responderId: a.userId, ...(action !== 'accept' && { finishedAt: now }),
      } });
      if (action === 'counter') result = await tx.warrantyRevisitProposal.create({ data: {
        claimId: claim.id, proposerId: a.userId, proposerRole: a.role, appointmentAt, createdAt: now, previousProposalId: pending.id,
      } });
    }
    await tx.warrantyRevisitAction.create({ data: { ...key, payloadHash, action, proposalId: result.id, createdAt: now } });
    return { proposalId: result.id, replayed: false, schedule: await scheduleView(tx, claim, a, now), serverNow: now };
  });
}
