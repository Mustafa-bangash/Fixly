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
  const fixedRoutes = [ROUTES.providerDashboard, ROUTES.providerOnboarding,
    ROUTES.providerRequests, ROUTES.providerMessages, ROUTES.providerEarnings, ROUTES.providerReviews];
  // Match only routes currently protected by ProviderOnlyRoute in App.jsx.
  const jobPrefix = ROUTES.providerJobDetail.replace(':id', '');
  const jobId = pathname.startsWith(jobPrefix) ? pathname.slice(jobPrefix.length) : '';
  const safeJob = /^[A-Za-z0-9_-]+$/.test(jobId);
  if (!fixedRoutes.includes(pathname) && !safeJob) return ROUTES.providerDashboard;
  if (typeof search !== 'string' || typeof hash !== 'string' ||
      (search && !search.startsWith('?')) || (hash && !hash.startsWith('#')) ||
      /[\\\r\n]/.test(`${pathname}${search}${hash}`)) return ROUTES.providerDashboard;
  return `${pathname}${search}${hash}`;
}
