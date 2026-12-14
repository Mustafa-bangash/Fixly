import { positiveInteger } from "../utils/pagination.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { requestServiceSelect, withServiceDisplay } from "./marketplaceCatalog.js";
import {
  bidLifecycleBlockReason, bidProviderBlockReason, eligibleCategoryIds, isRepairRequestId, providerRequestEligibility,
} from "./providerRequestEligibility.js";

// Discovery is visible before hiring: never select exact location or customer data.
const providerRequestSelect = {
  id: true,
  ...requestServiceSelect,
  description: true,
  isComplexJob: true,
  isEmergency: true,
  emergencyType: true,
  status: true,
  serviceArea: true,
  createdAt: true,
  submittedAt: true,
  biddingDurationMinutes: true,
  biddingDeadline: true,
  category: { select: { id: true, name: true, description: true } },
};

export async function listProviderRepairRequests({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (Object.keys(query).some(key => !["page", "limit"].includes(key))) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1000000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");

  return prisma.$transaction(async tx => {
    const categoryIds = await eligibleCategoryIds(tx, userId);
    if (!categoryIds.length) {
      return { requests: [], pagination: { page, limit, total: 0, totalPages: 0 } };
    }

    // One cutoff for count and page; reading never changes persisted statuses.
    const where = providerRequestEligibility(categoryIds, new Date(), userId);
    const total = await tx.repairRequest.count({ where });
    const requests = await tx.repairRequest.findMany({
      where,
      orderBy: [{ isEmergency: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: providerRequestSelect,
    });
    return { requests: requests.map(withServiceDisplay), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: "RepeatableRead" });
}

export async function getProviderRepairRequest({ userId, requestId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId)) {
    throw new AppError("Invalid repair request ID", 400);
  }
  if (Object.keys(query).length) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  return prisma.$transaction(async tx => {
    const categoryIds = await eligibleCategoryIds(tx, userId);
    if (!categoryIds.length) throw new AppError("Repair request not found", 404);
    const request = await tx.repairRequest.findFirst({
      where: { id: requestId, ...providerRequestEligibility(categoryIds, new Date(), userId) },
      select: {
        ...providerRequestSelect,
        bids: {
          where: { providerId: userId, status: "PENDING" },
          take: 1,
          select: { id: true, status: true },
        },
        _count: { select: { bids: { where: { status: "ACCEPTED" } } } },
        media: {
          where: { cleanupStatus: "NOT_REQUIRED" },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true, mediaType: true, fileUrl: true, stage: true, createdAt: true },
        },
      },
    });
    if (!request) throw new AppError("Repair request not found", 404);
    const { bids, _count, ...details } = request;
    const myBid = bids[0] ?? null;
    const hasAcceptedBid = _count.bids > 0;
    // The visibility query already excludes requests with a Job and elapsed deadlines.
    const reason = !hasAcceptedBid && myBid ? "BID_SUBMITTED" :
      bidLifecycleBlockReason({ ...details, assigned: hasAcceptedBid }) ??
      await bidProviderBlockReason(tx, { providerId: userId, categoryId: details.categoryId, isEmergency: details.isEmergency, serviceArea: details.serviceArea });
    return { request: { ...withServiceDisplay(details), myBid, hasAcceptedBid, bidEligibility: { canSubmit: reason === null, reason } } };
  }, { isolationLevel: "RepeatableRead" });
}
