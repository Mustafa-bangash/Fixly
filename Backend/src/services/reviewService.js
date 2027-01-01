import { createHash } from "node:crypto";
import cloudinary from "../config/cloudinary.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { positiveInteger } from "../utils/pagination.js";
import { signAuthenticatedAsset } from "../utils/providerDocumentPreview.js";
import { hasAlignedRelations, withLockedBooking } from "./bookingService.js";
import { noProviderRating, providerRatingAggregates, publishedReviewFilter } from "./providerRatings.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";
import { deleteAuthenticatedImage, uploadAuthenticatedImage } from "./uploadService.js";
import { photoLimit, validatePhoto } from "./validatedPhoto.js";

const allowedTags = new Set([
  "QUALITY_WORK", "ON_TIME", "CLEAR_COMMUNICATION", "PROFESSIONAL",
  "POOR_QUALITY", "LATE_ARRIVAL", "POOR_COMMUNICATION", "UNPROFESSIONAL",
]);
const reviewSelect = {
  id: true, stars: true, writtenReview: true, tags: true, photoFormats: true, createdAt: true,
};
const leaseMs = 15 * 60_000;
const cleanupGraceMs = 5 * 60_000;
const assetId = (id, index) => `fixly/provider-reviews/${id}/${index + 1}`;

function storageAvailable() {
  const { cloud_name, api_key, api_secret } = cloudinary.config();
  return Boolean(cloud_name && api_key && api_secret);
}

function serializeReview(row) {
  const { id, stars, writtenReview, tags, photoFormats, createdAt } = row;
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  return {
    id, stars, writtenReview, tags, createdAt, verifiedBooking: true,
    photos: storageAvailable() ? photoFormats.map((format, index) => ({
      url: signAuthenticatedAsset({ publicId: assetId(id, index), resourceType: "image", format }, expiresAt),
    })) : [],
  };
}

function eligible(job, request) {
  return job.status === "COMPLETED" && request.status === "COMPLETED" && job.completedAt !== null;
}

function validateBookingInput({ bookingId, query = {} }) {
  if (!isRepairRequestId(bookingId) || Object.keys(query).length) throw new AppError("Invalid review request.", 400);
}

async function ownedBooking(args) {
  validateBookingInput(args);
  const job = await prisma.job.findFirst({
    where: { id: args.bookingId, customerId: args.userId },
    select: {
      requestId: true, customerId: true, providerId: true, status: true, completedAt: true,
      request: { select: { customerId: true, status: true } },
      acceptedBid: { select: { requestId: true, providerId: true, status: true } },
      rating: { select: { ...reviewSelect, customerId: true, providerId: true } },
    },
  });
  if (!job || !hasAlignedRelations(job)) throw new AppError("Booking not found", 404);
  return job;
}

export async function getBookingReview(args) {
  const job = await ownedBooking(args);
  const completed = eligible(job, job.request);
  const rating = job.rating;
  const review = completed && rating && rating.customerId === job.customerId && rating.providerId === job.providerId &&
    rating.stars >= 1 && rating.stars <= 5 ? serializeReview(rating) : null;
  return { eligible: completed && !rating, review };
}

export async function authorizeReviewSubmission(args) {
  if (!isRepairRequestId(args.submissionKey)) throw new AppError("A valid Idempotency-Key is required.", 400);
  const job = await ownedBooking(args);
  if (!eligible(job, job.request)) throw new AppError("Reviews are available after booking completion.", 409);
}

