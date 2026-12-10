import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createLocationEndpoint, locationRateLimit } from '../controllers/liveLocationController.js';
import { getWarrantyLocation, setWarrantySharing, recordWarrantyLocation, getWarrantyRoadRoute } from '../services/warrantyRepairLocationService.js';
export function createWarrantyLocationRouter(role) {
  const router = Router();
  const options = { parameter: 'journeyId', publisher: 'publishWarrantyLocation' };
  router.use(requireAuth, requireRole(role), (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); }, locationRateLimit);
  router.get('/:journeyId/location', createLocationEndpoint(getWarrantyLocation, false, options));
  router.put('/:journeyId/location/sharing', createLocationEndpoint(setWarrantySharing, true, options));
  router.post('/:journeyId/location', createLocationEndpoint(recordWarrantyLocation, true, options));
  router.get('/:journeyId/location/route', createLocationEndpoint(getWarrantyRoadRoute, false, options));
  return router;
}
