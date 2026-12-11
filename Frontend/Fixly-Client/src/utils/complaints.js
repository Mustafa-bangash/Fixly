import { ROUTES } from './routes.js';
export const complaintCategoryLabels = {
  SERVICE_CONDUCT: 'Service conduct', HARASSMENT_ABUSE: 'Harassment or abuse', SAFETY_CONCERN: 'Safety concern',
  FRAUD_IMPERSONATION: 'Fraud or impersonation', ADDITIONAL_CHARGES: 'Additional charges',
  OFF_PLATFORM_SOLICITATION: 'Off-platform solicitation', PLATFORM_TECHNICAL: 'Technical problem',
  PLATFORM_POLICY_SUPPORT: 'Platform policy or support', OTHER: 'Other',
};
export const complaintTypes = { PLATFORM: 'General platform complaint', BOOKING: 'Booking', BID: 'Offer or bid', CONVERSATION: 'Conversation' };
export const complaintUuid = value => typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
export function complaintLink(role, type, id) {
  const base = role.toLowerCase() === 'provider' ? ROUTES.providerComplaintSubmission : ROUTES.customerComplaintSubmission;
  return `${base}?${new URLSearchParams({ type, ...(id && { id }) })}`;
}
export function validateComplaintPhotos(photos) {
  if (photos.length > 5) return 'Choose up to five photos.';
  if (photos.some(p => !['image/jpeg', 'image/png', 'image/webp'].includes(p.type) || !p.size || p.size > 5 * 1024 * 1024)) return 'Use JPEG, PNG or WebP photos, each no larger than 5 MB.';
  return '';
}
const pending = new Map();
const storageKey = userId => `fixly:complaint-retry:${userId}`;
// Retain only opaque hashes/UUIDs, never descriptions or evidence, across uncertain retries.
export async function complaintFingerprint(input, photos) {
  const digest = async bytes => Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  const hashes = await Promise.all(photos.map(async photo => digest(await photo.arrayBuffer())));
  return digest(new TextEncoder().encode(JSON.stringify({ input, photos: hashes })));
}
export function complaintRetryKey(userId, fingerprint) {
  let entries = pending.get(userId);
  if (!entries) {
    try { entries = JSON.parse(globalThis.sessionStorage?.getItem(storageKey(userId)) || '{}'); } catch { entries = {}; }
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) entries = {};
    pending.set(userId, entries);
  }
  if (!complaintUuid(entries[fingerprint])) entries[fingerprint] = globalThis.crypto.randomUUID();
  try { globalThis.sessionStorage?.setItem(storageKey(userId), JSON.stringify(entries)); } catch { /* In-memory retries still work when storage is disabled. */ }
  return entries[fingerprint];
}
export function clearComplaintRetry(userId, fingerprint) {
  const entries = pending.get(userId);
  if (!entries) return;
  delete entries[fingerprint];
  try { globalThis.sessionStorage?.setItem(storageKey(userId), JSON.stringify(entries)); } catch { /* No submission content is persisted. */ }
}
export function complaintFailure(error) {
  const status = error.response?.status;
  if (status === 409) return 'An active complaint or upload may already exist for this category and interaction. Retry the same submission to check its result. Do not create another complaint for it.';
  if (!status || status >= 500) return 'We could not confirm whether your complaint was saved. Keep the same details and photos, and retry safely below.';
  if (status === 401) return 'Your session has expired. Sign in again before retrying with the same details and photos.';
  if (status === 429) return 'Too many complaint actions. Wait a minute, then retry.';
  return error.response?.data?.message || 'Unable to submit this complaint. Please check the form.';
}
