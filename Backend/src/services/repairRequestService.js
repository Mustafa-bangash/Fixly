import { providerRatingAggregates } from "./providerRatings.js";
import { customerScoreView, providerScoreAggregates } from "./providerScoreService.js";

import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";
import { marketplaceCatalogError, requestServiceSelect, withServiceDisplay } from "./marketplaceCatalog.js";

import { serviceAreas, serviceLocationSelect, validateServiceLocation } from "./serviceLocation.js";

const ALLOWED_EMERGENCY_TYPES = [
  "GAS_LEAK",
  "ELECTRICAL_SPARK",
  "FLOODING",
];

const NORMAL_BIDDING_DURATION_MINUTES = 48 * 60;

async function draftClassification(tx, { categoryId, subcategoryId = null }) {
  if (typeof categoryId !== "string" || !categoryId.trim()) {
    throw new AppError("Service category is required", 400);
  }
  categoryId = categoryId.trim();
  if (subcategoryId !== null) {
    if (typeof subcategoryId !== "string" || !subcategoryId.trim()) {
      throw new AppError("Invalid service subcategory ID", 400);
    }
    subcategoryId = subcategoryId.trim();
    const child = await tx.serviceSubcategory.findFirst({
      where: { id: subcategoryId, categoryId },
      select: { id: true },
    });
    if (!child) throw new AppError("Subcategory does not belong to the selected category", 400);
  }
  return { categoryId, subcategoryId };
}

function getEmergencyBiddingDuration() {
  const configuredDuration = Number(
    process.env.EMERGENCY_BIDDING_DURATION_MINUTES ?? 15,
  );

  if (
    !Number.isInteger(configuredDuration) ||
    configuredDuration < 15 ||
    configuredDuration > 30
  ) {
    throw new AppError(
      "Emergency bidding duration must be configured between 15 and 30 minutes",
      500,
    );
  }

  return configuredDuration;
}

function validateSubmissionFields(request) {
  if (!request.categoryId) {
    throw new AppError("Service category is required", 400);
  }

  if (
    typeof request.description !== "string" ||
    !request.description.trim() ||
    request.description.trim().length > 5000
  ) {
    throw new AppError(
      "A valid repair description is required (maximum 5000 characters)",
      400,
    );
  }

  if (
    typeof request.serviceArea !== "string" ||
    !serviceAreas.includes(request.serviceArea)
  ) {
    throw new AppError(
      "Service area must be Islamabad or Rawalpindi",
      400,
    );
  }

  if (
    typeof request.detailedAddress !== "string" ||
    !request.detailedAddress.trim() ||
    request.detailedAddress.trim().length > 500
  ) {
    throw new AppError(
      "A valid detailed address is required (maximum 500 characters)",
      400,
    );
  }

  if (request.isEmergency) {
    if (!ALLOWED_EMERGENCY_TYPES.includes(request.emergencyType)) {
      throw new AppError(
        "A valid emergency type is required for emergency requests",
        400,
      );
    }
  } else if (request.emergencyType !== null) {
    throw new AppError(
      "Non-emergency requests cannot have an emergency type",
      400,
    );
  }
}

/**
 * Create a repair request in DRAFT status.
 * Bidding starts only after final submission.
 */
