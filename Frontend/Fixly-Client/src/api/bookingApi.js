import api from './axiosInstance.js';
import { isProviderRequestId } from './providerRequestApi.js';

export const bookingStatuses = {
  CONFIRMED: 'Confirmed',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  DISPUTED: 'Disputed',
};

export const serviceOutcomeLabels = {
  RESOLVED: 'Resolved',
  PARTIALLY_RESOLVED: 'Partially resolved',
  UNRESOLVED: 'Unresolved',
};

function validOutcome(booking) {
  if (booking.serviceOutcome == null) return booking.journeyStage !== 'SERVICE_OUTCOME';
  return Object.hasOwn(serviceOutcomeLabels, booking.serviceOutcome) &&
    (booking.journeyStage == null || booking.journeyStage === 'SERVICE_OUTCOME') &&
    Date.parse(booking.outcomeReportedAt) >= Date.parse(booking.startedAt) &&
    booking.request?.status === booking.status &&
    (booking.status === 'IN_PROGRESS' && booking.completedAt == null ||
      booking.status === 'COMPLETED' && Date.parse(booking.completedAt) >= Date.parse(booking.outcomeReportedAt));
}

function bookingEndpoint(role) {
  if (role !== 'customer' && role !== 'provider') throw new Error('Invalid booking role');
  return `/${role}/bookings`;
}

function validJourney(booking) {
  const { journeyStage, journeyStartedAt, arrivedAt, identityDecidedAt, identityDecision } = booking;
  if (journeyStage == null || journeyStage === 'CONFIRMED') {
    return journeyStartedAt == null && arrivedAt == null && identityDecidedAt == null && identityDecision == null;
  }
  const departed = Date.parse(journeyStartedAt);
  if (!Number.isFinite(departed)) return false;
  if (journeyStage === 'ON_THE_WAY') return arrivedAt == null && identityDecidedAt == null && identityDecision == null;
  const arrival = Date.parse(arrivedAt);
  if (!Number.isFinite(arrival) || arrival < departed) return false;
  if (journeyStage === 'ARRIVED') return identityDecidedAt == null && identityDecision == null;
  return Date.parse(identityDecidedAt) >= arrival &&
    ((['IDENTITY_CONFIRMED', 'SERVICE_OUTCOME'].includes(journeyStage) && identityDecision === 'CONFIRMED') ||
      (journeyStage === 'IDENTITY_MISMATCH' && identityDecision === 'MISMATCH'));
}

function validSummary(booking) {
  return isProviderRequestId(booking?.id) &&
    Object.hasOwn(bookingStatuses, booking.status) &&
    validJourney(booking) && validOutcome(booking) &&
    typeof booking.agreedPrice === 'string' && /^\d+(\.\d+)?$/.test(booking.agreedPrice) &&
    Number.isFinite(Date.parse(booking.confirmedAt)) &&
    typeof booking.request?.category?.name === 'string';
}

export async function listBookings(role, { page, status, signal }) {
  const { data } = await api.get(bookingEndpoint(role), {
    params: { page, ...(status && { status }) }, signal,
  });
  const { bookings, pagination } = data ?? {};
  if (!Array.isArray(bookings) || !bookings.every(validSummary) || pagination?.page !== page ||
      pagination.limit !== 20 || !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
      pagination.totalPages !== Math.ceil(pagination.total / pagination.limit) ||
      bookings.length !== Math.min(pagination.limit, Math.max(0, pagination.total - (page - 1) * pagination.limit))) {
    throw new Error('Invalid booking list response');
  }
  return data;
}

// Search and counts require the complete, consistently paginated list.
export async function loadBookings(role, signal) {
  const rows = new Map();
  const first = await listBookings(role, { page: 1, signal });
  const { total, totalPages, limit } = first.pagination;
  for (let page = 1; page <= totalPages; page++) {
    signal.throwIfAborted();
    const result = page === 1 ? first : await listBookings(role, { page, signal });
    if (result.pagination.total !== total) throw new Error('Booking list changed');
    for (const booking of result.bookings) {
      if (rows.has(booking.id)) throw new Error('Duplicate booking');
      rows.set(booking.id, booking);
    }
  }
  if (rows.size !== total) throw new Error('Incomplete booking list');
  return { bookings: [...rows.values()], limit };
}

export async function getBooking(role, bookingId, signal) {
  if (!isProviderRequestId(bookingId)) throw new Error('Invalid booking ID');
  const { data } = await api.get(`${bookingEndpoint(role)}/${encodeURIComponent(bookingId)}`, { signal });
  const booking = data?.booking;
  const counterpart = role === 'customer' ? booking?.provider : booking?.customer;
  if (!validSummary(booking) || booking.id !== bookingId || typeof counterpart?.fullName !== 'string' ||
      typeof booking.request.description !== 'string' || !Number.isFinite(Date.parse(booking.acceptedBid?.createdAt)) ||
      (booking.acceptedBid.note != null && typeof booking.acceptedBid.note !== 'string')) {
    throw new Error('Invalid booking detail response');
  }
  return booking;
}

