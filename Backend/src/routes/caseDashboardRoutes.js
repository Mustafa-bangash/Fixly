import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listCases, readCase } from '../services/caseDashboardService.js';
const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(requireAuth, requireRole('CUSTOMER', 'PROVIDER'));
const actor = req => ({ userId: req.user.id, role: req.user.role, session: req.authSession });
router.get('/', async (req, res, next) => { try { res.json(await listCases(actor(req), req.query)); } catch (error) { next(error); } });
router.get('/:source/:id', async (req, res, next) => {
  try {
    if (Object.keys(req.query).length) return res.status(400).json({ message: 'Invalid case query.' });
    res.json({ case: await readCase(actor(req), req.params.source, req.params.id) });
  } catch (error) { next(error); }
});
router.use((error, _req, res, _next) => res.status(error.status ?? 500).json({ message: error.status && error.status < 500 ? error.message : 'Unable to load cases. Please try again.' }));
export default router;
