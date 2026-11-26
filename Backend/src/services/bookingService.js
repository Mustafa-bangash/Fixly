import { prisma } from "../config/prisma.js";
import { JobStatus } from "../generated/prisma/enums.ts";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";

import { serviceLocationSelect } from "./serviceLocation.js";

const requestSummary = {
  id: true,
  customerId: true,
  status: true,
  serviceArea: true,
  category: { select: { id: true, name: true } },
};

const bidSummary = { id: true, requestId: true, providerId: true, price: true, status: true };
const participant = { id: true, fullName: true };

const bookingSummary = {
  id: true,
  requestId: true,
  acceptedBidId: true,
  status: true,
  confirmedAt: true,
  startedAt: true,
  completedAt: true,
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

function hasAlignedRelations(job) {
  return job.request.customerId === job.customerId &&
    job.acceptedBid.requestId === job.requestId &&
    job.acceptedBid.providerId === job.providerId &&
    job.acceptedBid.status === "ACCEPTED";
}

function serializeBooking(job) {
  const { id, requestId, acceptedBidId, status, confirmedAt, startedAt, completedAt } = job;
  const { id: repairId, status: requestStatus, serviceArea, category } = job.request;

  return {
    id, requestId, acceptedBidId, status, confirmedAt, startedAt, completedAt,
    agreedPrice: job.acceptedBid.price.toFixed(),
    request: { id: repairId, status: requestStatus, serviceArea, category },
  };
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

  const [job] = await prisma.$transaction([prisma.job.findFirst({
    where: { id: bookingId, ...owner },
    select: {
      ...bookingSummary,
      request: { select: {
        ...requestSummary,
        description: true,
        ...serviceLocationSelect,
        media: {
          where: { cleanupStatus: "NOT_REQUIRED" },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 50,
          select: { id: true, mediaType: true, stage: true, createdAt: true },
        },
      } },
      acceptedBid: { select: { ...bidSummary, note: true, etaMinutes: true, createdAt: true } },
      ...(role === "CUSTOMER"
        ? { provider: { select: { user: { select: participant } } } }
        : { customer: { select: participant } }),
    },
  })], { isolationLevel: "RepeatableRead" });

  if (!job || !hasAlignedRelations(job)) throw new AppError("Booking not found", 404);
  const booking = serializeBooking(job);
  const { description, detailedAddress, landmark, latitude, longitude, locationSource, media } = job.request;
  const { id, status, note, etaMinutes, createdAt } = job.acceptedBid;
  return { booking: {
    ...booking,
    request: {
      ...booking.request, description, media,
      detailedAddress, landmark, latitude, longitude, locationSource,
    },
    acceptedBid: { id, status, note, etaMinutes, createdAt },
    ...(role === "CUSTOMER" ? { provider: job.provider.user } : { customer: job.customer }),
  } };
}

const startConflict = "This booking cannot be started in its current state.";

export async function startBooking({ userId, bookingId, input, query = {} }) {
  const { providerId } = scope(userId, "PROVIDER");
  if (!isRepairRequestId(bookingId)) throw new AppError("Invalid booking ID", 400);
  if (Object.keys(query).length || (input !== undefined &&
      (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length))) {
    throw new AppError("Start Job does not take any request fields.", 400);
  }

  try {
    return await prisma.$transaction(async tx => {
      // Keep request-first ordering with cancellation, selection and messaging.
      const [request] = await tx.$queryRaw`
        SELECT r.id, r."customerId", r.status FROM "RepairRequest" r
        WHERE r.id = (SELECT "requestId" FROM "Job" WHERE id = ${bookingId} AND "providerId" = ${providerId})
        FOR UPDATE`;
      if (!request) throw new AppError("Booking not found", 404);

      const [job] = await tx.$queryRaw`
        SELECT id, "requestId", "customerId", "providerId", "acceptedBidId",
          status, "confirmedAt", "startedAt", "completedAt"
        FROM "Job" WHERE id = ${bookingId} AND "providerId" = ${providerId} AND "requestId" = ${request.id}
        FOR UPDATE`;
      if (!job) throw new AppError("Booking not found", 404);

      if (!["CONFIRMED", "IN_PROGRESS"].includes(job.status) || request.status !== job.status ||
          job.completedAt !== null ||
          (job.status === "CONFIRMED" ? job.startedAt !== null : !job.startedAt || job.startedAt < job.confirmedAt)) {
        throw new AppError(startConflict, 409);
      }

      const [acceptedBid] = await tx.$queryRaw`
        SELECT "requestId", "providerId", status FROM "Bid" WHERE id = ${job.acceptedBidId} FOR SHARE`;
      if (!acceptedBid || !hasAlignedRelations({ ...job, request, acceptedBid })) {
        throw new AppError(startConflict, 409);
      }

      const replayed = job.status === "IN_PROGRESS";
      let startedAt = job.startedAt;
      if (!replayed) {
        const [clock] = await tx.$queryRaw`SELECT (clock_timestamp() AT TIME ZONE 'UTC')::timestamp(3) AS "startedAt"`;
        startedAt = clock.startedAt;
        if (startedAt < job.confirmedAt) throw new AppError(startConflict, 409);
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
    }, { isolationLevel: "ReadCommitted" });
  } catch (error) {
    if (error?.code === "P2034") throw new AppError("Start Job was interrupted. Please try again.", 409);
    throw error;
  }
}
