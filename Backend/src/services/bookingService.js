import { activateWarranty, warrantySnapshot } from "./warrantyService.js";
import { lockProviderAccess } from "./providerModerationPolicy.js";
import { noProviderRating, providerRatingAggregates } from "./providerRatings.js";
import { prisma } from "../config/prisma.js";
import { JobStatus } from "../generated/prisma/enums.ts";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";

import { journeyPreviewEnabled } from "./journeyPreview.js";
import { serviceLocationSelect } from "./serviceLocation.js";
import { requestServiceSelect, withServiceDisplay } from "./marketplaceCatalog.js";

const requestSummary = {
  id: true,
  customerId: true,
  status: true,
  serviceArea: true, isEmergency: true, emergencyType: true,
  ...requestServiceSelect,
};

const bidSummary = { etaMinutes: true, id: true, requestId: true, providerId: true, price: true, status: true };
const participant = { id: true, fullName: true };

const bookingSummary = {
  id: true,
  requestId: true,
  acceptedBidId: true,
  status: true,
  confirmedAt: true,
  journeyStage: true,
  journeyStartedAt: true,
  arrivedAt: true,
  identityDecidedAt: true,
  startedAt: true,
  completedAt: true,
  serviceOutcome: true,
  outcomeReportedAt: true,
  warrantyDays: true, warrantyActivatedAt: true, warrantyExpiresAt: true,
  customerId: true,
  providerId: true,
  request: { select: requestSummary },
  acceptedBid: { select: bidSummary },
};

function scope(userId, role) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (role === "CUSTOMER") return { customerId: userId };
  if (role === "PROVIDER") return { providerId: userId };
  throw new AppError("You do not have permission to perform this action", 403);
}

export function hasAlignedRelations(job) {
  return job.request.customerId === job.customerId &&
    job.acceptedBid.requestId === job.requestId &&
    job.acceptedBid.providerId === job.providerId &&
    job.acceptedBid.status === "ACCEPTED";
}

function serializeBooking(job) {
  const { id, requestId, acceptedBidId, status, confirmedAt, startedAt, completedAt } = job;
  const { customerId, ...request } = job.request;

  return {
    id, requestId, acceptedBidId, status, confirmedAt, startedAt, completedAt,
    ...serializeJourney(job),
    ...(job.serviceOutcome && { serviceOutcome: job.serviceOutcome, outcomeReportedAt: job.outcomeReportedAt }),
    warranty: warrantySnapshot(job),
    agreedPrice: job.acceptedBid.price.toFixed(),
    request: withServiceDisplay(request),
    ...(request.isEmergency && { acceptedBid: { etaMinutes: job.acceptedBid.etaMinutes } }),
  };
}

function serializeJourney(job) {
  const { journeyStage, journeyStartedAt, arrivedAt, identityDecidedAt } = job;
  return { journeyStage, journeyStartedAt, arrivedAt, identityDecidedAt,
    identityDecision: identityDecidedAt
      ? journeyStage === "IDENTITY_MISMATCH" ? "MISMATCH" : "CONFIRMED"
      : null };
}

