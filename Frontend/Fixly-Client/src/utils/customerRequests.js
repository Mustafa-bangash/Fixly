import { getMyRepairRequests, getMyRepairRequestOffers } from '../api/repairRequestApi.js';

export const ACTIVE_REQUEST_STATUSES = ['OPEN', 'BIDDING_CLOSED', 'CONFIRMED', 'IN_PROGRESS'];
export const CLOSED_REQUEST_STATUSES = ['COMPLETED', 'CANCELLED', 'EXPIRED'];
const statuses = ['DRAFT', ...ACTIVE_REQUEST_STATUSES, ...CLOSED_REQUEST_STATUSES];

export function validRequest(request) {
  return request && typeof request.id === 'string' && request.id.length > 0 &&
    statuses.includes(request.status) && typeof request.description === 'string' &&
    typeof request.category?.name === 'string' &&
    ['bidCount', 'mediaCount', 'photoCount', 'videoCount'].every(key => Number.isSafeInteger(request[key]) && request[key] >= 0);
}

// Fetch every bounded page without introducing pagination controls into the existing UI.
// On partial failure, show an error rather than a misleading incomplete request list.
export async function loadAllMyRepairRequests(signal) {
  const requests = new Map();
  let page = 1;
  let total;
  let totalPages;
  do {
    const result = await getMyRepairRequests({ page, limit: 100, signal });
    const pagination = result?.pagination;
    if (!Array.isArray(result?.requests) || !result.requests.every(validRequest) ||
        pagination?.page !== page || pagination?.limit !== 100 ||
        !Number.isSafeInteger(pagination?.total) || pagination.total < 0 ||
        pagination.totalPages !== Math.ceil(pagination.total / 100) ||
        (page > 1 && (pagination.total !== total || pagination.totalPages !== totalPages))) {
      throw new Error('Invalid or changed request list');
    }
    total = pagination.total;
    totalPages = pagination.totalPages;
    for (const request of result.requests) requests.set(request.id, request);
    if (result.requests.length !== Math.min(100, Math.max(0, total - (page - 1) * 100))) {
      throw new Error('Incomplete request list');
    }
    page += 1;
  } while (page <= totalPages);
  if (requests.size !== total) throw new Error('Request list changed while loading');
  return [...requests.values()];
}

export function requestDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Not available';
}

export function requestError(error, detail = false) {
  const status = error?.response?.status;
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return 'This page is available to customer accounts only.';
  if (status === 404 && detail) return 'This request is unavailable or does not belong to your account.';
  if (status === 400 && detail) return 'This request could not be opened.';
  return detail ? 'Unable to load request details. Please try again.' : 'Unable to load requests. Please try again.';
}