export async function createRepairRequestDraft({
  userId,
  categoryId,
  subcategoryId,
  description,
  isComplexJob = false,
  isEmergency = false,
  emergencyType = null,
  serviceArea,
  detailedAddress,
  landmark, latitude, longitude, locationSource,
}) {
  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (
    typeof categoryId !== "string" ||
    !categoryId.trim()
  ) {
    throw new AppError("Service category is required", 400);
  }

  if (
    typeof description !== "string" ||
    !description.trim()
  ) {
    throw new AppError("Repair description is required", 400);
  }

  const cleanedDescription = description.trim();

  if (cleanedDescription.length > 5000) {
    throw new AppError(
      "Repair description cannot exceed 5000 characters",
      400,
    );
  }

  if (typeof isComplexJob !== "boolean") {
    throw new AppError("isComplexJob must be true or false", 400);
  }

  if (typeof isEmergency !== "boolean") {
    throw new AppError("isEmergency must be true or false", 400);
  }

  const location = validateServiceLocation({
    serviceArea, detailedAddress, landmark, latitude, longitude, locationSource,
  });

  let validatedEmergencyType = null;

  if (isEmergency) {
    if (
      typeof emergencyType !== "string" ||
      !ALLOWED_EMERGENCY_TYPES.includes(emergencyType)
    ) {
      throw new AppError(
        "A valid emergency type is required for emergency requests",
        400,
      );
    }

    validatedEmergencyType = emergencyType;
  } else if (
    emergencyType !== null &&
    emergencyType !== undefined &&
    emergencyType !== ""
  ) {
    throw new AppError(
      "Emergency type must only be provided for emergency requests",
      400,
    );
  }

  const classification = await draftClassification(prisma, { categoryId, subcategoryId });
  return withServiceDisplay(await prisma.repairRequest.create({
    data: {
      customerId: userId,
      ...classification,
      description: cleanedDescription,
      isComplexJob,
      isEmergency,
      emergencyType: validatedEmergencyType,
      ...location,
      status: "DRAFT",
      submittedAt: null,
      biddingDurationMinutes: null,
      biddingDeadline: null,
    },
    select: {
      id: true,
      customerId: true,
      ...requestServiceSelect,
      description: true,
      isComplexJob: true,
      isEmergency: true,
      emergencyType: true,
      status: true,
      createdAt: true,
      ...serviceLocationSelect,
      submittedAt: true,
      biddingDurationMinutes: true,
      biddingDeadline: true,
    },
  }).catch(error => { throw marketplaceCatalogError(error); }));
}

export async function updateDraftClassification({ userId, requestId, input }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId)) throw new AppError("Invalid repair request ID", 400);
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["categoryId", "subcategoryId"].includes(key))) {
    throw new AppError("Invalid service classification fields", 400);
  }

  return prisma.$transaction(async tx => {
    const [draft] = await tx.$queryRaw`SELECT status, "lastActivityAt" FROM public."RepairRequest"
      WHERE id = ${requestId} AND "customerId" = ${userId} FOR UPDATE`;
    if (!draft) throw new AppError("Repair request not found", 404);
    const now = new Date();
    if (draft.status === "EXPIRED" ||
        (draft.status === "DRAFT" && draft.lastActivityAt.getTime() <= now.getTime() - 24 * 60 * 60 * 1000)) {
      throw new AppError("This draft has expired", 410);
    }
    if (draft.status !== "DRAFT") throw new AppError("Only active drafts can change the service", 409);

    const classification = await draftClassification(tx, input);
    const updated = await tx.repairRequest.update({
      where: { id: requestId },
      data: { ...classification, lastActivityAt: now },
      select: { id: true, status: true, ...requestServiceSelect },
    });
    return { draft: withServiceDisplay(updated) };
  }, { isolationLevel: "ReadCommitted" }).catch(error => { throw marketplaceCatalogError(error); });
}

export async function updateDraftServiceLocation({ userId, requestId, input }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId)) throw new AppError("Invalid repair request ID", 400);
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !Object.hasOwn(serviceLocationSelect, key))) {
    throw new AppError("Invalid service location fields", 400);
  }
  const location = validateServiceLocation(input);
  const now = new Date();
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const owner = { id: requestId, customerId: userId };
  const [draft] = await prisma.repairRequest.updateManyAndReturn({
    where: { ...owner, status: "DRAFT", lastActivityAt: { gt: cutoff } },
    data: { ...location, lastActivityAt: now },
    select: { id: true, status: true, ...serviceLocationSelect },
  });
  if (draft) return { draft };

  const current = await prisma.repairRequest.findFirst({
    where: owner, select: { status: true, lastActivityAt: true },
  });
  if (!current) throw new AppError("Repair request not found", 404);
  if (current.status === "EXPIRED" || (current.status === "DRAFT" && current.lastActivityAt <= cutoff)) {
    throw new AppError("This draft has expired", 410);
  }
  throw new AppError("Only active drafts can change the service location", 409);
}

/**
 * Submit an existing draft and open it for bidding.
 *
 * Expired drafts cannot be submitted, even if the scheduled cleanup
 * worker has not run yet.
 *
 * Submission and deadline persistence happen in one transaction.
 * Repeated submissions of an already-open request are idempotent.
 */
