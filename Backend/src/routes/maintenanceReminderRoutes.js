import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { readMaintenanceNotification, dismissMaintenanceNotification, getMaintenancePreferences, listMaintenanceNotifications, updateMaintenancePreferences } from '../services/maintenanceReminderService.js';
import { AppError } from '../utils/apperror.js';

const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(requireAuth, requireRole('CUSTOMER'));
const actor = req => ({ userId: req.user.id, role: req.user.role, session: req.authSession });
const writeLimit = rateLimit({ windowMs: 60000, limit: 60, keyGenerator: req => req.user.id, standardHeaders: 'draft-8', legacyHeaders: false });
const emptyQuery = req => { if (Object.keys(req.query).length) throw new AppError('Unsupported reminder query.'); };
const handle = operation => async (req, res, next) => { try { res.json(await operation(req)); } catch (error) { next(error); } };
router.get('/preferences', handle(req => { emptyQuery(req); return getMaintenancePreferences(actor(req)); }));
router.patch('/preferences', writeLimit, handle(req => { emptyQuery(req); return updateMaintenancePreferences(actor(req), req.body); }));
router.get('/notifications', handle(req => listMaintenanceNotifications(actor(req), req.query)));
router.post('/notifications/:id/read', writeLimit, handle(req => {
  emptyQuery(req);
  if (req.body !== undefined && (!req.body || Array.isArray(req.body) || typeof req.body !== 'object' || Object.keys(req.body).length)) throw new AppError('Read action takes no fields.');
  return readMaintenanceNotification(actor(req), req.params.id);
}));
router.post('/notifications/:id/dismiss', writeLimit, handle(req => {
  emptyQuery(req);
  if (req.body !== undefined && (!req.body || Array.isArray(req.body) || typeof req.body !== 'object' || Object.keys(req.body).length)) {
    throw new AppError('Dismissal takes no request fields.');
  }
  return dismissMaintenanceNotification(actor(req), req.params.id);
}));
router.use((error, _req, res, _next) => res.status(error instanceof AppError ? error.status : 500)
  .json({ message: error instanceof AppError ? error.message : 'Unable to process maintenance reminders. Please try again.' }));
export default router;
