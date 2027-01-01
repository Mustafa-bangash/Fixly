import { pipeline } from 'node:stream/promises';
import { prisma } from '../config/prisma.js';
import { hasAlignedRelations } from '../services/bookingService.js';
import { isRepairRequestId } from '../services/providerRequestEligibility.js';

// Serve only original, finalized request uploads through the authenticated booking route.
// Never redirect a browser to the stored URL or expose the Cloudinary public ID.
function uploadUrl(media) {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  const type = media.mediaType === 'PHOTO' ? 'image' : 'video';
  if (!cloud || !media.publicId?.startsWith('fixly/uploads/' + type + 's/')) return;
  const url = new URL(media.fileUrl);
  const prefix = '/' + cloud + '/' + type + '/upload/';
  if (url.origin !== 'https://res.cloudinary.com' || url.username || url.password ||
      url.search || url.hash || !url.pathname.startsWith(prefix)) return;
  const path = url.pathname.slice(prefix.length).replace(/^v\d+\//, '');
  if (path.replace(/\.[a-z\d]+$/i, '') === media.publicId) return url;
}

export async function readBookingAttachment(req, res) {
  const { bookingId, mediaId } = req.params;
  const missing = () => res.status(404).json({ message: 'Attachment unavailable.' });
  if (!isRepairRequestId(bookingId) || !isRepairRequestId(mediaId)) return missing();
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const job = await prisma.job.findFirst({
      where: { id: bookingId, providerId: req.user.id },
      select: {
        customerId: true, requestId: true, providerId: true,
        acceptedBid: { select: { providerId: true, requestId: true, status: true } },
        request: { select: { customerId: true, media: {
          where: { id: mediaId, stage: 'BEFORE', cleanupStatus: 'NOT_REQUIRED', mediaType: { in: ['PHOTO', 'VIDEO'] } },
          select: { mediaType: true, publicId: true, fileUrl: true },
        } } },
      },
    });
    if (!job || !hasAlignedRelations(job) || !job.request.media.length) return missing();
    const [media] = job.request.media;
    const url = uploadUrl(media);
    if (!url) return missing();
    const upstream = await fetch(url, {
      redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
    });
    const mime = upstream.headers.get('content-type')?.split(';')[0];
    if (!upstream.ok || !['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'].includes(mime)) {
      controller.abort();
      return missing();
    }
    res.set({ 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
    await pipeline(upstream.body, res);
  } catch {
    if (!res.headersSent && !res.destroyed) res.status(502).json({ message: 'Unable to load attachment.' });
    else res.destroy();
  }
}
