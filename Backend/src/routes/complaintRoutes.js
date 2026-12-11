import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { categories, uuid } from '../services/complaintPolicy.js';
import { listComplaintInteractions, submitComplaint, listComplaints, readComplaint, withdrawComplaint } from '../services/complaintService.js';
const upload = multer({ storage: multer.memoryStorage(), limits: { files: 5, fileSize: 5 * 1024 * 1024, fields: 4, fieldSize: 8192, parts: 9 }, fileFilter(_req, file, cb) { cb(['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype) ? null : Object.assign(new Error('Only JPEG, PNG or WebP photos are allowed.'), { status: 400 }), true); } }).array('photos', 5);
const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(requireAuth, requireRole('CUSTOMER', 'PROVIDER'));
const writes = rateLimit({ windowMs: 60000, limit: 10, keyGenerator: req => req.user.id, standardHeaders: 'draft-8', legacyHeaders: false, message: { message: 'Too many complaint actions. Try again shortly.' } });
const keyed = (req, res, next) => uuid(req.get('Idempotency-Key')) ? next() : res.status(400).json({ message: 'A UUID Idempotency-Key is required.' });
const actor = req => ({ userId: req.user.id, role: req.user.role, session: req.authSession, submissionKey: req.get('Idempotency-Key')?.toLowerCase() });
const handle = fn => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };
router.get('/categories', (req, res) => res.json({ categories: categories.filter(c => c !== 'ADDITIONAL_CHARGES' || req.user.role === 'CUSTOMER').map(code => ({ code, contexts: code.startsWith('PLATFORM_') ? ['PLATFORM'] : code === 'OTHER' ? ['BOOKING', 'BID', 'CONVERSATION', 'PLATFORM'] : ['BOOKING', 'BID', 'CONVERSATION'] })) }));
router.post('/', writes, keyed, (req, res, next) => req.is('multipart/form-data') ? upload(req, res, next) : next(), handle(async (req, res) => {
  const result = await submitComplaint(actor(req), req.body, req.files ?? []);
  res.status(result.replayed ? 200 : 201).json(result);
}));
router.get('/', handle(async (req, res) => res.json(await listComplaints(actor(req), req.query))));
router.get('/interactions', handle(async (req, res) => res.json(await listComplaintInteractions(actor(req), req.query))));
router.get('/:id', handle(async (req, res) => res.json({ complaint: await readComplaint(actor(req), req.params.id) })));
router.post('/:id/withdraw', writes, keyed, handle(async (req, res) => res.json(await withdrawComplaint(actor(req), req.params.id, req.body ?? {}))));
router.use((error, _req, res, _next) => {
  const status = error instanceof multer.MulterError ? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400) : error.code === 'P2002' || error.code === 'P2034' ? 409 : error.status ?? 500;
  res.status(status).json({ message: status >= 500 ? 'Complaint service is temporarily unavailable.' : error.code?.startsWith('P') ? 'Complaint submission conflicts with another action.' : error.message });
});
export default router;
