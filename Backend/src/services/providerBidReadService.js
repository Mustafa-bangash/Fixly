import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { requestServiceSelect, withServiceDisplay } from "./marketplaceCatalog.js";
import { bidLifecycleBlockReason, bidProviderBlockReason, eligibleCategoryIds, isRepairRequestId, providerRequestEligibility } from "./providerRequestEligibility.js";

const bidSelect = {
  id: true, requestId: true, warrantyDays: true, price: true, status: true, createdAt: true, etaMinutes: true,
  request: { select: {
    status: true, biddingDeadline: true, customerId: true, isEmergency: true, emergencyType: true,
    ...requestServiceSelect,
    job: { select: {
      id: true, status: true, customerId: true, providerId: true,
      acceptedBid: { select: { id: true, requestId: true, providerId: true, status: true } },
    } },
  } },
};

function serializeBid(bid, providerId, includeBooking = false) {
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
  const result = { ...bid, request: withServiceDisplay(request), price: bid.price.toFixed(), statusLabel, statusMessage };
  // A request can have a booking with a different provider. Only link its winning bid.
  if (includeBooking && bid.status === "ACCEPTED" && job?.providerId === providerId &&
      job.customerId === customerId && winner?.id === bid.id && winner.requestId === bid.requestId &&
      winner.providerId === providerId && winner.status === "ACCEPTED") {
    result.booking = { id: job.id, status: job.status };
  }
  return result;
}

const tabs = { all: [], pending: ["PENDING"], accepted: ["ACCEPTED"], closed: ["REJECTED", "WITHDRAWN"] };

export async function listProviderBids({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  const { tab } = query;
  if (Object.keys(query).some(key => !["page", "limit", "tab"].includes(key)) ||
      (tab !== undefined && (typeof tab !== "string" || !Object.hasOwn(tabs, tab)))) {
    throw new AppError("Unsupported bid query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1_000_000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");
  const owner = { providerId: userId };

  return prisma.$transaction(async tx => {
    let counts;
    if (tab) {
      const groups = await tx.bid.groupBy({ by: ["status"], where: owner, _count: { _all: true } });
      counts = Object.fromEntries(Object.entries(tabs).map(([name, statuses]) => [
        name, groups.reduce((sum, group) => sum +
          (!statuses.length || statuses.includes(group.status) ? group._count._all : 0), 0),
      ]));
    }
    const where = tab && tabs[tab].length ? { ...owner, status: { in: tabs[tab] } } : owner;
    const total = counts ? counts[tab] : await tx.bid.count({ where });
    const bids = await tx.bid.findMany({
      where, select: bidSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit, take: limit,
    });
    return {
      bids: bids.map(bid => serializeBid(bid, userId, Boolean(tab))),
      ...(counts && { counts }),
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
      select: {
        serviceArea: true,
        bids: { where: { status: "ACCEPTED" }, select: { id: true }, take: 1 },
      },
    });
    const canRevise = bid.status === "PENDING" && Boolean(visibleRequest) &&
      !bidLifecycleBlockReason({ ...bid.request, assigned: visibleRequest.bids.length > 0 }) &&
      (await bidProviderBlockReason(tx, {
        providerId: userId, categoryId: bid.request.categoryId,
        isEmergency: bid.request.isEmergency, serviceArea: visibleRequest.serviceArea,
      })) === null;
    return { bid: { ...serializeBid(bid, userId, true), canViewRequest: Boolean(visibleRequest), canRevise } };
  }, { isolationLevel: "RepeatableRead" });
}
