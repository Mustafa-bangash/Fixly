import cloudinary from '../config/cloudinary.js';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { deleteAuthenticatedImage, uploadAuthenticatedImage } from './uploadService.js';
import { signAuthenticatedAsset } from '../utils/providerDocumentPreview.js';
export const evidenceLeaseMs = 15 * 60000;
export const evidenceCleanupMs = 5 * 60000;
export function requirePrivateEvidenceStorage() {
  const { cloud_name, api_key, api_secret } = cloudinary.config();
  if (!cloud_name || !api_key || !api_secret) throw new AppError('Private photo storage is temporarily unavailable. Please try again later.', 503);
}
export async function uploadPrivateEvidence(batch, files, formats, assetId) {
  try {
    for (const [index, file] of files.entries()) {
      if (+batch.cleanupAt - Date.now() < 30000) throw new Error('Upload lease ended');
      const asset = await uploadAuthenticatedImage(file.buffer, assetId(batch.id, index));
      if (asset.format !== formats[index]) throw new Error('Unexpected image format');
    }
  } catch {
    throw new AppError('The photos could not be saved. Please retry with the same photos.', 503);
  }
}
export function signedPrivateEvidence(batch, assetId, now = Date.now()) {
  if (!batch || batch.state !== 'FINALIZED') return null;
  const expiry = Math.floor(now / 1000) + 300;
  return { description: batch.description, savedAt: batch.finalizedAt, expiresAt: new Date(expiry * 1000),
    photos: batch.formats.map((format, index) => ({ position: index + 1,
      url: signAuthenticatedAsset({ publicId: assetId(batch.id, index), resourceType: 'image', format }, expiry) })) };
}
export async function cleanPrivateEvidence(kind) {
  // Fixed identifiers only: never interpolate request input into database identifiers.
  const config = {
    complaint: { table: 'ComplaintEvidence', model: 'complaintEvidence', prefix: 'fixly/complaint-evidence' },
    booking: { table: 'RepairEvidence', model: 'repairEvidence', prefix: 'fixly/repair-evidence' },
    dispute: { table: 'WarrantyDisputeEvidence', model: 'warrantyDisputeEvidence', prefix: 'fixly/warranty-dispute-evidence' },
    warranty: { table: 'WarrantyRepairEvidence', model: 'warrantyRepairEvidence', prefix: 'fixly/warranty-repair-evidence' },
  }[kind];
  if (!config) throw new Error('Invalid evidence cleanup kind');
  const now = new Date(), model = prisma[config.model];
  await model.updateMany({ where: { state: 'UPLOADING', cleanupAt: { lte: now } }, data: { state: 'CLEANUP', cleanupAt: new Date(+now + evidenceCleanupMs) } });
  const batches = await prisma.$queryRawUnsafe(`UPDATE "${config.table}" SET "cleanupAt" = $1
    WHERE id IN (SELECT id FROM "${config.table}" WHERE state = 'CLEANUP' AND "cleanupAt" <= $2
    ORDER BY "cleanupAt" LIMIT 8 FOR UPDATE SKIP LOCKED) RETURNING id, formats`, new Date(+now + evidenceLeaseMs), now);
  for (const batch of batches) {
    const results = await Promise.allSettled(batch.formats.map((_, index) => deleteAuthenticatedImage(`${config.prefix}/${batch.id}/${index + 1}`)));
    if (results.every(r => r.status === 'fulfilled')) await model.deleteMany({ where: { id: batch.id, state: 'CLEANUP' } });
  }
}
