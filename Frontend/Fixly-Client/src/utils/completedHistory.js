import { getCompletedRepairHistory } from '../api/repairRequestApi.js';

export const HISTORY_TIME_ZONE = 'Asia/Karachi';
const DAY_MS = 24 * 60 * 60 * 1000;
const dateValue = value => typeof value === 'string' && value ? Date.parse(value) : NaN;
const decimal = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? value : null;

export function historyDate(value) {
  const timestamp = dateValue(value);
  return Number.isFinite(timestamp) ? new Intl.DateTimeFormat('en-PK', {
    timeZone: HISTORY_TIME_ZONE, year: 'numeric', month: 'short', day: 'numeric',
  }).format(timestamp) : 'Not recorded';
}

export function validCompletedRepair(request) {
  // The opt-in backend enforces job status and both ownership checks; its DTO has no job-status field.
  return request && typeof request.id === 'string' && request.id.length > 0 && request.status === 'COMPLETED' &&
    typeof request.description === 'string' && typeof request.completedJob?.id === 'string' &&
    Number.isFinite(dateValue(request.completedJob.completedAt));
}

export async function loadCompletedHistory(signal) {
  const records = new Map();
  let page = 1, total, totalPages;
  do {
    const result = await getCompletedRepairHistory({ page, limit: 100, signal });
    const pagination = result?.pagination;
    if (!Array.isArray(result?.requests) || !result.requests.every(validCompletedRepair) ||
        pagination?.page !== page || pagination?.limit !== 100 || !Number.isSafeInteger(pagination?.total) || pagination.total < 0 ||
        pagination.totalPages !== Math.ceil(pagination.total / 100) ||
        (page > 1 && (pagination.total !== total || pagination.totalPages !== totalPages))) throw new Error('Invalid or changed completed history');
    total = pagination.total; totalPages = pagination.totalPages;
    if (result.requests.length !== Math.min(100, Math.max(0, total - (page - 1) * 100))) throw new Error('Incomplete completed history');
    result.requests.forEach(request => records.set(request.id, request));
    page += 1;
  } while (page <= totalPages);
  if (records.size !== total) throw new Error('Completed history changed while loading');
  return [...records.values()];
}

export function historyError(error, detail = false) {
  if (error.response?.status === 401) return 'Your session has expired. Please sign in again.';
  if ([403, 404].includes(error.response?.status)) return detail
    ? 'This completed repair is unavailable or does not belong to your account.' : 'Your repair history is unavailable. Please check your account.';
  return detail ? 'Unable to load repair details. Please try again later.' : 'Unable to load repair history. Please try again later.';
}

export function warrantyPresentation(warranty, now = Date.now()) {
  if (!warranty) return { active: false, days: null, remaining: null, short: 'No warranty recorded', summary: 'No warranty recorded' };
  const issued = dateValue(warranty.issuedAt), expires = dateValue(warranty.expiresAt);
  const valid = Number.isFinite(issued) && Number.isFinite(expires) && expires > issued;
  // Elapsed-time arithmetic uses UTC instants (no browser timezone/DST shift).
  // Any positive partial 24-hour day rounds up; remaining days are clamped to [0, duration].
  const days = valid ? Math.ceil((expires - issued) / DAY_MS) : null;
  const remaining = valid ? Math.min(days, Math.max(0, Math.ceil((expires - now) / DAY_MS))) : null;
  const active = valid && warranty.status === 'ACTIVE' && now >= issued && now < expires;
  if (warranty.status === 'EXPIRED') return { active, days, remaining, short: 'Warranty expired', summary: `Warranty expired${days !== null ? ` (${days} days)` : ''}` };
  if (warranty.status === 'CLAIMED') return { active: false, days, remaining, short: 'Warranty claimed', summary: 'Warranty claimed' };
  if (warranty.status !== 'ACTIVE') return { active: false, days, remaining, short: 'Warranty status unavailable', summary: 'Warranty status unavailable' };
  if (!valid) return { active: false, days, remaining, short: 'Warranty dates unavailable', summary: 'Recorded ACTIVE · Warranty dates unavailable' };
  if (now < issued) return { active: false, days, remaining, short: 'Coverage not started', summary: `Recorded ACTIVE · Coverage starts ${historyDate(warranty.issuedAt)}` };
  if (now >= expires) return { active: false, days, remaining, short: 'Coverage dates ended', summary: `Recorded ACTIVE · Coverage dates ended (${days} days)` };
  return { active, days, remaining, short: `${remaining} days left`, summary: `Active · ${remaining} days remaining out of ${days} days` };
}

export function completedRepairPresentation(request, now = Date.now()) {
  const job = request.completedJob, provider = job.provider, payment = job.payment, rating = job.customerRating;
  const providerName = typeof provider?.fullName === 'string' && provider.fullName.trim() ? provider.fullName : null;
  const amount = decimal(payment?.amount);
  const paymentStatus = payment ? ({ PAID: 'Paid', PENDING: 'Pending', DISPUTED: 'Disputed' }[payment.status] || 'Status unavailable') : 'Not recorded';
  const receiptAvailable = payment?.status === 'PAID' && amount !== null && Number.isFinite(dateValue(payment.paidAt));
  const method = payment?.method === 'CASH' ? 'Cash' : payment?.method === 'WALLET'
    ? ({ JAZZCASH: 'JazzCash', EASYPAISA: 'Easypaisa' }[payment.walletProvider] || 'Wallet') : 'Not recorded';
  const warranty = warrantyPresentation(job.warranty, now);
  const providerRating = provider?.ratingCount > 0 && Number.isFinite(provider.ratingAverage) && provider.ratingAverage >= 1 && provider.ratingAverage <= 5 ? provider.ratingAverage : null;
  const stars = Number.isInteger(rating?.stars) && rating.stars >= 1 && rating.stars <= 5 ? rating.stars : null;
  return {
    id: request.id, categoryId: request.categoryId,
    service: request.category?.name || 'Unavailable', problem: request.description, description: request.description,
    provider: providerName || 'Unavailable', providerInitial: providerName?.charAt(0) || '',
    providerVerified: provider?.isVerified === true, verificationText: provider?.isVerified === true ? '✓ Fixly Verified' : provider?.isVerified === false ? 'Not verified' : 'Verification unavailable',
    providerRatingText: providerRating === null ? 'Not rated' : `★ ${providerRating}`,
    providerJobs: Number.isInteger(provider?.completedJobsCount) ? provider.completedJobsCount : 'Unavailable',
    date: historyDate(job.completedAt), price: amount ?? 'Not recorded', paymentMethod: method, paymentStatus,
    paymentIsPaid: payment?.status === 'PAID', receiptAvailable,
    amountLabel: receiptAvailable ? 'Amount Paid' : payment ? 'Recorded amount' : 'Payment',
    address: [request.detailedAddress, request.serviceArea].filter(Boolean).join(', ') || 'Not recorded',
    offersReceived: Array.isArray(job.otherBidPrices) ? job.otherBidPrices.map(decimal).filter(value => value !== null) : [],
    reviewText: stars === null ? 'Not rated' : `${'★'.repeat(stars)}${rating.writtenReview ? ` "${rating.writtenReview}"` : ''}`,
    warrantyActive: warranty.active, warrantyDays: warranty.days, warrantyRemainingDays: warranty.remaining,
    warrantyShort: warranty.short, warrantySummary: warranty.summary,
  };
}
