import { ROUTES } from './routes.js';

// Role context is navigation metadata only; the backend remains authoritative.
export function authRole(location) {
  const role = location.state?.role || new URLSearchParams(location.search).get('role');
  return role === 'provider' ? 'provider' : 'customer';
}

export function authPath(path, role) {
  return role === 'provider' ? `${path}?role=provider` : path;
}

export function providerLoginDestination(from) {
  if (!from || typeof from.pathname !== 'string') return ROUTES.providerDashboard;
  const { pathname, search = '', hash = '' } = from;
  const fixedRoutes = [ROUTES.providerDashboard, ROUTES.providerPerformance, ROUTES.providerOnboarding,
    ROUTES.providerRequests, ROUTES.providerMessages, ROUTES.providerEarnings, ROUTES.providerReviews, ROUTES.providerWarrantyClaims, ROUTES.providerBids, ROUTES.providerBookings];
  // Match only routes currently protected by ProviderOnlyRoute in App.jsx.
  const detailPrefixes = [ROUTES.providerJobDetail.replace(':id', ''), ROUTES.providerBidDetail.replace(':bidId', ''),
    ROUTES.providerBookingDetail.replace(':bookingId', '')];
  const safeDetail = detailPrefixes.some(prefix =>
    pathname.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(pathname.slice(prefix.length)));
  const warrantyTracking = /^\/provider\/warranty-claims\/[0-9a-f-]{36}\/claims\/[0-9a-f-]{36}\/tracking$/i.test(pathname);
  if (!fixedRoutes.includes(pathname) && !safeDetail && !warrantyTracking) return ROUTES.providerDashboard;
  if (typeof search !== 'string' || typeof hash !== 'string' ||
      (search && !search.startsWith('?')) || (hash && !hash.startsWith('#')) ||
      /[\\\r\n]/.test(`${pathname}${search}${hash}`)) return ROUTES.providerDashboard;
  return `${pathname}${search}${hash}`;
}
