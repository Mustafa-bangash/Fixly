import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { requestServiceSelect, withServiceDisplay } from "./marketplaceCatalog.js";
import { eligibleCategoryIds, isRepairRequestId, providerRequestEligibility } from "./providerRequestEligibility.js";

const bidSelect = {
  id: true, requestId: true, warrantyDays: true, price: true, status: true, createdAt: true, etaMinutes: true,
  request: { select: {
    status: true, biddingDeadline: true, customerId: true, isEmergency: true, emergencyType: true,
    ...requestServiceSelect,
    job: { select: {
      status: true, customerId: true, providerId: true,
      acceptedBid: { select: { id: true, requestId: true, providerId: true, status: true } },
    } },
  } },
};

function serializeBid(bid, providerId) {
  const { job, customerId, ...request } = bid.request;
  const winner = job?.acceptedBid;
  const booked = ["CONFIRMED", "IN_PROGRESS"].includes(job?.status) && request.status === job.status &&
    job.customerId === customerId && winner?.requestId === bid.requestId &&
    winner.status === "ACCEPTED" && winner.providerId === job.providerId;
  let statusLabel = { PENDING: "Pending", ACCEPTED: "Accepted", REJECTED: "Rejected", WITHDRAWN: "Withdrawn" }[bid.status];
  let statusMessage = null;
  if (booked && winner.id === bid.id && bid.status === "ACCEPTED") {
    statusLabel = "Job Won";
    statusMessage = "Congratulations! The customer selected your offer.";
  } else if (booked && winner.providerId !== providerId && bid.status === "REJECTED") {
    statusLabel = "Job Awarded to Another Provider";
    statusMessage = "The customer selected another provider for this job. Better luck next time! Explore more available jobs.";
  }
  return { ...bid, request: withServiceDisplay(request), price: bid.price.toFixed(), statusLabel, statusMessage };
}

export async function listProviderBids({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (Object.keys(query).some(key => !["page", "limit"].includes(key))) {
    throw new AppError("Unsupported bid query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1_000_000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");
  const where = { providerId: userId };

  return prisma.$transaction(async tx => {
    const total = await tx.bid.count({ where });
    const bids = await tx.bid.findMany({
      where, select: bidSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit, take: limit,
    });
    return {
      bids: bids.map(bid => serializeBid(bid, userId)),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function getProviderBid({ userId, bidId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(bidId)) throw new AppError("Invalid bid ID", 400);
  if (Object.keys(query).length) throw new AppError("Unsupported bid query parameter", 400);

  return prisma.$transaction(async tx => {
    const bid = await tx.bid.findFirst({
      where: { id: bidId, providerId: userId },
      select: { ...bidSelect, note: true, etaMinutes: true },
    });
    if (!bid) throw new AppError("Bid not found", 404);

    const categoryIds = await eligibleCategoryIds(tx, userId);
    const visibleRequest = categoryIds.length && await tx.repairRequest.findFirst({
      where: { id: bid.requestId, ...providerRequestEligibility(categoryIds, new Date(), userId) },
      select: { id: true },
    });
    return { bid: { ...serializeBid(bid, userId), canViewRequest: Boolean(visibleRequest) } };
  }, { isolationLevel: "RepeatableRead" });
}
