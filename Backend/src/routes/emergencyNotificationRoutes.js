import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listEmergencyNotifications, getEmergencyNotification, readEmergencyNotification } from '../services/emergencyNotificationService.js';
const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(requireAuth, requireRole('CUSTOMER','PROVIDER'));
const actor = req => ({ userId: req.user.id, role: req.user.role, session: req.authSession });
const emptyQuery = (req, res, next) => Object.keys(req.query).length ? res.status(400).json({ message: 'Invalid notification query.' }) : next();
router.get('/', async (req,res,next) => { try { res.json(await listEmergencyNotifications(actor(req),req.query)); } catch(error) { next(error); } });
router.get('/:id', emptyQuery, async (req,res,next) => { try { res.json(await getEmergencyNotification(actor(req),req.params.id)); } catch(error) { next(error); } });
router.post('/:id/read', rateLimit({ windowMs:60000, limit:120, keyGenerator:req=>req.user.id, standardHeaders:'draft-8', legacyHeaders:false }), emptyQuery,
  async (req,res,next) => { try { res.json(await readEmergencyNotification(actor(req),req.params.id,req.body ?? {})); } catch(error) { next(error); } });
router.use((error,_req,res,_next) => res.status(error.status ?? 500).json({
  message: error.status && error.status < 500 ? error.message : 'Unable to load emergency notifications. Please retry.',
}));
export default router;
