import { lockProviderAccess } from "../services/providerModerationPolicy.js";
import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";

const blockedMessage = "Document uploads are temporarily blocked after three correction requests. Please contact Fixly Support through WhatsApp or email.";
const approvedMessage = "This document has already been approved and cannot be replaced without Admin authorization.";

function lockProvider(tx, providerId) {
  // Matches the lock acquired by Admin review and unblock functions.
  return tx.$queryRaw`SELECT "userId" FROM public."ProviderProfile"
                      WHERE "userId" = ${providerId} FOR NO KEY UPDATE`;
}

async function eligibleDocument(client, providerId, documentType) {
  const provider = await client.providerProfile.findUnique({
    where: { userId: providerId },
    select: {
      verificationState: { select: { documentUploadsBlocked: true } },
      documents: {
        where: { documentType },
        select: { status: true, publicId: true, resourceType: true },
      },
    },
  });
  if (!provider) throw new AppError("Technician profile not found", 404);
  if (provider.verificationState?.documentUploadsBlocked) throw new AppError(blockedMessage, 409);
  const [document] = provider.documents;
  if (document?.status === "APPROVED") throw new AppError(approvedMessage, 409);
  return document;
}

export const technicianDocumentRepository = {
  async checkUploadEligibility(providerId, documentType) {
    await eligibleDocument(prisma, providerId, documentType);
  },

  async saveUpload(providerId, documentType, asset, tokenVersion, expiresAt) {
    return prisma.$transaction(async (tx) => {
      await lockProviderAccess(tx, providerId, tokenVersion, { expiresAt });
      await lockProvider(tx, providerId);
      const previousAsset = await eligibleDocument(tx, providerId, documentType);
      const document = await tx.providerDocument.upsert({
        where: { providerId_documentType: { providerId, documentType } },
        create: { providerId, documentType, ...asset, status: "PENDING" },
        update: {
          ...asset,
          status: "PENDING",
          reviewedBy: null,
          reviewedAt: null,
          correctionReason: null,
        },
        select: { id: true, documentType: true, status: true, createdAt: true, updatedAt: true },
      });
      return { document, previousAsset };
    }, { isolationLevel: "ReadCommitted" });
  },

  async referencesAsset(providerId, { publicId, resourceType }) {
    return prisma.$transaction(async (tx) => {
      // Wait for an earlier persistence attempt on this provider to finish
      // before checking whether an uncertain commit saved the asset.
      await lockProvider(tx, providerId);
      return Boolean(await tx.providerDocument.findFirst({
        where: { publicId, resourceType },
        select: { id: true },
      }));
    }, { isolationLevel: "ReadCommitted" });
  },

  async verificationSnapshot(providerId) {
    const [provider] = await prisma.$transaction([prisma.providerProfile.findUnique({
      where: { userId: providerId },
      select: {
        isVerified: true,
        professionallyApprovedAt: true,
        skills: {
          where: { removedAt: null },
          orderBy: { id: "asc" },
          select: {
            id: true,
            categoryId: true,
            category: { select: { name: true } },
            verificationStatus: true,
            reviewedAt: true,
            rejectionReason: true,
            assessmentRequired: true,
            assessment: {
              select: { status: true, scheduledAt: true, meetingUrl: true, attempt: true, reviewedAt: true },
            },
          },
        },
        verificationState: {
          select: { activeCorrectionCount: true, documentUploadsBlocked: true },
        },
        documents: {
          select: {
            documentType: true,
            status: true,
            reviewedAt: true,
            correctionReason: true,
            publicId: true,
            resourceType: true,
            format: true,
          },
        },
        interview: { select: { status: true, scheduledAt: true, meetingUrl: true } },
      },
    })], { isolationLevel: "RepeatableRead" });
    return provider;
  },
};
