import { getWarrantyDisputes, escalateWarrantyClaim } from '../services/warrantyDisputeService.js';
import { getWarrantyRepair, changeWarrantyRepair, submitWarrantyRepairEvidence } from '../services/warrantyRepairService.js';
import { getRevisitSchedule, changeRevisitSchedule } from '../services/warrantyRevisitService.js';
import { Router } from 'express';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listWarranties, claimHistory, submitClaim, changeClaim } from '../services/warrantyClaimService.js';
import { photoByteLimit, photoLimit } from '../services/validatedPhoto.js';
import { AppError } from '../utils/apperror.js';
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: photoByteLimit, files: photoLimit, fields: 2, fieldSize: 4096 } }).array('photos', photoLimit);
export function createWarrantyRouter(role) {
  const router = Router();
  router.use(requireAuth, requireRole(role), (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  const writeRate = rateLimit({ windowMs: 60000, limit: 10, keyGenerator: req => req.user.id, standardHeaders: 'draft-8', legacyHeaders: false });
  const operation = (fn, parse = false) => async (req, res) => {
    try {
      const a = { userId: req.user.id, role, bookingId: req.params.bookingId, claimId: req.params.claimId, session: req.authSession, query: req.query, submissionKey: req.get('Idempotency-Key') };
      if (req.method === 'POST' && Object.keys(req.query).length) throw new AppError('Invalid query', 400);
      if (parse && req.is('multipart/form-data')) {
        // Participant authorization precedes buffering uploads.
        if (req.path.endsWith('/disputes')) await getWarrantyDisputes({ ...a, query: {} });
        else if (req.path.includes('/tracking/')) await getWarrantyRepair({ ...a, query: {} });
        else await claimHistory({ ...a, query: {} });
        await new Promise((resolve, reject) => upload(req, res, error => error ? reject(new AppError('Send up to 5 photos, each at most 5 MB.', 400)) : resolve()));
      } else if (req.method === 'POST' && !req.is('application/json')) throw new AppError('Expected JSON or multipart claim.', 400);
      const result = await fn(a, req.body, req.files);
      if (req.method === 'POST' && !result.replayed) {
        void req.app.locals.publishBookingJourney?.(a.bookingId)?.catch(() => {});
        void req.app.locals.publishWarrantyClaims?.(a.bookingId)?.catch(() => {});
        if (a.claimId) void req.app.locals.publishWarrantyClaimTracking?.(a.claimId)?.catch(() => {});
      }
      res.json(result);
    } catch (e) {
      if (e instanceof AppError) return res.status(e.status).json({ message: e.message });
      console.error('Warranty claim operation failed', { code: /^P[0-9]{4}$/.test(e?.code) ? e.code : undefined });
      res.status(500).json({ message: 'Unable to verify claim operation. Refresh before retrying.' });
    }
  };
  router.get('/', operation(listWarranties));
  router.get('/:bookingId/claims', operation(claimHistory));
  if (role === 'CUSTOMER') router.post('/:bookingId/claims', writeRate, operation(submitClaim, true));
  router.get('/:bookingId/claims/:claimId/disputes', operation(getWarrantyDisputes));
  router.post('/:bookingId/claims/:claimId/disputes', writeRate, requireRole('CUSTOMER'), operation(escalateWarrantyClaim, true));
  router.get('/:bookingId/claims/:claimId/tracking', operation(getWarrantyRepair));
  router.post('/:bookingId/claims/:claimId/tracking', writeRate, operation(changeWarrantyRepair));
  if (role === 'PROVIDER') {
    router.post('/:bookingId/claims/:claimId/tracking/before', writeRate, operation((a, input, files) => submitWarrantyRepairEvidence(a, input, files, 'BEFORE'), true));
    router.post('/:bookingId/claims/:claimId/tracking/after', writeRate, operation((a, input, files) => submitWarrantyRepairEvidence(a, input, files, 'AFTER'), true));
  }
  router.get('/:bookingId/claims/:claimId/revisit', operation(getRevisitSchedule));
  router.post('/:bookingId/claims/:claimId/revisit', writeRate, operation(changeRevisitSchedule));
  router.post('/:bookingId/claims/:claimId', writeRate, operation(changeClaim));
  return router;
}