export async function listBookings({ userId, role, query = {} }) {
  const owner = scope(userId, role);
  if (Object.keys(query).some(key => !["page", "limit", "status"].includes(key))) {
    throw new AppError("Unsupported booking query parameter", 400);
  }
  if (query.status !== undefined && !Object.values(JobStatus).includes(query.status)) {
    throw new AppError("Invalid booking status", 400);
  }
  const page = positiveInteger(query.page, 1, 1_000_000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");
  const where = { ...owner, ...(query.status !== undefined && { status: query.status }) };

  return prisma.$transaction(async tx => {
    const total = await tx.job.count({ where });
    const jobs = await tx.job.findMany({
      where,
      select: bookingSummary,
      orderBy: [{ confirmedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    });
    // The Job foreign keys are independent. Never serialize a mismatched legacy link.
    if (!jobs.every(hasAlignedRelations)) throw new Error("Inconsistent booking relations");
    return {
      bookings: jobs.map(serializeBooking),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function getBooking({ userId, role, bookingId, query = {} }) {
  const owner = scope(userId, role);
  if (!isRepairRequestId(bookingId)) throw new AppError("Invalid booking ID", 400);
  if (Object.keys(query).length) throw new AppError("Unsupported booking query parameter", 400);

  const { job, rating } = await prisma.$transaction(async tx => {
    const job = await tx.job.findFirst({
      where: { id: bookingId, ...owner },
      select: {
        ...bookingSummary,
        request: { select: {
          ...requestSummary,
          description: true,
          ...serviceLocationSelect,
          ...(role === "PROVIDER" && { conversations: {
            where: { providerId: userId }, take: 1, select: { id: true, customerId: true },
          } }),
          media: {
            where: { cleanupStatus: "NOT_REQUIRED" },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 50,
            select: { id: true, mediaType: true, stage: true, createdAt: true },
          },
        } },
        acceptedBid: { select: { ...bidSummary, note: true, createdAt: true } },
        disputes: {
          where: { kind: "SERVICE_COMPLETION_CONCERN", status: { not: "RESOLVED" } },
          select: { id: true },
        },
        ...(role === "CUSTOMER"
          ? { provider: { select: { isVerified: true, user: { select: { ...participant, profilePhotoUrl: true } } } } }
          : { customer: { select: participant } }),
      },
    });
    const ratings = role === "CUSTOMER" && job && hasAlignedRelations(job)
      ? await providerRatingAggregates(tx, [job.providerId]) : new Map();
    return { job, rating: ratings.get(job?.providerId) ?? noProviderRating };
  }, { isolationLevel: "RepeatableRead" });

  if (!job || !hasAlignedRelations(job)) throw new AppError("Booking not found", 404);
  const { conversations, ...request } = job.request;
  const conversation = conversations?.find(item => item.customerId === job.customerId);
  const booking = serializeBooking({ ...job, request });
  const { description, detailedAddress, landmark, latitude, longitude, locationSource, media } = job.request;
  const { id, status, note, etaMinutes, createdAt } = job.acceptedBid;
  return { booking: {
    ...booking,
    ...(job.serviceOutcome && { completionConcernOpen: job.disputes.length > 0 }),
    request: {
      ...booking.request, description, media,
      detailedAddress, landmark, latitude, longitude, locationSource,
    },
    acceptedBid: { id, status, note, etaMinutes, createdAt },
    ...(role === "CUSTOMER" ? { provider: {
      id: job.provider.user.id, fullName: job.provider.user.fullName, rating,
      ...(job.journeyStage !== null && {
        profilePhotoUrl: job.provider.user.profilePhotoUrl,
        administrativelyVerified: job.provider.isVerified,
      }),
    } } : {
      customer: job.customer,
      ...(conversation && { conversationId: conversation.id }),
      canStartJourney: journeyPreviewEnabled() && job.journeyStage === "CONFIRMED" &&
        job.status === "CONFIRMED" && job.request.status === "CONFIRMED" &&
        job.startedAt === null && job.completedAt === null && job.journeyStartedAt === null,
    }),
  } };
}

const startConflict = "This booking cannot be started in its current state.";

export const startBooking = args => transitionBooking(args, "Start Job");
export const startJourney = args => transitionBooking(args, "Start Journey");
export const markArrival = args => transitionBooking(args, "Arrival");
export const decideIdentity = args => transitionBooking(args, "Identity Verification");

function validateTransitionInput(action, input, query) {
  if (Object.keys(query).length || (input !== undefined &&
      (!input || typeof input !== "object" || Array.isArray(input)))) {
    throw new AppError("Invalid booking transition input.", 400);
  }
  if (action !== "Identity Verification") {
    if (Object.keys(input ?? {}).length) throw new AppError(`${action} does not take any request fields.`, 400);
    return;
  }
  const { decision, reason, description } = input ?? {};
  if (decision === "CONFIRMED" && Object.keys(input).length === 1) return { decision };
  if (decision !== "MISMATCH" || Object.keys(input).some(key => !["decision", "reason", "description"].includes(key)) ||
      typeof reason !== "string" || !reason.trim() || reason.trim().length > 120 ||
      (description !== undefined && (typeof description !== "string" || description.trim().length > 1000)) ||
      reason.includes("\0") || description?.includes("\0")) {
    throw new AppError("Provide a mismatch reason (up to 120 characters) and an optional description (up to 1000 characters).", 400);
  }
  return { decision, reason: reason.trim(), description: description?.trim() || null };
}

async function transitionBooking({ userId, bookingId, input, query = {}, tokenVersion, expiresAt }, action) {
  const role = action === "Identity Verification" ? "CUSTOMER" : "PROVIDER";
  scope(userId, role);
  if (!isRepairRequestId(bookingId)) throw new AppError("Invalid booking ID", 400);
  const decision = validateTransitionInput(action, input, query);

  return withLockedBooking({ userId, bookingId, role, action, tokenVersion, expiresAt }, async (tx, job, request) => {
    if (action === "Start Journey") return recordJourneyStart(tx, { job, request, providerId: userId });
    if (action === "Arrival") return recordArrival(tx, job, request);
    if (action === "Identity Verification") return recordIdentity(tx, job, request, decision);
    if (!["IDENTITY_CONFIRMED", "SERVICE_OUTCOME"].includes(job.journeyStage) && (job.journeyStage !== null || job.journeyStartedAt !== null)) {
      throw new AppError("This booking requires the journey workflow before repair can start.", 409);
    }
    if (job.journeyStage !== null && job.status === "CONFIRMED") {
      throw new AppError("Submit before-repair photos and a description to start this job.", 409);
    }
    return startLockedBooking(tx, job, request);
  });
}

export async function withLockedBooking({ userId, bookingId, role = "PROVIDER", action, allowCompleted = false, allowHistoricalCompletion = false, evaluateWarranty = false, tokenVersion, expiresAt }, operation) {
  try {
    return await prisma.$transaction(async tx => {
      // Keep request-first ordering with cancellation, selection and messaging.
      const [request] = await tx.$queryRaw`
        SELECT r.id, r."customerId", r.status FROM "RepairRequest" r
        WHERE r.id = (
          SELECT "requestId" FROM "Job" WHERE id = ${bookingId}
            AND CASE WHEN ${role} = 'CUSTOMER' THEN "customerId" ELSE "providerId" END = ${userId}
        )
        FOR UPDATE`;
      if (!request) throw new AppError("Booking not found", 404);

      const [job] = await tx.$queryRaw`
        SELECT id, "requestId", "customerId", "providerId", "acceptedBidId",
          status, "confirmedAt", "startedAt", "completedAt", "journeyStage", "journeyStartedAt",
          "arrivedAt", "identityDecidedAt", "serviceOutcome", "outcomeReportedAt"
        FROM "Job" WHERE id = ${bookingId} AND "requestId" = ${request.id}
          AND CASE WHEN ${role} = 'CUSTOMER' THEN "customerId" ELSE "providerId" END = ${userId}
        FOR UPDATE`;
      if (!job) throw new AppError("Booking not found", 404);

      const historicalCompletion = allowHistoricalCompletion && job.status === "COMPLETED" && job.completedAt;
      const completedReplay = historicalCompletion ||
        (allowCompleted && job.status === "COMPLETED" && job.serviceOutcome && job.completedAt);
      if (request.status !== job.status || (!completedReplay &&
          (!["CONFIRMED", "IN_PROGRESS"].includes(job.status) || job.completedAt !== null)) ||
          (!historicalCompletion &&
            (job.status === "CONFIRMED" ? job.startedAt !== null : !job.startedAt || job.startedAt < job.confirmedAt))) {
        throw new AppError(startConflict, 409);
      }

      const [acceptedBid] = await tx.$queryRaw`
        SELECT "requestId", "providerId", status FROM "Bid" WHERE id = ${job.acceptedBidId} FOR SHARE`;
      if (!acceptedBid || !hasAlignedRelations({ ...job, request, acceptedBid })) {
        throw new AppError(startConflict, 409);
      }

      if (role === "PROVIDER") {
        await lockProviderAccess(tx, job.providerId, tokenVersion, { expiresAt });
      }
      const result = await operation(tx, job, request);
      if (!evaluateWarranty) return result;
      if (evaluateWarranty === true) await activateWarranty(tx, job.id);
      const warranty = warrantySnapshot(await tx.job.findUniqueOrThrow({ where: { id: job.id } }));
      if (result.booking) result.booking.warranty = warranty;
      else result.warranty = warranty;
      return result;
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error?.code === "P2034") throw new AppError(`${action} was interrupted. Please try again.`, 409);
    throw error;
  }
}

export async function startLockedBooking(tx, job, request, startedAt = job.startedAt) {
  const replayed = job.status === "IN_PROGRESS";
  if (!replayed) {
    startedAt ??= await transitionTime(tx, job.identityDecidedAt ?? job.confirmedAt);
    await tx.job.update({
      where: { id: job.id }, data: { status: "IN_PROGRESS", startedAt }, select: { id: true },
    });
    await tx.repairRequest.update({
      where: { id: request.id }, data: { status: "IN_PROGRESS" }, select: { id: true },
    });
  }
  return { replayed, booking: {
    id: job.id, status: "IN_PROGRESS", startedAt,
    request: { id: request.id, status: "IN_PROGRESS" },
  } };
}

export async function transitionTime(tx, confirmedAt) {
  const [clock] = await tx.$queryRaw`SELECT (clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3) AS "startedAt"`;
  if (clock.startedAt < confirmedAt) throw new AppError(startConflict, 409);
  return clock.startedAt;
}

async function recordJourneyStart(tx, { job, request, providerId }) {
  if (job.status !== "CONFIRMED" || !["CONFIRMED", "ON_THE_WAY"].includes(job.journeyStage) ||
      (job.journeyStage === "CONFIRMED" ? job.journeyStartedAt !== null :
        !job.journeyStartedAt || job.journeyStartedAt < job.confirmedAt)) {
    throw new AppError(startConflict, 409);
  }

  // Bidding eligibility applies to new offers. Here the account must still be active
  // and verified, regardless of changes to the provider's skills after assignment.
  const [account] = await tx.$queryRaw`
    SELECT id FROM "User" WHERE id = ${providerId} AND role = 'PROVIDER' AND "isVerified" FOR SHARE`;
  if (!account) throw new AppError("Authentication required", 401);

  const replayed = job.journeyStage === "ON_THE_WAY";
  let persisted = job;
  if (!replayed) {
    if (!journeyPreviewEnabled()) throw new AppError("Journey start is currently unavailable.", 409);
    persisted = await tx.job.update({
      where: { id: job.id },
      data: { journeyStage: "ON_THE_WAY", journeyStartedAt: await transitionTime(tx, job.confirmedAt) },
      select: { journeyStage: true, journeyStartedAt: true },
    });
  }
  return { replayed, booking: {
    id: job.id, status: job.status, startedAt: job.startedAt,
    journeyStage: persisted.journeyStage, journeyStartedAt: persisted.journeyStartedAt,
    request: { id: request.id, status: request.status },
  } };
}

function transitionResult(job, request, replayed) {
  return { replayed, booking: {
    id: job.id, status: job.status, startedAt: job.startedAt, ...serializeJourney(job),
    request: { id: request.id, status: request.status },
  } };
}

async function recordArrival(tx, job, request) {
  if (job.arrivedAt) return transitionResult(job, request, true);
  if (job.status !== "CONFIRMED" || job.journeyStage !== "ON_THE_WAY") {
    throw new AppError("Arrival can only be recorded while on the way.", 409);
  }
  const arrivedAt = await transitionTime(tx, job.journeyStartedAt);
  const journeyStage = "ARRIVED";
  await tx.job.update({ where: { id: job.id }, data: { journeyStage, arrivedAt }, select: { id: true } });
  await tx.bookingLiveLocation.deleteMany({ where: { jobId: job.id } });
  return transitionResult({ ...job, journeyStage, arrivedAt }, request, false);
}

async function recordIdentity(tx, job, request, { decision, reason, description }) {
  const journeyStage = decision === "CONFIRMED" ? "IDENTITY_CONFIRMED" : "IDENTITY_MISMATCH";
  if (job.journeyStage === journeyStage ||
      (decision === "CONFIRMED" && job.journeyStage === "SERVICE_OUTCOME")) {
    if (decision === "MISMATCH") {
      const report = await tx.dispute.findUnique({
        where: { jobId_kind: { jobId: job.id, kind: "PROVIDER_IDENTITY_MISMATCH" } },
        select: { reason: true, description: true },
      });
      if (report?.reason !== reason || report.description !== description) {
        throw new AppError("An identity mismatch report has already been submitted.", 409);
      }
    }
    return transitionResult(job, request, true);
  }
  if (job.status !== "CONFIRMED" || job.journeyStage !== "ARRIVED") {
    throw new AppError("Identity verification requires arrival and can only be decided once.", 409);
  }
  const identityDecidedAt = await transitionTime(tx, job.arrivedAt);
  if (decision === "MISMATCH") {
    await tx.dispute.create({ data: {
      jobId: job.id, raisedById: job.customerId, kind: "PROVIDER_IDENTITY_MISMATCH",
      reason, description, createdAt: identityDecidedAt,
    }, select: { id: true } });
  }
  await tx.job.update({ where: { id: job.id }, data: { journeyStage, identityDecidedAt }, select: { id: true } });
  return transitionResult({ ...job, journeyStage, identityDecidedAt }, request, false);
}