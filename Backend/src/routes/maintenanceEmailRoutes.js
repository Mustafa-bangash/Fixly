import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { unsubscribeMaintenanceEmail } from '../services/maintenanceUnsubscribeService.js';
import { verifyUnsubscribeToken } from '../services/maintenanceEmailPolicy.js';
import { AppError } from '../utils/apperror.js';
const router = Router();
router.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff' });
  next();
});
router.use(rateLimit({ windowMs: 60000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }));
router.get('/unsubscribe/:token', (req, res) => {
  if (Object.keys(req.query).length || !verifyUnsubscribeToken(req.params.token, process.env.MAINTENANCE_UNSUBSCRIBE_SECRET))
    return res.status(404).send('Unsubscribe link unavailable.');
  // GET is deliberately read-only: email link scanners must not change consent.
  res.type('html').send('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe from maintenance emails</title><body><h1>Unsubscribe from this type of maintenance email?</h1><p>In-app and essential account emails are unaffected.</p><form method="post"><button type="submit">Confirm unsubscribe</button></form></body></html>');
});
router.post('/unsubscribe/:token', async (req, res, next) => {
  try {
    if (Object.keys(req.query).length || (req.body && Object.keys(req.body).length)) throw new AppError('Unsubscribe takes no fields.');
    await unsubscribeMaintenanceEmail(req.params.token);
    res.type('html').send('<!doctype html><html lang="en"><title>Email preferences updated</title><body><h1>Email preferences updated</h1><p>This email preference is disabled, or the link belongs to an older consent choice. Your in-app and essential account emails are unaffected.</p></body></html>');
  } catch (error) { next(error); }
});
router.use((error, _req, res, _next) => res.status(error instanceof AppError ? error.status : 500)
  .send(error instanceof AppError ? error.message : 'Unable to update email preferences. Please retry.'));
export default router;
