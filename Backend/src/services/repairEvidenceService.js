import { createHash } from "node:crypto";
import sharp from "sharp";
import cloudinary from "../config/cloudinary.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { signAuthenticatedAsset } from "../utils/providerDocumentPreview.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";
import { startLockedBooking, transitionTime, withLockedBooking } from "./bookingService.js";
import { serviceOutcomeResult } from "./serviceCompletionService.js";
import { deleteAuthenticatedImage, uploadAuthenticatedImage } from "./uploadService.js";

export const evidencePhotoLimit = 5;
export const evidenceByteLimit = 5 * 1024 * 1024;
const supportedFormats = { jpeg: "jpg", png: "png", webp: "webp" };
const uploadLease = 15 * 60_000;
const cleanupDelay = 5 * 60_000;
const serviceOutcomes = new Set(["RESOLVED", "PARTIALLY_RESOLVED", "UNRESOLVED"]);

function requirePrivateStorage() {
  const config = cloudinary.config();
  if (!config.cloud_name || !config.api_key || !config.api_secret) {
    throw new AppError("Private photo storage is temporarily unavailable. Please try again later.", 503);
  }
}

function assetId(batchId, index) {
  return `fixly/repair-evidence/${batchId}/${index + 1}`;
}

async function ownedBooking({ userId, bookingId, query = {} }) {
  if (!isRepairRequestId(bookingId) || Object.keys(query).length) throw new AppError("Invalid booking request.", 400);
  const job = await prisma.job.findFirst({
    where: { id: bookingId, providerId: userId },
    select: {
      id: true, status: true, journeyStage: true, startedAt: true, completedAt: true, serviceOutcome: true,
      requestId: true, providerId: true, customerId: true,
      request: { select: { customerId: true, status: true } },
      acceptedBid: { select: { requestId: true, providerId: true, status: true } },
    },
  });
  if (!job || job.customerId !== job.request.customerId || job.acceptedBid.status !== "ACCEPTED" ||
      job.providerId !== job.acceptedBid.providerId || job.requestId !== job.acceptedBid.requestId) {
    throw new AppError("Booking not found", 404);
  }
  return job;
}

function requireUploadState(job, request, after) {
  if (after) {
    if (job.status === request.status && job.startedAt &&
        ((job.status === "IN_PROGRESS" && !job.completedAt &&
          [null, "IDENTITY_CONFIRMED", "SERVICE_OUTCOME"].includes(job.journeyStage)) ||
          (job.status === "COMPLETED" && job.serviceOutcome && job.completedAt))) return;
    throw new AppError("The service outcome can only be recorded after repair starts.", 409);
  }
  if (!["IDENTITY_CONFIRMED", "SERVICE_OUTCOME"].includes(job.journeyStage) || !["CONFIRMED", "IN_PROGRESS"].includes(job.status) ||
      job.status !== request.status || job.completedAt ||
      (job.status === "CONFIRMED" ? job.startedAt : !job.startedAt)) {
    throw new AppError("Before-repair evidence requires a journey with confirmed provider identity.", 409);
  }
}

export async function authorizeEvidenceSubmission(args, after) {
  const job = await ownedBooking(args);
  requireUploadState(job, job.request, after);
}

async function requireProviderSession(tx, { userId, session }) {
  const [provider] = await tx.$queryRaw`
    SELECT "tokenVersion" FROM "User" WHERE id = ${userId}
      AND role = 'PROVIDER' AND "isVerified" FOR SHARE`;
  if (!provider || provider.tokenVersion !== session.tokenVersion ||
      (session.expiresAt != null && session.expiresAt <= Date.now())) {
    throw new AppError("Authentication required", 401);
  }
}

