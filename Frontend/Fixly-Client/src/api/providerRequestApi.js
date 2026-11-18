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

export async function getProviderRequests({ page, signal }) {
  const { data } = await api.get('/provider/requests', {
    params: { page, limit: PROVIDER_REQUEST_PAGE_LIMIT },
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
  return { requests, pagination };
}
