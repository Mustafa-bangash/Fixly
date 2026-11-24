import { prisma } from "../config/prisma.js";
import { JobStatus } from "../generated/prisma/enums.ts";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";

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

  const job = await prisma.job.findFirst({
    where: { id: bookingId, ...owner },
    select: {
      ...bookingSummary,
      request: { select: {
        ...requestSummary,
        description: true,
        ...(role === "CUSTOMER" && { detailedAddress: true }),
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
  });

  if (!job || !hasAlignedRelations(job)) throw new AppError("Booking not found", 404);
  const booking = serializeBooking(job);
  const { description, detailedAddress, media } = job.request;
  const { id, status, note, etaMinutes, createdAt } = job.acceptedBid;
  return { booking: {
    ...booking,
    request: {
      ...booking.request, description, media,
      ...(role === "CUSTOMER" && { detailedAddress }),
    },
    acceptedBid: { id, status, note, etaMinutes, createdAt },
    ...(role === "CUSTOMER" ? { provider: job.provider.user } : { customer: job.customer }),
  } };
}