export async function submitRepairRequest({ userId, requestId }) {
  if (!userId) {
    throw new AppError("Authentication required", 401);
  }

  if (
    typeof requestId !== "string" ||
    !requestId.trim()
  ) {
    throw new AppError("Repair request ID is required", 400);
  }

  const now = new Date();
  const expiryCutoff = new Date(
    now.getTime() - 24 * 60 * 60 * 1000,
  );

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM public."RepairRequest" WHERE id = ${requestId.trim()} FOR UPDATE`;
    const request = await tx.repairRequest.findUnique({
      where: { id: requestId.trim() },
      select: {
        id: true,
        customerId: true,
        ...requestServiceSelect,
        description: true,
        isComplexJob: true,
        isEmergency: true,
        emergencyType: true,
        status: true,
        ...serviceLocationSelect,
        lastActivityAt: true,
        submittedAt: true,
        biddingDurationMinutes: true,
        biddingDeadline: true,
      },
    });

    if (!request) {
      throw new AppError("Repair request not found", 404);
    }

    if (request.customerId !== userId) {
      throw new AppError(
        "You are not allowed to submit this repair request",
        403,
      );
    }

    // Repeated submission of an already-open request is idempotent.
    if (
      request.status === "OPEN" &&
      request.submittedAt &&
      request.biddingDurationMinutes !== null &&
      request.biddingDeadline
    ) {
      return {
        request,
        alreadySubmitted: true,
      };
    }

    if (request.status === "EXPIRED") {
      return { expired: true };
    }

    if (request.status !== "DRAFT") {
      throw new AppError(
        "Only draft repair requests can be submitted",
        409,
      );
    }

    // Expire stale drafts and schedule their media for cleanup.
    if (request.lastActivityAt <= expiryCutoff) {
      const expired = await tx.repairRequest.updateMany({
        where: {
          id: request.id,
          customerId: userId,
          status: "DRAFT",
          lastActivityAt: { lte: expiryCutoff },
        },
        data: { status: "EXPIRED" },
      });

      if (expired.count === 1) {
        await tx.requestMedia.updateMany({
          where: { requestId: request.id },
          data: {
            cleanupStatus: "PENDING",
            cleanupRetryAt: now,
            cleanupLastError: null,
          },
        });

        return { expired: true };
      }

      // Another operation changed the request concurrently.
      const currentRequest = await tx.repairRequest.findUnique({
        where: { id: request.id },
        select: { status: true },
      });

      if (currentRequest?.status === "EXPIRED") {
        return { expired: true };
      }

      throw new AppError(
        "This draft has changed. Refresh the request and try again",
        409,
      );
    }

    validateSubmissionFields(request);

    // Only count media that is not scheduled for cleanup.
    const media = await tx.requestMedia.findMany({
      where: {
        requestId: request.id,
        cleanupStatus: "NOT_REQUIRED",
      },
      select: {
        id: true,
        mediaType: true,
        fileUrl: true,
      },
    });

    const images = media.filter(
      (item) => item.mediaType === "PHOTO",
    );

    const videos = media.filter(
      (item) => item.mediaType === "VIDEO",
    );

    if (images.length + videos.length === 0) {
      throw new AppError(
        "Upload at least one image or one video before submitting",
        400,
      );
    }

    if (images.length > 10) {
      throw new AppError(
        "A repair request cannot contain more than 10 images",
        400,
      );
    }

    if (videos.length > 1) {
      throw new AppError(
        "A repair request cannot contain more than one video",
        400,
      );
    }

    if (
      media.some(
        (item) =>
          !item.fileUrl ||
          !item.fileUrl.trim() ||
          !["PHOTO", "VIDEO"].includes(item.mediaType),
      )
    ) {
      throw new AppError(
        "One or more uploaded media records are invalid",
        400,
      );
    }

    const durationMinutes = request.isEmergency
      ? getEmergencyBiddingDuration()
      : NORMAL_BIDDING_DURATION_MINUTES;

    const submittedAt = request.isEmergency ? await databaseTime(tx) : new Date();
    const biddingDeadline = new Date(
      submittedAt.getTime() + durationMinutes * 60 * 1000,
    );

    const submissionCutoff = new Date(
        Date.now() - 24 * 60 * 60 * 1000,
    );

    // Require the draft to still be active when submitting.
    const submission = await tx.repairRequest.updateMany({
      where: {
        id: request.id,
        customerId: userId,
        status: "DRAFT",
        lastActivityAt: { gt: submissionCutoff },
      },
      data: {
        status: "OPEN",
        submittedAt,
        biddingDurationMinutes: durationMinutes,
        biddingDeadline,
        lastActivityAt: submittedAt,
      },
    });

    if (submission.count !== 1) {
      // The draft may have crossed the expiry cutoff while validating.
      const expired = await tx.repairRequest.updateMany({
        where: {
            id: request.id,
            customerId: userId,
            status: "DRAFT",
            lastActivityAt: {
                lte: new Date(Date.now() - 24 * 60 * 60 * 1000),
            },
        },
        data: { status: "EXPIRED" },
      });

      if (expired.count === 1) {
        await tx.requestMedia.updateMany({
          where: { requestId: request.id },
          data: {
            cleanupStatus: "PENDING",
            cleanupRetryAt: new Date(),
            cleanupLastError: null,
          },
        });

        return { expired: true };
      }

      throw new AppError(
        "This draft has changed. Refresh the request and try again",
        409,
      );
    }

    const submittedRequest = await tx.repairRequest.findUnique({
      where: { id: request.id },
      select: {
        id: true,
        customerId: true,
        ...requestServiceSelect,
        description: true,
        isComplexJob: true,
        isEmergency: true,
        emergencyType: true,
        status: true,
        ...serviceLocationSelect,
        submittedAt: true,
        biddingDurationMinutes: true,
        biddingDeadline: true,
      },
    });

    return {
      request: submittedRequest,
      alreadySubmitted: false,
    };
  }, { isolationLevel: "ReadCommitted" }).catch(error => { throw marketplaceCatalogError(error); });

  // Throw after the transaction commits, so expiry changes are preserved.
  if (result.expired) {
    throw new AppError(
      "This draft has expired and can no longer be submitted",
      410,
    );
  }

  return {
    ...withServiceDisplay(result.request),
    alreadySubmitted: result.alreadySubmitted,
  };
}


/**
 * Get service categories for the repair request form.
 */
export async function getServiceCategories() {
  return prisma.$transaction(tx => tx.serviceCategory.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      name: true,
      description: true,
      subcategories: {
        where: { status: "ACTIVE" },
        orderBy: { name: "asc" },
        select: { id: true, categoryId: true, name: true, description: true },
      },
    },
    orderBy: { name: "asc" },
  }), { isolationLevel: "RepeatableRead" });
}

// Public read projections deliberately exclude ownership and cleanup internals.
const REQUEST_STATUSES = new Set([
  "DRAFT", "OPEN", "BIDDING_CLOSED", "CONFIRMED",
  "IN_PROGRESS", "COMPLETED", "CANCELLED", "EXPIRED",
]);
const publicRequestSelect = {
  id: true, ...requestServiceSelect, description: true,
  isComplexJob: true, isEmergency: true, emergencyType: true,
  status: true, serviceArea: true, detailedAddress: true,
  latitude: true, longitude: true, createdAt: true, submittedAt: true,
  biddingDurationMinutes: true, biddingDeadline: true,
  category: { select: { id: true, name: true, description: true } },
  _count: { select: { bids: { where: { status: { not: "WITHDRAWN" } } } } },
};
const availableMediaWhere = { cleanupStatus: "NOT_REQUIRED" };
const requestDetailSelect = {
  ...publicRequestSelect,
  ...serviceLocationSelect,
  media: {
    where: availableMediaWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, mediaType: true, fileUrl: true, stage: true, createdAt: true },
  },
};
const cancellationSelect = {
  job: { select: { id: true } },
  bids: { where: { status: "ACCEPTED" }, select: { id: true }, take: 1 },
};

function hasAcceptedBidOrBooking(row) {
  return Boolean(row.job || row.bids.length);
}

async function databaseTime(tx) {
  const [row] = await tx.$queryRaw`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS cutoff`;
  return row.cutoff;
}

// Only enrich owned, unassigned emergencies. A partial scan cannot establish zero matches.
async function emergencyFeedback(tx, rows) {
  const ids = rows.filter(row => row.isEmergency && ["OPEN", "BIDDING_CLOSED"].includes(row.status)
    && !hasAcceptedBidOrBooking(row)).map(row => row.id);
  if (!ids.length) return new Map();
  const requests = await tx.repairRequest.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, status: true, biddingDeadline: true,
      emergencyBroadcast: { select: { state: true } },
      broadcasts: { select: { providerId: true }, take: 1 },
      bids: { where: { status: "PENDING" }, select: { id: true }, take: 1 },
    },
  });
  const now = await databaseTime(tx);
  return new Map(requests.map(row => {
    const closed = row.status === "BIDDING_CLOSED" || (row.biddingDeadline && row.biddingDeadline <= now);
    const unmatched = row.emergencyBroadcast?.state === "COMPLETE" && !row.broadcasts.length && !row.bids.length;
    let emergencyFeedback = "BIDDING";
    if (closed) emergencyFeedback = row.bids.length ? "REVIEW_BIDS" : "NO_BIDS";
    else if (unmatched) emergencyFeedback = "NO_INITIAL_MATCH";
    else if (row.emergencyBroadcast?.state === "PENDING" && !row.bids.length && !row.broadcasts.length) emergencyFeedback = "MATCHING";
    return [row.id, { emergencyFeedback }];
  }));
}

function canCancelRequest(row, asOf = Date.now()) {
  if (row.isEmergency) return ["OPEN", "BIDDING_CLOSED"].includes(row.status) && !hasAcceptedBidOrBooking(row);
  return row.status === "OPEN" && !hasAcceptedBidOrBooking(row) &&
    (row.biddingDeadline === null || row.biddingDeadline.getTime() > asOf);
}

export async function cancelRepairRequest({ userId, requestId }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (!isRepairRequestId(requestId)) throw new AppError("Invalid repair request ID", 400);

  return prisma.$transaction(async tx => {
    // The request is the first lock for cancellation, messaging and booking guards.
    const [owned] = await tx.$queryRaw`SELECT id FROM "RepairRequest"
      WHERE id = ${requestId} AND "customerId" = ${userId} FOR UPDATE`;
    if (!owned) throw new AppError("Repair request not found", 404);
    const row = await tx.repairRequest.findUnique({
      where: { id: requestId },
      select: { ...requestDetailSelect, ...cancellationSelect },
    });
    const alreadyCancelled = row.status === "CANCELLED" && !row.job && !row.bids.length;
    if (!alreadyCancelled) {
      // A cancellation waiting for the request lock can cross the deadline.
      if (!canCancelRequest(row)) throw new AppError("This request can no longer be cancelled.", 409);
      await tx.repairRequest.update({ where: { id: requestId }, data: { status: "CANCELLED" }, select: { id: true } });
    }
    return {
      alreadyCancelled,
      request: { ...publicRequest({ ...row, status: "CANCELLED" }, true), canCancel: false },
    };
  }, { isolationLevel: "ReadCommitted" });
}

function publicRequest(row, includeMedia = false, ratingAggregates) {
  const { _count, media, job, bids, ...request } = row;
  const photoCount = media.filter(item => item.mediaType === "PHOTO").length;
  const videoCount = media.filter(item => item.mediaType === "VIDEO").length;
  return {
    ...withServiceDisplay(request),
    bidCount: _count.bids,
    mediaCount: media.length,
    photoCount,
    videoCount,
    ...(includeMedia ? { media } : {}),
    ...(ratingAggregates ? { completedJob: completedJobProfile({ id: request.id, job, bids }, ratingAggregates.aggregates, ratingAggregates.userId) } : {}),
  };
}

function completedHistory(query) {
  if (query.history === undefined) return false;
  if (query.history !== "completed") throw new AppError("history must be completed", 400);
  return true;
}

function historyEligibility(userId) {
  return {
    status: "COMPLETED",
    job: { is: { customerId: userId, status: "COMPLETED", completedAt: { not: null } } },
  };
}

const completedJobSelect = {
  id: true, completedAt: true,
  provider: { select: {
    userId: true, isVerified: true, completedJobsCount: true,
    user: { select: { fullName: true, profilePhotoUrl: true } },
  } },
  acceptedBid: { select: { price: true, requestId: true, providerId: true } },
  payment: { select: { amount: true, method: true, walletProvider: true, status: true, paidAt: true } },
  rating: { select: { customerId: true, providerId: true, stars: true, writtenReview: true, createdAt: true } },
  warranty: { select: { issuedAt: true, expiresAt: true, status: true } },
};
const historyProjection = {
  job: { select: completedJobSelect },
  bids: {
    where: { status: { in: ["PENDING", "REJECTED"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { price: true },
  },
};

function completedJobProfile(row, aggregates, userId) {
  const job = row.job;
  const providerId = job.provider.userId;
  const aggregate = aggregates.get(providerId);
  const payment = job.payment;
  const rating = job.rating;
  return {
    id: job.id,
    completedAt: job.completedAt,
    provider: {
      fullName: job.provider.user.fullName,
      profilePhotoUrl: job.provider.user.profilePhotoUrl,
      isVerified: job.provider.isVerified,
      completedJobsCount: job.provider.completedJobsCount,
      ratingAverage: aggregate?.average ?? null,
      ratingCount: aggregate?.count ?? 0,
    },
    acceptedBidPrice: job.acceptedBid.requestId === row.id && job.acceptedBid.providerId === providerId
      ? job.acceptedBid.price.toString() : null,
    payment: payment ? { amount: payment.amount.toString(), method: payment.method, walletProvider: payment.walletProvider, status: payment.status, paidAt: payment.paidAt } : null,
    customerRating: rating && rating.customerId === userId && rating.providerId === providerId
      ? { stars: rating.stars, writtenReview: rating.writtenReview, createdAt: rating.createdAt } : null,
    warranty: job.warranty ? { issuedAt: job.warranty.issuedAt, expiresAt: job.warranty.expiresAt, status: job.warranty.status } : null,
    otherBidPrices: row.bids.map(bid => bid.price.toString()),
  };
}

function positiveInteger(value, fallback, maximum, name) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value)) {
    throw new AppError(`${name} must be a positive integer`, 400);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > maximum) {
    throw new AppError(`${name} must not exceed ${maximum}`, 400);
  }
  return number;
}

export async function listMyRepairRequests({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (Object.keys(query).some(key => !["page", "limit", "status", "history"].includes(key))) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1000000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");
  if (query.status !== undefined && !REQUEST_STATUSES.has(query.status)) {
    throw new AppError("Invalid request status", 400);
  }
  const history = completedHistory(query);
  if (history && query.status !== undefined && query.status !== "COMPLETED") {
    throw new AppError("Completed history requires status COMPLETED when supplied", 400);
  }
  const where = { customerId: userId, ...(query.status ? { status: query.status } : {}), ...(history ? historyEligibility(userId) : {}) };
  // Keep the rows and pagination total consistent during concurrent submissions.
  return prisma.$transaction(async tx => {
    const total = await tx.repairRequest.count({ where });
    const rows = await tx.repairRequest.findMany({
      where,
      orderBy: history ? [{ job: { completedAt: "desc" } }, { id: "desc" }] : [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: {
        ...publicRequestSelect,
        ...(history ? historyProjection : cancellationSelect),
        media: { where: availableMediaWhere, select: { mediaType: true } },
      },
    });
    const ratings = history ? { aggregates: await providerRatingAggregates(tx, rows.map(row => row.job.provider.userId)), userId } : undefined;
    const feedback = await emergencyFeedback(tx, rows);
    const asOf = Date.now();
    return {
      requests: rows.map(row => ({
        ...publicRequest(row, false, ratings), ...feedback.get(row.id),
        ...(!history && { canCancel: canCancelRequest(row, asOf), hasAcceptedBidOrBooking: hasAcceptedBidOrBooking(row) }),
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }, { isolationLevel: "RepeatableRead" });
}

export async function getMyRepairRequest({ userId, requestId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (typeof requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new AppError("Invalid repair request ID", 400);
  }
  const history = completedHistory(query);
  const read = async client => {
    const row = await client.repairRequest.findFirst({
      where: { id: requestId, customerId: userId, ...(history ? historyEligibility(userId) : {}) },
      select: {
        ...requestDetailSelect,
        ...(history ? historyProjection : cancellationSelect),
      },
    });
    if (!row) throw new AppError("Repair request not found", 404);
    const ratings = history ? { aggregates: await providerRatingAggregates(client, [row.job.provider.userId]), userId } : undefined;
    return { request: {
      ...publicRequest(row, true, ratings), ...(await emergencyFeedback(client, [row])).get(row.id),
      ...(!history && { canCancel: canCancelRequest(row) }),
    } };
  };
  return prisma.$transaction(read, { isolationLevel: "RepeatableRead" });
}


const VISIBLE_OFFER_STATUSES = ["PENDING", "ACCEPTED", "REJECTED"];
const OFFER_ORDER = {
  newest: [{ createdAt: "desc" }, { id: "desc" }],
  priceAsc: [{ price: "asc" }, { createdAt: "desc" }, { id: "desc" }],
  etaAsc: [{ etaMinutes: "asc" }, { createdAt: "desc" }, { id: "desc" }],
};
const publicOfferSelect = {
  id: true, status: true, price: true, warrantyDays: true, etaMinutes: true, note: true, createdAt: true,
  provider: { select: {
    userId: true, isVerified: true, completedJobsCount: true,
    user: { select: { fullName: true, profilePhotoUrl: true, providerModerationState: true } },
    skills: {
      where: { verificationStatus: "APPROVED", removedAt: null },
      orderBy: [{ category: { name: "asc" } }, { id: "asc" }],
      select: { category: { select: { name: true } } },
    },
  } },
};

/** Read recorded offers only. This function never determines hiring eligibility. */
export async function getMyRepairRequestOffers({ userId, requestId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (typeof requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new AppError("Invalid repair request ID", 400);
  }
  if (Object.keys(query).some(key => !["page", "limit", "status", "sort"].includes(key))) {
    throw new AppError("Unsupported offers query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1000000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");
  if (query.status !== undefined && !VISIBLE_OFFER_STATUSES.includes(query.status)) {
    throw new AppError("Invalid offer status", 400);
  }
  const sort = query.sort === undefined ? "newest" : query.sort;
  if (typeof sort !== "string" || !Object.hasOwn(OFFER_ORDER, sort)) throw new AppError("Invalid offer sort", 400);

  return prisma.$transaction(async tx => {
    const request = await tx.repairRequest.findFirst({
      where: { id: requestId, customerId: userId },
      select: {
        id: true, status: true, biddingDeadline: true, customerId: true, isEmergency: true,
        job: { select: {
          customerId: true, providerId: true,
          acceptedBid: { select: { id: true, requestId: true, providerId: true, status: true } },
        } },
      },
    });
    if (!request) throw new AppError("Repair request not found", 404);
    const asOf = request.isEmergency ? await databaseTime(tx) : new Date();
    const winner = request.job?.acceptedBid;
    const selectedBidId = winner?.requestId === request.id && winner.status === "ACCEPTED" &&
      winner.providerId === request.job.providerId && request.job.customerId === request.customerId
      ? winner.id : null;
    const context = {
      id: request.id, status: request.status, biddingDeadline: request.biddingDeadline,
      biddingDeadlinePassed: request.biddingDeadline === null ? null : request.biddingDeadline.getTime() <= asOf.getTime(),
      hasJob: request.job !== null,
      selectedBidId,
    };
    if (request.status === "DRAFT") {
      return { request: context, offers: [], pagination: { page, limit, total: 0, totalPages: 0 }, asOf };
    }
    const where = { requestId: request.id, status: query.status ?? { in: VISIBLE_OFFER_STATUSES } };
    const total = await tx.bid.count({ where });
    const rows = await tx.bid.findMany({
      where, orderBy: OFFER_ORDER[sort], skip: (page - 1) * limit, take: limit,
      select: publicOfferSelect,
    });
    // Required Prisma relations normally guarantee this. Never synthesize a provider
    // or discard rows after pagination if corrupt/legacy data violates that guarantee.
    if (rows.some(row => !row.provider || typeof row.provider.userId !== "string" ||
        typeof row.provider.user?.fullName !== "string" || !Array.isArray(row.provider.skills) ||
        row.provider.skills.some(skill => typeof skill.category?.name !== "string"))) {
      throw new AppError("Offers are temporarily unavailable. Please try again.", 500);
    }
    const scores = await providerScoreAggregates(tx, rows.map(row => row.provider.userId));
    const offers = rows.map(row => ({
      id: row.id, status: row.status, price: row.price.toFixed(), warrantyDays: row.warrantyDays, etaMinutes: row.etaMinutes,
      ...(row.status === "PENDING" && ["RESTRICTED", "SUSPENDED", "DEACTIVATED"].includes(row.provider.user.providerModerationState) &&
        { availability: "UNAVAILABLE" }),
      note: row.note, createdAt: row.createdAt,
      provider: {
        id: row.provider.userId,
        fullName: row.provider.user.fullName,
        profilePhotoUrl: row.provider.user.profilePhotoUrl,
        isVerified: row.provider.isVerified,
        completedJobsCount: scores.get(row.provider.userId).completedJobCount,
        rating: scores.get(row.provider.userId).rating,
        performance: customerScoreView(scores.get(row.provider.userId)),
        verifiedSkills: row.provider.skills.map(skill => skill.category.name),
      },
    }));
    return { request: context, offers, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }, asOf };
  }, { isolationLevel: "RepeatableRead" });
}