export async function startBooking(bookingId, requestId, signal, evidence) {
  if (!isProviderRequestId(bookingId)) throw new Error('Invalid booking ID');
  const { body, config } = evidence ? evidenceRequest(evidence, signal) : { body: {}, config: { signal } };
  const { data } = await api.post(`${bookingEndpoint('provider')}/${encodeURIComponent(bookingId)}/start`, body, config);
  const booking = data?.booking;
  if (typeof data?.replayed !== 'boolean' || booking?.id !== bookingId || booking.status !== 'IN_PROGRESS' ||
      booking.request?.id !== requestId || booking.request.status !== 'IN_PROGRESS' ||
      !Number.isFinite(Date.parse(booking.startedAt))) {
    throw new Error('Invalid Start Job response');
  }
  return booking;
}

export async function startJourney(bookingId, requestId, signal) {
  if (!isProviderRequestId(bookingId)) throw new Error('Invalid booking ID');
  const { data } = await api.post(`${bookingEndpoint('provider')}/${encodeURIComponent(bookingId)}/start-journey`, {}, { signal });
  const booking = data?.booking;
  if (typeof data?.replayed !== 'boolean' || booking?.id !== bookingId || booking.status !== 'CONFIRMED' ||
      booking.startedAt !== null || booking.request?.id !== requestId || booking.request.status !== 'CONFIRMED' ||
      booking.journeyStage !== 'ON_THE_WAY' || !validJourney(booking)) {
    throw new Error('Invalid Start Journey response');
  }
  return booking;
}

export const markArrival = (bookingId, signal) => writeJourney('provider', bookingId, 'arrival', {}, signal);
export const decideIdentity = (bookingId, input, signal) => writeJourney('customer', bookingId, 'identity', input, signal);

async function writeJourney(role, bookingId, action, input, signal) {
  if (!isProviderRequestId(bookingId)) throw new Error('Invalid booking ID');
  const { data } = await api.post(`${bookingEndpoint(role)}/${encodeURIComponent(bookingId)}/${action}`, input, { signal });
  const booking = data?.booking;
  if (typeof data?.replayed !== 'boolean' || booking?.id !== bookingId || !booking.arrivedAt ||
      !validJourney(booking) || (action === 'identity' && booking.identityDecision !== input.decision)) {
    throw new Error('Invalid journey response');
  }
  return booking;
}

export function evidenceRequest(evidence, signal) {
  const body = new FormData();
  body.set('description', evidence.description);
  if (evidence.outcome !== undefined) body.set('outcome', evidence.outcome);
  evidence.photos.forEach(photo => body.append('photos', photo));
  return { body, config: {
    signal, headers: { 'Content-Type': undefined, 'Idempotency-Key': evidence.key },
    onUploadProgress: evidence.onUploadProgress,
  } };
}

export function recordServiceOutcome(bookingId, signal, evidence) {
  const { body, config } = evidenceRequest(evidence, signal);
  return writeOutcome('provider', bookingId, 'service-outcome', body, config);
}

export const confirmCompletion = (bookingId, signal) =>
  writeOutcome('customer', bookingId, 'confirm-completion', {}, { signal });
export const raiseCompletionConcern = (bookingId, input, signal) =>
  writeOutcome('customer', bookingId, 'completion-concern', input, { signal });

async function writeOutcome(role, bookingId, action, input, config) {
  if (!isProviderRequestId(bookingId)) throw new Error('Invalid booking ID');
  const { data } = await api.post(`${bookingEndpoint(role)}/${encodeURIComponent(bookingId)}/${action}`, input, config);
  const booking = data?.booking;
  if (typeof data?.replayed !== 'boolean' || booking?.id !== bookingId ||
      !Object.hasOwn(serviceOutcomeLabels, booking.serviceOutcome) ||
      !Number.isFinite(Date.parse(booking.outcomeReportedAt)) ||
      booking.request?.status !== booking.status || typeof booking.completionConcernOpen !== 'boolean' ||
      (action === 'confirm-completion' && (booking.status !== 'COMPLETED' ||
        !Number.isFinite(Date.parse(booking.completedAt))))) {
    throw new Error('Invalid service outcome response');
  }
  return booking;
}

export async function getRepairEvidence(bookingId, signal, stage) {
  if (!isProviderRequestId(bookingId)) throw new Error('Invalid booking ID');
  const { data } = await api.get(`${bookingEndpoint('provider')}/${encodeURIComponent(bookingId)}/${stage}-repair-evidence`, { signal });
  const evidence = data?.evidence;
  if (evidence !== null && (typeof evidence?.description !== 'string' ||
      !Number.isFinite(Date.parse(evidence.savedAt)) || !Number.isFinite(Date.parse(evidence.expiresAt)) ||
      !Array.isArray(evidence.photos) || evidence.photos.length < 1 || evidence.photos.length > 5 ||
      !evidence.photos.every(({ position, url }, index) => position === index + 1 && typeof url === 'string' && url.startsWith('https://')))) {
    throw new Error('Invalid evidence response');
  }
  return evidence;
}
