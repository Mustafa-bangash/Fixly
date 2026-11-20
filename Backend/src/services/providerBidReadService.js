import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { eligibleCategoryIds, isRepairRequestId, providerRequestEligibility } from "./providerRequestEligibility.js";

const bidSelect = {
  id: true, requestId: true, price: true, status: true, createdAt: true,
  request: { select: {
    status: true, biddingDeadline: true,
    category: { select: { id: true, name: true } },
  } },
};

function serializeBid(bid) {
  return { ...bid, price: bid.price.toFixed() };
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
      bids: bids.map(serializeBid),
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
      where: { id: bid.requestId, ...providerRequestEligibility(categoryIds) },
      select: { id: true },
    });
    return { bid: { ...serializeBid(bid), canViewRequest: Boolean(visibleRequest) } };
  }, { isolationLevel: "RepeatableRead" });
}
