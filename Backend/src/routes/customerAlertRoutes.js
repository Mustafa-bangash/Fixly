import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listLifecycle, readAlerts } from '../services/customerAlertService.js';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(requireAuth, requireRole('CUSTOMER'));
const actor = req => ({ userId: req.user.id, role: req.user.role, session: req.authSession });
router.get('/', async (req, res, next) => {
  try { res.json(await listLifecycle(actor(req), req.query)); } catch (error) { next(error); }
});
router.post(['/read-all', '/:id/read'], rateLimit({ windowMs: 60000, limit: 120, keyGenerator: req => req.user.id }), async (req, res, next) => {
  if (Object.keys(req.query).length || Object.keys(req.body ?? {}).length) return res.status(400).json({ message: 'Read action takes no fields.' });
  try { res.json(await readAlerts(actor(req), req.params.id)); } catch (error) { next(error); }
});
router.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  res.status(error.status ?? 500).json({
    message: error.status && error.status < 500 ? error.message : 'Unable to load notifications.',
  });
});
export default router;
