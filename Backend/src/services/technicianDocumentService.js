
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";

import cloudinary from "../config/cloudinary.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";

const DOCUMENT_TYPES = [
  "CNIC_FRONT",
  "CNIC_BACK",
  "POLICE_VERIFICATION_CERTIFICATE",
];

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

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
  if (!publicId || !resourceType) return;

  await cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    type: "authenticated",
    invalidate: true,
  });
}

/**
 * Upload or replace a technician verification document.
 */
export async function uploadProviderDocument({
  providerId,
  documentType,
  file,
}) {
  if (!DOCUMENT_TYPES.includes(documentType)) {
    throw new AppError("Invalid verification document type", 400);
  }

  validateDocument(file);

  const provider = await prisma.providerProfile.findUnique({
    where: { userId: providerId },
    select: { userId: true },
  });

  if (!provider) {
    throw new AppError("Technician profile not found", 404);
  }

  const existingDocument = await prisma.providerDocument.findUnique({
    where: {
      providerId_documentType: {
        providerId,
        documentType,
      },
    },
  });

  const publicId =
    `fixly/technician-documents/${providerId}/${documentType}/${randomUUID()}`;

  // Upload the new document before changing the database record.
  const uploaded = await uploadToCloudinary(file.buffer, publicId);

  let savedDocument;

  try {
    savedDocument = await prisma.providerDocument.upsert({
      where: {
        providerId_documentType: {
          providerId,
          documentType,
        },
      },
      create: {
        providerId,
        documentType,
        publicId: uploaded.public_id,
        resourceType: uploaded.resource_type,
        format: uploaded.format,
        status: "PENDING",
      },
      update: {
        publicId: uploaded.public_id,
        resourceType: uploaded.resource_type,
        format: uploaded.format,
        status: "PENDING",
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: null,
      },
      select: {
        id: true,
        documentType: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  } catch (error) {
    // The database update failed, so clean up the newly uploaded asset.
    try {
      await deleteCloudinaryDocument(
        uploaded.public_id,
        uploaded.resource_type
      );
    } catch (cleanupError) {
      console.error("New document cleanup failed", cleanupError);
    }

    throw error;
  }

  // Delete the previous asset only after the database update succeeds.
  if (existingDocument?.publicId) {
    try {
      await deleteCloudinaryDocument(
        existingDocument.publicId,
        existingDocument.resourceType
      );
    } catch (error) {
      console.error("Previous document cleanup failed", error);
    }
  }

  // Never return Cloudinary IDs or document URLs to the technician.
  return savedDocument;
}


/**
 * Get the technician's document and interview verification status.
 */

/**
 * Get the technician's document and interview verification status.
 * Generate short-lived signed URLs for the technician's own documents.
 */
export async function getProviderVerificationStatus(providerId) {
  const provider = await prisma.providerProfile.findUnique({
    where: {
      userId: providerId,
    },
    select: {
      documents: {
        select: {
          documentType: true,
          status: true,
          reviewedAt: true,
          rejectionReason: true,
          publicId: true,
          resourceType: true,
          format: true,
        },
      },
      interview: {
        select: {
          status: true,
          scheduledAt: true,
          meetingUrl: true,
        },
      },
    },
  });

  if (!provider) {
    throw new AppError("Technician profile not found", 404);
  }

  const documents = provider.documents.map((document) => {
    let previewUrl = null;

    if (
      document.publicId &&
      document.resourceType &&
      document.format
    ) {
      previewUrl = cloudinary.utils.private_download_url(
        document.publicId,
        document.format,
        {
          resource_type: document.resourceType,
          type: "authenticated",
          expires_at: Math.floor(Date.now() / 1000) + 300,
          attachment: false,
        }
      );
    }

    return {
      documentType: document.documentType,
      status: document.status,
      reviewedAt: document.reviewedAt,
      format: document.format,
      rejectionReason: document.rejectionReason,
      previewUrl,
    };
  });

  return {
    documents,
    interview: provider.interview,
  };
}

