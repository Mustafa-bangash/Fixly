import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';
import ProviderPerformancePanel from '../../components/performance/ProviderPerformancePanel.jsx';

const NAV_LINKS = [
  { label: 'Available Jobs', to: ROUTES.providerRequests, icon: '🔍' },
  { label: 'My Bookings', to: ROUTES.providerBookings, icon: '📅' },
  { label: 'My Bids', to: ROUTES.providerBids, icon: '📋' },
  { label: 'Messages', to: ROUTES.providerMessages, icon: '💬' },
  { label: 'Earnings & Payments', to: ROUTES.providerEarnings, icon: '💰' },
  { label: 'Reviews', to: ROUTES.providerReviews, icon: '⭐' },
  { label: 'Complete Verification', to: ROUTES.providerOnboarding, icon: '✅' },
];

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function ProviderDashboardPage() {
  const user = useSelector(selectCurrentUser);
  const displayName = user?.fullName?.split(' ')[0] || 'Provider';

  return (
    <div className="space-y-8">

      {/* Greeting Banner */}
      <div className="rounded-2xl bg-navy p-7 text-white shadow-md">
        <p className="text-sm font-medium text-blue-200">
          {getGreeting()},{' '}
          <span className="font-semibold text-white">{displayName}</span>
        </p>
        <h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Your Provider Dashboard
        </h1>
        <p className="mt-2 text-sm text-blue-100/90">
          Browse open repair requests in your service categories.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            to={ROUTES.providerRequests}
            className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
          >
            Browse Available Jobs
          </Link>
        </div>
      </div>

      <ProviderPerformancePanel />

      {/* Quick Navigation */}
      <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-3">
        <h2 className="text-base font-bold text-navy border-b border-line pb-3">Quick Links</h2>
        {NAV_LINKS.map(({ label, to, icon }) => (
          <Link
            key={to}
            to={to}
            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-navy hover:bg-navy-light transition-colors"
          >
            <span className="text-base">{icon}</span>
            {label}
          </Link>
        ))}
      </div>
    </div>
  );
}
