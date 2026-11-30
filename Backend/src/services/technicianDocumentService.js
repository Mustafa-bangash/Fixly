
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";

import cloudinary from "../config/cloudinary.js";
import { technicianDocumentRepository as repository } from "../repositories/technicianDocumentRepository.js";
import { signProviderDocumentPreview } from "../utils/providerDocumentPreview.js";
import { AppError } from "../utils/apperror.js";

const DOCUMENT_TYPES = [
  "CNIC_FRONT",
  "CNIC_BACK",
  "POLICE_VERIFICATION_CERTIFICATE",
];

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const DOCUMENT_CORRECTION_LIMIT = 3;

/**
 * Validate the uploaded document's actual content.
 * Accepted formats: JPEG, PNG and PDF.
 */
function validateDocument(file) {
  if (!file?.buffer?.length) {
    throw new AppError("Please select a document to upload", 400);
  }

  if (file.buffer.length > MAX_DOCUMENT_BYTES) {
    throw new AppError("Document must not exceed 10 MiB", 413);
  }

  const isPdf =
    file.mimetype === "application/pdf" &&
    file.buffer.subarray(0, 5).toString() === "%PDF-";

  const isJpeg =
    file.mimetype === "image/jpeg" &&
    file.buffer[0] === 0xff &&
    file.buffer[1] === 0xd8;

  const isPng =
    file.mimetype === "image/png" &&
    file.buffer.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    );

  if (!isPdf && !isJpeg && !isPng) {
    throw new AppError("Only valid JPEG, PNG or PDF documents are allowed", 400);
  }
}

/**
 * Upload a document to Cloudinary as an authenticated asset.
 */
function uploadToCloudinary(buffer, publicId) {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: "image",
        type: "authenticated",
        overwrite: false,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );
    Readable.from([buffer]).pipe(uploadStream);
  });
}

/**
 * Remove an authenticated document from Cloudinary.
 */
async function deleteCloudinaryDocument(publicId, resourceType) {
  await cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    invalidate: true,
  });
}

async function cleanupAsset(providerId, asset) {
  if (!asset?.publicId || !asset.resourceType) return;
  try {
    // A connection can fail after COMMIT. Keep the asset if its reference
    // still exists or the database is unavailable to check it.
    if (!(await repository.referencesAsset(providerId, asset))) {
      await deleteCloudinaryDocument(asset.publicId, asset.resourceType);
    }
  } catch {
    console.error("Verification document asset cleanup failed");
  }
}

export async function uploadProviderDocument({ providerId, documentType, file, tokenVersion, expiresAt }) {
  if (!DOCUMENT_TYPES.includes(documentType)) {
    throw new AppError("Invalid verification document type", 400);
  }
  validateDocument(file);
  await repository.checkUploadEligibility(providerId, documentType);

  // Each upload uses a new ID. No later upload can restore a superseded ID.
  const publicId = `fixly/technician-documents/${providerId}/${documentType}/${randomUUID()}`;
  const uploaded = await uploadToCloudinary(file.buffer, publicId);
  const asset = { publicId: uploaded.public_id, resourceType: uploaded.resource_type, format: uploaded.format };
  let saved;
  try {
    saved = await repository.saveUpload(providerId, documentType, asset, tokenVersion, expiresAt);
  } catch (error) {
    await cleanupAsset(providerId, asset);
    throw error;
  }

  await cleanupAsset(providerId, saved.previousAsset);
  return saved.document;
}

export async function getProviderVerificationStatus(providerId) {
  const provider = await repository.verificationSnapshot(providerId);
  if (!provider) throw new AppError("Technician profile not found", 404);

  const documents = provider.documents.map((document) => ({
    documentType: document.documentType,
    status: document.status,
    reviewedAt: document.reviewedAt,
    format: document.format,
    correctionReason: document.status === "CORRECTION_REQUIRED" ? document.correctionReason : null,
    previewUrl: signProviderDocumentPreview(document),
  }));

  return {
    documents,
    verificationState: {
      activeCorrectionCount: provider.verificationState?.activeCorrectionCount ?? 0,
      correctionLimit: DOCUMENT_CORRECTION_LIMIT,
      documentUploadsBlocked: provider.verificationState?.documentUploadsBlocked ?? false,
    },
    interview: provider.interview,
    professionalVerification: {
      isVerified: provider.isVerified,
      approvedAt: provider.professionallyApprovedAt,
    },
    skills: provider.skills.map(({ category, assessment, ...skill }) => ({
      ...skill,
      categoryName: category.name,
      assessment: assessment && {
        ...assessment,
        meetingUrl: assessment.status === "SCHEDULED" ? assessment.meetingUrl : null,
      },
    })),
  };
}
