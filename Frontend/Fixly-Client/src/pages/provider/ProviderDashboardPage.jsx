import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';

const MOCK_STATS = {
  availableJobs: 7,
  myBids: 3,
  activeJobs: 1,
  totalEarnings: 45200,
};

const MOCK_RECENT_ACTIVITY = [
  {
    id: 'J-1044',
    title: 'Sparks from electrical socket',
    cat: 'Electrician',
    area: 'Bahria Town, Rawalpindi',
    posted: '5 min ago',
    emergency: true,
    type: 'new',
  },
  {
    id: 'J-1042',
    title: 'Kitchen sink pipe leaking',
    cat: 'Plumber',
    area: 'Satellite Town, Rawalpindi',
    posted: '2 hours ago',
    emergency: false,
    type: 'bid_placed',
  },
  {
    id: 'J-1047',
    title: 'AC not cooling',
    cat: 'AC',
    area: 'Gulraiz, Rawalpindi',
    posted: 'Today, 3:00 PM',
    emergency: false,
    type: 'active',
  },
];

const NAV_LINKS = [
  { label: 'Available Jobs', to: ROUTES.providerRequests, icon: '🔍' },
  { label: 'Earnings', to: ROUTES.providerEarnings, icon: '💰' },
  { label: 'Reviews', to: ROUTES.providerReviews, icon: '⭐' },
  { label: 'Complete Verification', to: ROUTES.providerOnboarding, icon: '✅' },
];

const STAT_CARDS = [
  { label: 'Available Jobs', value: MOCK_STATS.availableJobs, icon: '🔍', color: 'bg-blue-50 text-blue-700' },
  { label: 'My Bids', value: MOCK_STATS.myBids, icon: '📋', color: 'bg-purple-50 text-purple-700' },
  { label: 'Active Jobs', value: MOCK_STATS.activeJobs, icon: '🔧', color: 'bg-orange-50 text-orange-700' },
  { label: 'Total Earnings', value: `PKR ${MOCK_STATS.totalEarnings.toLocaleString()}`, icon: '💰', color: 'bg-green-50 text-green-700' },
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

  // Simulate unverified state — flip to `true` to show the banner
  const isVerified = false;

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
          Manage your bids, active jobs, and earnings — all in one place.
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

      {/* Verification Banner */}
      {!isVerified && (
        <div className="rounded-xl border border-yellow-300 bg-yellow-50 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-xl">⚠️</span>
            <div>
              <p className="text-sm font-semibold text-yellow-800">Verification Pending</p>
              <p className="text-xs text-yellow-700">Complete your verification to start bidding on jobs.</p>
            </div>
          </div>
          <Link
            to={ROUTES.providerOnboarding}
            className="shrink-0 rounded-xl border border-yellow-600 bg-yellow-100 px-4 py-2 text-sm font-semibold text-yellow-800 hover:bg-yellow-200 transition-colors cursor-pointer"
          >
            Complete Verification →
          </Link>
        </div>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {STAT_CARDS.map(({ label, value, icon, color }) => (
          <div key={label} className="rounded-xl border border-line bg-white p-5 shadow-2xs">
            <div className={`mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg text-xl ${color}`}>
              {icon}
            </div>
            <p className="text-2xl font-bold text-navy">{value}</p>
            <p className="mt-0.5 text-sm text-muted">{label}</p>
          </div>
        ))}
      </div>

      {/* Main 2-column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-6">

        {/* Recent Activity */}
        <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <h2 className="text-xl font-bold text-navy">Recent Activity</h2>
            <Link to={ROUTES.providerRequests} className="text-xs font-semibold text-brand hover:underline">
              View all →
            </Link>
          </div>

          <div className="space-y-3">
            {MOCK_RECENT_ACTIVITY.map((job) => (
              <div key={job.id} className="flex items-start gap-3 rounded-lg border border-line p-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-navy-light text-base">
                  {job.cat === 'Plumber' ? '🔧' : job.cat === 'AC' ? '❄️' : '⚡'}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-navy truncate">{job.title}</p>
                    {job.emergency && (
                      <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-danger">
                        Emergency
                      </span>
                    )}
                    {job.type === 'active' && (
                      <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">
                        Active
                      </span>
                    )}
                    {job.type === 'bid_placed' && (
                      <span className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand">
                        Bid Placed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted mt-0.5">{job.area} · {job.posted}</p>
                </div>
                {job.type === 'active' ? (
                  <Link
                    to={ROUTES.providerJobDetail.replace(':id', job.id)}
                    className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1648a0] transition-colors"
                  >
                    Track
                  </Link>
                ) : (
                  <Link
                    to={ROUTES.providerRequests}
                    className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-navy hover:bg-navy-light transition-colors"
                  >
                    View
                  </Link>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Quick Navigation */}
        <div className="space-y-4">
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

          {/* Tip Card */}
          <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
            <h3 className="text-sm font-bold text-navy">💡 Tip</h3>
            <p className="mt-1.5 text-xs text-muted leading-relaxed">
              Respond to bids quickly — jobs with the fastest responses have a higher acceptance rate.
            </p>
          </div>
        </div>

      </div>
    </div>
  );
}