const requestStatusLabels = {
  DRAFT: 'Draft',
  OPEN: 'Open',
  BIDDING_CLOSED: 'Bidding Closed',
  CONFIRMED: 'Booked',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

const deadlineHasPassed = (deadline, asOf) => Number.isFinite(deadline) && deadline <= asOf;

export function isUnbookedBiddingRequest(request) {
  return request.hasAcceptedBidOrBooking === false && ['OPEN', 'BIDDING_CLOSED'].includes(request.status);
}

const emergencyMessages = {
  MATCHING: 'Checking for eligible providers. You can review offers as they arrive.',
  NO_INITIAL_MATCH: 'The initial broadcast found no eligible providers. Providers may still discover your request and bid before the deadline.',
  NO_BIDS: 'Bidding ended with no pending offers. You can cancel this request in My Requests under Expired Requests, then choose Request New Service if needed.',
  REVIEW_BIDS: 'Bidding ended. Review pending offers and select an eligible provider if you wish.',
};

function biddingEnded(request, asOf) {
  if (request.isEmergency && request.emergencyFeedback) {
    return ['NO_BIDS', 'REVIEW_BIDS'].includes(request.emergencyFeedback);
  }
  return deadlineHasPassed(Date.parse(request.biddingDeadline), asOf);
}

function requestTab(request, asOf) {
  if (isUnbookedBiddingRequest(request) && biddingEnded(request, asOf)) return 'expired';
  if (ACTIVE_REQUEST_STATUSES.includes(request.status)) return 'active';
  if (CLOSED_REQUEST_STATUSES.includes(request.status)) return 'completed';
  return null;
}

export function groupCustomerRequests(requests, asOf = Date.now()) {
  const groups = { active: [], expired: [], completed: [] };
  for (const request of requests) {
    const tab = requestTab(request, asOf);
    if (tab) groups[tab].push(requestPresentation(request, asOf));
  }
  return groups;
}

export function requestPresentation(request, asOf = Date.now()) {
  if (!request) return null;
  const deadline = Date.parse(request.biddingDeadline);
  const hasDeadline = Number.isFinite(deadline);
  const biddingOpen = request.status === 'OPEN' && !biddingEnded(request, asOf);
  const displayStatus = request.status === 'OPEN' && !biddingOpen ? 'BIDDING_CLOSED' : request.status;
  return {
    ...request,
    statusLabel: requestStatusLabels[displayStatus],
    canCancel: request.canCancel === true && (biddingOpen || (request.isEmergency === true && displayStatus === 'BIDDING_CLOSED')),
    emergencyMessage: request.isEmergency && ['OPEN', 'BIDDING_CLOSED'].includes(request.status)
      ? emergencyMessages[request.emergencyFeedback] : null,
    service: request.category.name,
    problem: request.description,
    area: request.serviceArea || 'Not available',
    urgent: request.isEmergency,
    emergencyType: request.emergencyType?.replaceAll('_', ' ').toLowerCase() || 'Emergency',
    time: `Submitted: ${requestDate(request.submittedAt)}`,
    biddingClosesIn: biddingOpen
      ? (hasDeadline ? `Deadline: ${requestDate(request.biddingDeadline)}` : 'No bidding deadline')
      : null,
    preferredSchedule: 'Not available',
  };
}


// Dashboard selection is based on submission time, independently of list creation order.
// A missing/invalid timestamp sorts behind actual submission times, then by ID.
export function latestActiveRequest(requests, asOf = Date.now()) {
  const submittedTime = request => {
    const time = request.submittedAt ? Date.parse(request.submittedAt) : NaN;
    return Number.isFinite(time) ? time : -Infinity;
  };
  return requests.reduce((latest, request) => {
    if (requestTab(request, asOf) !== 'active') return latest;
    if (!latest || submittedTime(request) > submittedTime(latest) ||
        (submittedTime(request) === submittedTime(latest) && request.id > latest.id)) {
      return request;
    }
    return latest;
  }, null);
}


const offerStatuses = ['PENDING', 'ACCEPTED', 'REJECTED'];
export function validOffer(offer) {
  const provider = offer?.provider;
  return offer && typeof offer.id === 'string' && offer.id.length > 0 &&
    offerStatuses.includes(offer.status) && typeof offer.price === 'string' && /^\d+(?:\.\d+)?$/.test(offer.price) &&
    (offer.etaMinutes === null || (Number.isSafeInteger(offer.etaMinutes) && offer.etaMinutes >= 0)) &&
    (offer.note === null || typeof offer.note === 'string') &&
    Number.isFinite(Date.parse(offer.createdAt)) && typeof provider?.id === 'string' &&
    (provider.fullName === null || typeof provider.fullName === 'string') &&
    (provider.profilePhotoUrl === null || typeof provider.profilePhotoUrl === 'string') &&
    typeof provider.isVerified === 'boolean' && Number.isSafeInteger(provider.completedJobsCount) && provider.completedJobsCount >= 0 &&
    Number.isSafeInteger(provider.rating?.count) && provider.rating.count >= 0 &&
    (provider.rating.average === null || (Number.isFinite(provider.rating.average) && provider.rating.average >= 1 && provider.rating.average <= 5)) &&
    Array.isArray(provider.verifiedSkills) && provider.verifiedSkills.every(skill => typeof skill === 'string');
}

// Load complete pages atomically in the UI; never show a partial comparison set.
export async function loadAllMyRepairRequestOffers(requestId, signal) {
  const offers = new Map();
  let page = 1, total, totalPages, context;
  do {
    if (signal?.aborted) throw new Error('Offers request cancelled');
    const result = await getMyRepairRequestOffers(requestId, { page, limit: 100, sort: 'newest', signal });
    if (signal?.aborted) throw new Error('Offers request cancelled');
    const pagination = result?.pagination;
    const request = result?.request;
    if (request?.id !== requestId || !statuses.includes(request.status) || typeof request.hasJob !== 'boolean' ||
        !(request.selectedBidId === null || (request.hasJob && typeof request.selectedBidId === 'string' && request.selectedBidId.length > 0)) ||
        !(request.biddingDeadline === null || Number.isFinite(Date.parse(request.biddingDeadline))) ||
        !(request.biddingDeadlinePassed === null || typeof request.biddingDeadlinePassed === 'boolean') ||
        !Number.isFinite(Date.parse(result.asOf)) ||
        !Array.isArray(result.offers) || !result.offers.every(validOffer) ||
        pagination?.page !== page || pagination?.limit !== 100 ||
        !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
        pagination.totalPages !== Math.ceil(pagination.total / 100) || pagination.totalPages > 1000000 ||
        (page > 1 && (pagination.total !== total || pagination.totalPages !== totalPages ||
          JSON.stringify(request) !== JSON.stringify(context)))) throw new Error('Invalid or changed offers');
    context = request;
    total = pagination.total;
    totalPages = pagination.totalPages;
    if (result.offers.length !== Math.min(100, Math.max(0, total - (page - 1) * 100))) throw new Error('Incomplete offers');
    for (const offer of result.offers) {
      if (offers.has(offer.id)) throw new Error('Offers changed while loading');
      offers.set(offer.id, offer);
    }
    page += 1;
  } while (page <= totalPages);
  if (offers.size !== total) throw new Error('Incomplete offers');
  return { request: context, offers: [...offers.values()] };
}

export function formatDecimalPrice(price) {
  return price.replace(/^(\d+)(.*)$/, (_, integer, fraction) =>
    integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + fraction);
}

export function offerPresentation(offer) {
  const provider = offer.provider;
  const days = offer.warrantyDays;
  const warrantyLabel = days === 0 ? 'No warranty'
    : Number.isSafeInteger(days) && days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} · Workmanship only`
    : 'Warranty not specified';
  const minutes = offer.etaMinutes;
  return {
    id: offer.id, providerId: provider.id, status: offer.status,
    name: provider.fullName?.trim() || 'Provider name unavailable',
    profilePhotoUrl: /^https:\/\//i.test(provider.profilePhotoUrl || '') ? provider.profilePhotoUrl : null,
    isVerified: provider.isVerified, rating: provider.rating.average ?? 'No reviews yet', reviewsCount: provider.rating.count,
    jobsCompleted: provider.completedJobsCount, price: offer.price,
    performance: provider.performance,
    displayPrice: formatDecimalPrice(offer.price),
    warrantyLabel,
    etaLabel: minutes == null ? 'Not provided' : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
    hasEta: minutes != null,
    message: offer.note,
    trade: provider.verifiedSkills.join(', '),
  };
}

export function providerScoreText(performance, {
  label = 'Provider Score', newProvider = 'New Provider', unavailable = 'Provider Score unavailable',
} = {}) {
  if (performance?.status === 'SCORED' && Number.isFinite(performance.score) && performance.score >= 0 && performance.score <= 100) {
    return `${label}: ${performance.score.toLocaleString(undefined, { maximumFractionDigits: 2 })}/100`;
  }
  if (performance?.status === 'NEW_PROVIDER' && performance.score === null) return newProvider;
  return unavailable;
}

// Decimal strings are compared exactly, including prices beyond JS number precision.
function comparePrices(left, right) {
  const parts = value => {
    const [integer, fraction = ''] = value.split('.');
    return [integer.replace(/^0+(?=\d)/, ''), fraction];
  };
  const [a, af] = parts(left), [b, bf] = parts(right);
  if (a.length !== b.length) return a.length - b.length;
  if (a !== b) return a < b ? -1 : 1;
  const width = Math.max(af.length, bf.length);
  const x = af.padEnd(width, '0'), y = bf.padEnd(width, '0');
  return x === y ? 0 : x < y ? -1 : 1;
}

export function sortCustomerOffers(offers, sort = 'newest') {
  if (!['score', 'price', 'rating'].includes(sort)) return [...offers];
  const score = offer => offer.provider.performance?.status === 'SCORED' &&
    Number.isFinite(offer.provider.performance.score) && offer.provider.performance.score >= 0 &&
    offer.provider.performance.score <= 100 ? offer.provider.performance.score : null;
  const descending = (a, b) => a === null ? (b === null ? 0 : 1) : b === null ? -1 : b - a;
  return [...offers].sort((a, b) => {
    const comparison = sort === 'price' ? comparePrices(a.price, b.price) : sort === 'score'
      ? descending(score(a), score(b)) : descending(a.provider.rating.average, b.provider.rating.average);
    if (comparison) return comparison;
    const time = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    return time || (a.id === b.id ? 0 : a.id > b.id ? -1 : 1);
  });
}

export function offersError(error) {
  const status = error?.response?.status;
  if ([400, 401, 403, 404].includes(status)) return requestError(error, true);
  return 'Unable to load offers. Please try again.';
}
