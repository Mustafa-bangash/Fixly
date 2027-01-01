import api from './axiosInstance.js';

const PROVIDER_REQUEST_PAGE_LIMIT = 20;
export const PROVIDER_REQUEST_MAX_PAGE = 1_000_000;

function validRequest(request) {
  if (typeof request?.id !== 'string' || !request.id) return false;
  return [
    request.category?.name, request.description, request.status, request.serviceArea,
    request.submittedAt, request.createdAt, request.biddingDeadline,
  ].every(value => value == null || typeof value === 'string');
}

export async function getProviderRequests({ page, service, sort, signal }) {
  const { data } = await api.get('/provider/requests', {
    params: { view: 'feed', page, limit: PROVIDER_REQUEST_PAGE_LIMIT, sort, ...(service && { service }) },
    signal,
  });

  const pagination = data?.pagination;
  if (!Array.isArray(data?.requests) ||
      pagination?.page !== page ||
      pagination.limit !== PROVIDER_REQUEST_PAGE_LIMIT ||
      !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
      pagination.totalPages !== Math.ceil(pagination.total / pagination.limit) ||
      !data.requests.every(validRequest)) {
    throw new Error('Invalid provider requests response');
  }

  const requests = [...new Map(data.requests.map(request => [request.id, request])).values()];
  const categories = data.categories ?? [];
  if (!Array.isArray(categories) || !categories.every(c => typeof c?.id === 'string' && typeof c.name === 'string')) {
    throw new Error('Invalid category list');
  }
  return { requests, pagination, categories };
}

export function isProviderRequestId(id) {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export async function getProviderRequest(id, signal) {
  const { data } = await api.get(`/provider/requests/${encodeURIComponent(id)}`, { signal });
  const request = data?.request;
  if (!validRequest(request) || request.id.toLowerCase() !== id.toLowerCase() || !Array.isArray(request.media)) {
    throw new Error('Invalid provider request details response');
  }
  return request;
}

export async function submitProviderBid(id, { price, note, warrantyDays, etaMinutes }, signal) {
  const { data, status } = await api.post(`/provider/requests/${encodeURIComponent(id)}/bids`, { price, note, ...(etaMinutes !== undefined && { etaMinutes }), ...(warrantyDays !== undefined && { warrantyDays }) }, { signal });
  if (status !== 201 || !isProviderRequestId(data?.bid?.id) || data.bid.status !== 'PENDING' ||
      data.bid.requestId !== id) {
    throw new Error('Invalid bid submission response');
  }
  return data.bid;
}
