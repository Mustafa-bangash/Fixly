import api from './axiosInstance.js';
import { isProviderRequestId } from './providerRequestApi.js';

export const bidStatuses = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

const requestStatuses = {
  DRAFT: 'Draft',
  OPEN: 'Open',
  BIDDING_CLOSED: 'Bidding closed',
  CONFIRMED: 'Confirmed',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

export function bidRequestStatus(request) {
  const label = requestStatuses[request.status];
  return ['OPEN', 'BIDDING_CLOSED'].includes(request.status) && Date.parse(request.biddingDeadline) <= Date.now()
    ? `${label} · bidding deadline passed` : label;
}

function validBid(bid) {
  const request = bid?.request;
  return isProviderRequestId(bid?.id) && isProviderRequestId(bid.requestId) &&
    typeof bid.price === 'string' && /^-?\d+(\.\d+)?$/.test(bid.price) &&
    Object.hasOwn(bidStatuses, bid.status) && Number.isFinite(Date.parse(bid.createdAt)) &&
    (bid.statusLabel === undefined || typeof bid.statusLabel === 'string') &&
    (bid.statusMessage == null || typeof bid.statusMessage === 'string') &&
    typeof request?.category?.name === 'string' && Object.hasOwn(requestStatuses, request.status) &&
    (request.biddingDeadline === null || Number.isFinite(Date.parse(request.biddingDeadline)));
}

export async function listProviderBids(page, signal, tab) {
  const { data } = await api.get('/provider/bids', { params: { page, ...(tab && { tab }) }, signal });
  const pagination = data?.pagination;
  if (!Array.isArray(data?.bids) || !data.bids.every(validBid) || pagination?.page !== page ||
      pagination.limit !== 20 || !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
      pagination.totalPages !== Math.ceil(pagination.total / pagination.limit) ||
      data.bids.length !== Math.min(pagination.limit, Math.max(0, pagination.total - (page - 1) * pagination.limit))) {
    throw new Error('Invalid provider bids response');
  }
  if (tab) {
    const { counts } = data;
    if (!['all', 'pending', 'accepted', 'closed'].every(key => Number.isSafeInteger(counts?.[key]) && counts[key] >= 0) ||
        counts.all !== counts.pending + counts.accepted + counts.closed || counts[tab] !== pagination.total ||
        data.bids.some(bid => bid.booking != null && (bid.status !== 'ACCEPTED' || !isProviderRequestId(bid.booking.id)))) {
      throw new Error('Invalid bid listing response');
    }
  }
  return data;
}

export async function getProviderBid(bidId, signal) {
  const { data } = await api.get(`/provider/bids/${encodeURIComponent(bidId)}`, { signal });
  const bid = data?.bid;
  if (!validBid(bid) || bid.id !== bidId || typeof bid.canViewRequest !== 'boolean' ||
      (bid.booking != null && (bid.status !== 'ACCEPTED' || !isProviderRequestId(bid.booking.id))) ||
      (bid.note !== null && typeof bid.note !== 'string') ||
      (bid.etaMinutes !== null && !Number.isSafeInteger(bid.etaMinutes))) {
    throw new Error('Invalid provider bid response');
  }
  return bid;
}