async function validateReview(input, files, multipart) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["stars", "writtenReview", "tags"].includes(key))) {
    throw new AppError("Invalid review fields.", 400);
  }
  const stars = multipart && typeof input.stars === "string" && /^[1-5]$/.test(input.stars)
    ? Number(input.stars) : input.stars;
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw new AppError("Choose an integer rating from 1 to 5 stars.", 400);
  }
  const text = input.writtenReview;
  if (typeof text !== "string" || [...text.trim()].length < 10) {
    throw new AppError("Enter at least 10 characters of feedback, excluding surrounding spaces.", 400);
  }
  if ([...text].length > 1000 || text.includes("\0") || /[\uD800-\uDFFF]/u.test(text)) {
    throw new AppError("Written feedback can contain up to 1,000 characters.", 400);
  }
  const writtenReview = text.trim();
  let tags = input.tags === undefined ? [] : input.tags;
  if (multipart && typeof tags === "string") {
    try { tags = JSON.parse(tags); } catch { throw new AppError("Invalid feedback tags.", 400); }
  } else if (multipart && input.tags !== undefined) {
    throw new AppError("Invalid feedback tags.", 400);
  }
  if (!Array.isArray(tags) || !tags.length) {
    throw new AppError("Select at least one feedback tag.", 400);
  }
  if (tags.length > allowedTags.size ||
      tags.some(tag => !allowedTags.has(tag)) || new Set(tags).size !== tags.length) {
    throw new AppError("Choose feedback tags from the available options.", 400);
  }
  tags = [...tags].sort();
  if (files.length > photoLimit) throw new AppError("Select at most 5 photos.", 400);
  const hash = createHash("sha256").update(JSON.stringify([stars, writtenReview, tags, files.length]));
  const photos = [];
  for (const { buffer } of files) {
    photos.push(await validatePhoto(buffer, { stripMetadata: true }));
    hash.update(createHash("sha256").update(buffer).digest());
  }
  return { photos, data: { stars, writtenReview, tags, payloadHash: hash.digest("hex"),
    photoFormats: photos.map(photo => photo.format) } };
}

async function requireCustomerSession(tx, { userId, session }) {
  const [customer] = await tx.$queryRaw`
    SELECT "tokenVersion" FROM "User" WHERE id = ${userId}
      AND role = 'CUSTOMER' AND "isVerified" AND NOT "customerSuspended" FOR SHARE`;
  if (!customer || customer.tokenVersion !== session?.tokenVersion ||
      (session.expiresAt != null && session.expiresAt <= Date.now())) {
    throw new AppError("Authentication required", 401);
  }
}

export async function submitBookingReview(args, input, files, multipart) {
  const { bookingId, submissionKey } = args;
  const { photos, data } = await validateReview(input, files, multipart);
  const lock = operation => withLockedBooking({
    ...args, role: "CUSTOMER", action: "Review submission", allowHistoricalCompletion: true,
  }, async (tx, job, request) => {
    await requireCustomerSession(tx, args);
    if (!eligible(job, request)) throw new AppError("Reviews are available after booking completion.", 409);
    return operation(tx, job);
  });
  const publish = (tx, job, id) => tx.rating.create({
    data: { ...data, ...(id && { id }), jobId: bookingId, customerId: job.customerId, providerId: job.providerId,
      submissionKey, publishedAt: new Date() },
    select: reviewSelect,
  });

  const reserved = await lock(async (tx, job) => {
    const existing = await tx.rating.findUnique({ where: { jobId: bookingId },
      select: { ...reviewSelect, submissionKey: true, payloadHash: true, publishedAt: true,
        customerId: true, providerId: true } });
    if (existing) {
      if (existing.publishedAt && existing.customerId === job.customerId && existing.providerId === job.providerId &&
          existing.submissionKey === submissionKey && existing.payloadHash === data.payloadHash) {
        return { replayed: true, review: existing };
      }
      throw new AppError("A review has already been saved for this booking.", 409);
    }
    const now = Date.now();
    await tx.reviewUpload.updateMany({
      where: { jobId: bookingId, active: true, cleanupAt: { lte: new Date(now) } },
      data: { active: false, cleanupAt: new Date(now + cleanupGraceMs) },
    });
    if (await tx.reviewUpload.findFirst({ where: { jobId: bookingId, active: true }, select: { id: true } })) {
      throw new AppError("A review submission is already in progress. Please try again.", 409);
    }
    if (!photos.length) return { replayed: false, review: await publish(tx, job) };
    if (!storageAvailable()) throw new AppError("Photo storage is temporarily unavailable.", 503);
    return { batch: await tx.reviewUpload.create({
      data: { jobId: bookingId, photoCount: photos.length, cleanupAt: new Date(now + leaseMs) },
    }) };
  });
  if (reserved.review) return { replayed: reserved.replayed, review: serializeReview(reserved.review) };

  const { batch } = reserved;
  try {
    try {
      for (const [index, photo] of photos.entries()) {
        if (+batch.cleanupAt - Date.now() <= 30_000) throw new Error("Upload lease expired");
        const asset = await uploadAuthenticatedImage(photo.buffer, assetId(batch.id, index));
        if (asset.format !== photo.format) throw new Error("Unexpected image format");
      }
    } catch {
      throw new AppError("The photos could not be saved. Please try again.", 503);
    }
    const review = await lock(async (tx, job) => {
      const reservation = await tx.reviewUpload.deleteMany({
        where: { id: batch.id, active: true, cleanupAt: { gt: new Date() } },
      });
      if (!reservation.count) throw new AppError("The upload expired. Please try again.", 409);
      return publish(tx, job, batch.id);
    });
    return { replayed: false, review: serializeReview(review) };
  } catch (error) {
    // The reservation was deleted atomically if publication committed.
    await prisma.reviewUpload.updateMany({
      where: { id: batch.id, active: true },
      data: { active: false, cleanupAt: new Date(Date.now() + cleanupGraceMs) },
    }).catch(() => {/* The persisted lease still expires. */});
    throw error;
  }
}

