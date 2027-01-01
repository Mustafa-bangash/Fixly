import { assertPreBidMessagePrivacy } from "./preBidMessagePolicy.js";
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

function previewText(text) {
  if (!text) return null;
  try {
    assertPreBidMessagePrivacy(text);
    return text.trim();
  } catch (error) {
    if (error instanceof AppError && error.status === 400) return null;
    throw error;
  }
}

function jobCard({ category, categoryNameSnapshot, media, bids, description, serviceArea, ...job }) {
  return {
    ...job, category: { ...category, name: categoryNameSnapshot ?? category.name },
    description: previewText(description)?.slice(0, 280) ?? null,
    serviceArea: previewText(serviceArea),
    photoCount: media.filter(item => item.mediaType === "PHOTO").length,
    videoCount: media.filter(item => item.mediaType === "VIDEO").length,
    myBid: bids[0] ?? null,
  };
}

export async function listProviderRepairRequests({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  const feed = query.view === "feed";
  const allowed = feed ? ["page", "limit", "view", "service", "sort"] : ["page", "limit"];
  if (Object.keys(query).some(key => !allowed.includes(key)) ||
      (query.sort !== undefined && !["newest", "deadline"].includes(query.sort)) ||
      (query.service !== undefined && (typeof query.service !== "string" || !query.service || query.service.length > 128))) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1000000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");

  return prisma.$transaction(async tx => {
    const categoryIds = await eligibleCategoryIds(tx, userId);
    if (!categoryIds.length) {
      return { requests: [], ...(feed && { categories: [] }), pagination: { page, limit, total: 0, totalPages: 0 } };
    }

    // One cutoff for count and page; reading never changes persisted statuses.
    const eligible = providerRequestEligibility(categoryIds, new Date(), userId);
    const categories = feed && await tx.serviceCategory.findMany({
      where: { repairRequests: { some: eligible } },
      select: { id: true, name: true }, orderBy: { name: "asc" },
    });
    const where = query.service ? { ...eligible, categoryId: { in: categoryIds.filter(id => id === query.service) } } : eligible;
    const total = await tx.repairRequest.count({ where });
    const requests = await tx.repairRequest.findMany({
      where,
      orderBy: [
        { isEmergency: "desc" },
        ...(query.sort === "deadline" ? [{ biddingDeadline: { sort: "asc", nulls: "last" } }] : []),
        { createdAt: "desc" }, { id: "desc" },
      ],
      skip: (page - 1) * limit,
      take: limit,
      select: feed ? {
        id: true, categoryNameSnapshot: true, category: { select: { id: true, name: true } },
        description: true, serviceArea: true, isEmergency: true, emergencyType: true, biddingDeadline: true,
        media: { where: { cleanupStatus: "NOT_REQUIRED" }, select: { mediaType: true } },
        bids: { where: { providerId: userId, status: "PENDING" }, take: 1, select: { id: true, status: true } },
      } : providerRequestSelect,
    });
    return { requests: requests.map(feed ? jobCard : withServiceDisplay), ...(feed && { categories }), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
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
