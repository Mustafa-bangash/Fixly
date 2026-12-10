const key = 'fixly.locationConsentRecovery';
export const locationLogoutEvent = 'fixly:location-logout';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function readLocationRecovery() {
  try {
    const record = JSON.parse(window.sessionStorage.getItem(key));
    if (record && ['provider', 'customer'].includes(record.role) &&
        typeof record.userId === 'string' && record.userId &&
        (record.resourceKind === undefined || ['booking', 'warranty'].includes(record.resourceKind)) &&
        typeof record.bookingId === 'string' && uuid.test(record.bookingId) &&
        typeof record.lease === 'string' && uuid.test(record.lease) &&
        Number.isSafeInteger(record.revision)) return record;
  } catch {
    // Sharing can continue in memory if browser storage is unavailable.
  }
  return null;
}

export function saveLocationRecovery({ role, bookingId, userId, lease, revision, resourceKind }) {
  if (!userId || !Number.isSafeInteger(revision)) return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ role, bookingId, userId, lease, revision, resourceKind }));
  } catch {
    // Recovery across documents is optional when browser storage is unavailable.
  }
}

export function clearLocationRecovery(lease) {
  const current = readLocationRecovery();
  if (lease && current?.lease !== lease) return null;
  try { window.sessionStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
  return current;
}