export async function listProviderReviews({ userId, role, providerId, query }) {
  const ownReviews = role === "PROVIDER";
  if (ownReviews) providerId = userId;
  if (!isRepairRequestId(providerId) || Object.keys(query).some(key => !["page", "limit"].includes(key) && !(ownReviews && key === "stars"))) {
    throw new AppError("Invalid provider reviews request.", 400);
  }
  const stars = query.stars === undefined ? null : positiveInteger(query.stars, null, 5, "stars");
  const page = positiveInteger(query.page, 1, 1_000_000, "page");
  const limit = positiveInteger(query.limit, 10, 50, "limit");
  return prisma.$transaction(async tx => {
    if (!await tx.providerProfile.findUnique({ where: { userId: providerId }, select: { userId: true } })) {
      throw new AppError("Provider not found", 404);
    }
    const rating = (await providerRatingAggregates(tx, [providerId])).get(providerId) ?? noProviderRating;
    const where = { ...publishedReviewFilter, providerId };
    // Count all eligible reviews in this snapshot, before applying the provider's filter.
    let distribution;
    if (ownReviews) {
      distribution = [0, 0, 0, 0, 0];
      const groups = await tx.rating.groupBy({ by: ['stars'], where, _count: { _all: true } });
      for (const group of groups) distribution[group.stars - 1] = group._count._all;
    }
    const total = stars ? distribution[stars - 1] : rating.count;
    const rows = await tx.rating.findMany({
      where: stars ? { ...where, stars } : where,
      select: ownReviews ? {
        ...reviewSelect,
        job: { select: { request: { select: { categoryNameSnapshot: true, category: { select: { name: true } } } } } },
      } : reviewSelect,
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit, take: limit,
    });
    const reviews = rows.map(row => {
      const review = serializeReview(row);
      if (ownReviews) review.serviceName = row.job.request.categoryNameSnapshot ?? row.job.request.category?.name;
      return review;
    });
    return { rating, ...(ownReviews && { distribution }), reviews,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: "RepeatableRead" });
}

export async function cleanReviewUploads() {
  const now = new Date();
  await prisma.reviewUpload.updateMany({
    where: { active: true, cleanupAt: { lte: now } },
    data: { active: false, cleanupAt: new Date(+now + cleanupGraceMs) },
  });
  const batches = await prisma.$queryRaw`
    UPDATE "ReviewUpload" SET "cleanupAt" = ${new Date(+now + leaseMs)}
    WHERE id IN (
      SELECT id FROM "ReviewUpload" WHERE NOT active AND "cleanupAt" <= ${now}
      ORDER BY "cleanupAt" LIMIT 8 FOR UPDATE SKIP LOCKED
    ) RETURNING id, "photoCount"`;
  for (const batch of batches) {
    const results = await Promise.allSettled(Array.from({ length: batch.photoCount },
      (_, index) => deleteAuthenticatedImage(assetId(batch.id, index))));
    if (results.every(result => result.status === "fulfilled")) {
      await prisma.reviewUpload.deleteMany({ where: { id: batch.id, active: false } });
    }
  }
}