async function validateEvidence(input, files, after) {
  const description = typeof input?.description === "string" ? input.description.trim() : "";
  if (Object.keys(input ?? {}).length !== (after ? 2 : 1) || !description || description.length > 1000 || description.includes("\0")) {
    throw new AppError(after ? "Enter a final repair description of 1–1,000 characters." :
      "Enter an initial problem description of 1–1,000 characters.", 400);
  }
  if (after && !serviceOutcomes.has(input.outcome)) throw new AppError("Select a service outcome.", 400);
  if (!files?.length || files.length > evidencePhotoLimit) {
    throw new AppError(`Select 1–5 ${after ? "after" : "before"}-repair photos.`, 400);
  }
  const formats = [];
  const hash = createHash("sha256").update(JSON.stringify([description, files.length, ...(after ? [input.outcome] : [])]));
  for (const { buffer } of files) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new AppError("Each photo must be a valid JPEG, PNG or WebP image.", 400);
    if (buffer.length > evidenceByteLimit) throw new AppError("Each photo must be 5 MB or smaller.", 413);
    try {
      const image = sharp(buffer, { failOn: "warning", limitInputPixels: 24_000_000 });
      const metadata = await image.metadata();
      const format = supportedFormats[metadata.format];
      if (!format || (metadata.pages ?? 1) !== 1) throw new Error();
      // Decode the image to reject damaged files that have a valid header.
      await image.stats();
      formats.push(format);
    } catch {
      throw new AppError("Each photo must be a valid JPEG, PNG or WebP image of up to 24 megapixels.", 400);
    }
    hash.update(createHash("sha256").update(buffer).digest());
  }
  return { description, formats, payloadHash: hash.digest("hex") };
}

export const submitBeforeRepairEvidence = (args, input, files) => submitEvidence(args, input, files, "BEFORE");
export const submitAfterRepairEvidence = (args, input, files) => submitEvidence(args, input, files, "AFTER");

async function submitEvidence(args, input, files, stage) {
  const after = stage === "AFTER";
  const { bookingId, submissionKey } = args;
  if (!isRepairRequestId(submissionKey)) throw new AppError("A valid Idempotency-Key is required.", 400);
  const payload = await validateEvidence(input, files, after);
  const lock = operation => withLockedBooking({
    ...args, action: after ? "Service Outcome" : "Start Job", allowCompleted: after,
  }, operation);

  const reserved = await lock(async (tx, job, request) => {
    await requireProviderSession(tx, args);
    requireUploadState(job, request, after);
    const active = await tx.repairEvidence.findFirst({
      where: { jobId: bookingId, stage, state: { in: ["UPLOADING", "FINALIZED"] } },
    });
    if (after ? job.serviceOutcome : job.status === "IN_PROGRESS") {
      if (active?.state !== "FINALIZED" || active.submissionKey !== submissionKey || active.payloadHash !== payload.payloadHash) {
        throw new AppError(after ? "A service outcome has already been recorded." : "This repair has already started.", 409);
      }
      if (after) {
        const concern = await tx.dispute.findUnique({
          where: { jobId_kind: { jobId: job.id, kind: "SERVICE_COMPLETION_CONCERN" } },
          select: { status: true },
        });
        return { outcome: serviceOutcomeResult(job, request, true, Boolean(concern && concern.status !== "RESOLVED")) };
      }
      return { outcome: await startLockedBooking(tx, job, request) };
    }

    const createdAt = await transitionTime(tx, after ? job.startedAt : job.identityDecidedAt);
    if (active?.state === "FINALIZED" || (active && active.cleanupAt > createdAt)) {
      throw new AppError("An evidence submission is already being processed. Please check tracking and try again.", 409);
    }
    if (active) {
      await tx.repairEvidence.updateMany({
        where: { id: active.id, state: "UPLOADING" },
        data: { state: "CLEANUP", cleanupAt: new Date(+createdAt + cleanupDelay) },
      });
    }
    requirePrivateStorage();
    const batch = await tx.repairEvidence.create({
      data: { jobId: bookingId, stage, submissionKey, ...payload, createdAt, cleanupAt: new Date(+createdAt + uploadLease) },
      select: { id: true, cleanupAt: true },
    });
    return { batch };
  });
  if (reserved.outcome) return reserved.outcome;

  const { batch } = reserved;
  try {
    try {
      for (const [index, file] of files.entries()) {
        if (+batch.cleanupAt - Date.now() < 30_000) throw new Error("Upload lease ended");
        const asset = await uploadAuthenticatedImage(file.buffer, assetId(batch.id, index));
        if (asset.format !== payload.formats[index]) throw new Error("Unexpected image format");
      }
    } catch {
      throw new AppError("The photos could not be saved. Please retry with the same photos.", 503);
    }

    return await lock(async (tx, job, request) => {
      await requireProviderSession(tx, args);
      requireUploadState(job, request, after);
      if (after ? job.serviceOutcome : job.status !== "CONFIRMED") {
        throw new AppError("This evidence has already been finalized.", 409);
      }
      const finalizedAt = await transitionTime(tx, after ? job.startedAt : job.identityDecidedAt);
      const updated = await tx.repairEvidence.updateMany({
        where: { id: batch.id, state: "UPLOADING", cleanupAt: { gt: finalizedAt } },
        data: { state: "FINALIZED", cleanupAt: null, finalizedAt },
      });
      if (!updated.count) throw new AppError("The upload expired. Please try again.", 409);
      if (!after) return startLockedBooking(tx, job, request, finalizedAt);
      const updatedJob = await tx.job.update({
        where: { id: job.id },
        data: { serviceOutcome: input.outcome, outcomeReportedAt: finalizedAt,
          journeyStage: job.journeyStage === null ? null : "SERVICE_OUTCOME" },
      });
      return serviceOutcomeResult(updatedJob, request, false, false);
    });
  } catch (error) {
    // A failed response can follow a successful commit. Only mark an unfinalized batch.
    await prisma.repairEvidence.updateMany({
      where: { id: batch.id, state: "UPLOADING" },
      data: { state: "CLEANUP", cleanupAt: new Date(Date.now() + cleanupDelay) },
    }).catch(() => {/* The persisted upload lease expires if the database is unavailable. */});
    throw error;
  }
}

