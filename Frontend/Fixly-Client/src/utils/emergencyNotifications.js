import { ROUTES } from './routes.js';
export const emergencyNotificationLabels = {
  REQUEST: 'New emergency request',
  NO_BIDS: 'Emergency bidding ended without pending offers',
  BID: 'New emergency bid',
  ACCEPTED: 'Emergency bid accepted',
};
export function emergencyNotificationPath(item, role) {
  if (!item.available || typeof item.target?.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.target.id)) return null;
  const id = encodeURIComponent(item.target.id);
  if (role === 'provider' && item.target.view === 'PROVIDER_REQUEST') return ROUTES.providerJobDetail.replace(':id', id);
  if (role === 'provider' && item.target.view === 'PROVIDER_BOOKING') return ROUTES.providerBookingDetail.replace(':bookingId', id);
  if (role === 'customer' && item.target.view === 'CUSTOMER_OFFERS') return ROUTES.requests + '?' + new URLSearchParams({ request: item.target.id });
  return null;
}
