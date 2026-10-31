export function validPendingRegistration(result) {
  return result?.pending === true && typeof result.expiresAt === 'string' &&
    Number.isFinite(Date.parse(result.expiresAt)) && Date.parse(result.expiresAt) > Date.now();
}

// P2.3 has no application error codes. Use HTTP status/structured response fields
// for decisions and messages only for display, never exact-message control flow.
export function authErrorMessage(error, fallback) {
  const data = error.response?.data;
  if (Array.isArray(data?.errors) && data.errors.every(value => typeof value === 'string')) {
    return data.errors.join('. ') || fallback;
  }
  return typeof data?.message === 'string' && data.message ? data.message : fallback;
}

export function retryAfterSeconds(error, fallback = 60) {
  const header = error.response?.headers?.['retry-after'];
  if (header === undefined) return fallback;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds : (Date.parse(header) - Date.now()) / 1000;
  return Number.isFinite(delay) && delay > 0 ? Math.ceil(delay) : fallback;
}

export function confirmedAuthResponse(result) {
  return typeof result?.message === 'string' && !!result.message.trim();
}