export const getBeforeRepairEvidence = args => getRepairEvidence(args, "BEFORE");
export const getAfterRepairEvidence = args => getRepairEvidence(args, "AFTER");

async function getRepairEvidence(args, stage) {
  const job = await ownedBooking(args);
  if (!job.startedAt) throw new AppError("Evidence is available after repair starts.", 409);
  const batch = await prisma.repairEvidence.findFirst({
    where: { jobId: job.id, stage, state: "FINALIZED" },
    select: { id: true, formats: true, description: true, finalizedAt: true },
  });
  if (!batch) return { evidence: null };
  requirePrivateStorage();
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  return { evidence: {
    description: batch.description,
    savedAt: batch.finalizedAt,
    expiresAt: new Date(expiresAt * 1000),
    photos: batch.formats.map((format, index) => ({
      position: index + 1,
      url: signAuthenticatedAsset({ publicId: assetId(batch.id, index), resourceType: "image", format }, expiresAt),
    })),
  } };
}

export async function cleanRepairEvidence() {
  // Allow a grace period for remote uploads with an uncertain result to settle.
  const now = new Date();
  await prisma.repairEvidence.updateMany({
    where: { state: "UPLOADING", cleanupAt: { lte: now } },
    data: { state: "CLEANUP", cleanupAt: new Date(+now + cleanupDelay) },
  });
  const batches = await prisma.$queryRaw`
    UPDATE "RepairEvidence" SET "cleanupAt" = ${new Date(+now + uploadLease)}
    WHERE id IN (
      SELECT id FROM "RepairEvidence" WHERE state = 'CLEANUP' AND "cleanupAt" <= ${now}
      ORDER BY "cleanupAt" LIMIT 8 FOR UPDATE SKIP LOCKED
    ) RETURNING id, formats`;
  for (const batch of batches) {
    const results = await Promise.allSettled(batch.formats.map((_, index) => deleteAuthenticatedImage(assetId(batch.id, index))));
    if (results.every(result => result.status === "fulfilled")) {
      await prisma.repairEvidence.deleteMany({ where: { id: batch.id, state: "CLEANUP" } });
    }
  }
}
