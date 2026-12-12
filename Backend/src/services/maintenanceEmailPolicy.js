import { createHmac, timingSafeEqual } from 'node:crypto';
export const DAY = 86400000;
export function emailConfiguration(env = process.env) {
  const limit = Number(env.MAINTENANCE_EMAIL_DAILY_LIMIT ?? 50);
  const reserve = Number(env.MAINTENANCE_EMAIL_ESSENTIAL_RESERVE ?? 250);
  const folderId = Number(env.BREVO_MAINTENANCE_FOLDER_ID);
  const key = env.MAINTENANCE_UNSUBSCRIBE_SECRET;
  function origin(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid email origin');
    return url.origin;
  }
  if (!Number.isInteger(limit) || limit < 0 || limit > 50 || !Number.isInteger(reserve) || reserve < 250 || reserve > 300 ||
      !Number.isSafeInteger(folderId) || folderId < 1 || !key || key.length < 32 || !env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) throw new Error('Email configuration unavailable');
  return { enabled: env.MAINTENANCE_EMAIL_ENABLED === 'true', limit, reserve, folderId, key,
    clientOrigin: origin(env.CLIENT_URL), apiOrigin: origin(env.PUBLIC_API_ORIGIN) };
}
export function remainingProviderQuota(account) {
  const plans = account?.plan?.filter(p => p.type === 'free' && p.creditsType === 'sendLimit');
  if (plans?.length !== 1 || !Number.isInteger(plans[0].credits) || plans[0].credits < 0 || plans[0].credits > 300) throw new Error('Quota unavailable');
  return plans[0].credits;
}
export function quotaAllows({ total, reminders, remaining, pending, limit, reserve }) {
  return reminders < limit && total < 300 - reserve && remaining - pending > reserve;
}
export function unsubscribeToken(id, secret) {
  return id + '.' + createHmac('sha256', secret).update('maintenance-email:' + id).digest('base64url');
}
export function verifyUnsubscribeToken(token, secret) {
  if (!secret || secret.length < 32 || typeof token !== 'string' || !/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const id = token.split('.')[0], expected = unsubscribeToken(id, secret);
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected)) ? id : null;
}
export const escapeEmailHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
export function maintenanceEmailContent(dispatch, config) {
  const { cycle } = dispatch.delivery, rule = cycle.rule;
  const title = cycle.kind === 'DIRECT' ? 'Your maintenance reminder' : cycle.kind === 'RELATED'
    ? 'Optional promotion: related service recommendation' : 'Optional promotion: seasonal service recommendation';
  const params = new URLSearchParams({ categoryId: rule.targetCategoryId });
  if (rule.targetSubcategoryId) params.set('subcategoryId', rule.targetSubcategoryId);
  const request = config.clientOrigin + '/repair-requests/new?' + params;
  const unsubscribe = config.apiOrigin + '/api/maintenance-email/unsubscribe/' + unsubscribeToken(dispatch.id, config.key);
  const service = rule.targetSubcategory?.name ?? rule.targetCategory.name;
  const htmlContent = '<html><body><h1>' + title + '</h1><p>' + escapeEmailHtml(service) +
    '</p><p>' + (cycle.kind === 'DIRECT' ? 'This is a reminder about maintenance following your previous service.' : 'This optional recommendation is promotional. Booking is your choice.') +
    '</p><p><a href="' + escapeEmailHtml(request) + '">Review the service request form</a>. No request is submitted by opening this link.</p>' +
    '<p><a href="' + escapeEmailHtml(unsubscribe) + '">Unsubscribe from this type of maintenance email</a></p>' +
    '<p><a href="{{ unsubscribe }}">Unsubscribe from Brevo marketing emails</a></p></body></html>';
  return { subject: title, htmlContent };
}
// Only explicit rate-limit rejection is automatically retryable. Network errors and 5xx are ambiguous.
export const safelyRetryable = status => status === 429;
export const retryDelay = attempts => Math.min(3600000, 60000 * 2 ** (attempts - 1));
