import CustomerAlerts from '../components/notifications/CustomerAlerts.jsx';
import CaseNotificationLink from '../components/notifications/CaseNotificationLink.jsx';
import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { selectCurrentUser, selectIsAuthenticated, selectLogoutError, logoutSession } from '../store/authSlice.js';
import { ROUTES } from '../utils/routes.js';

export default function Header() {
  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useDispatch();

  const logoutError = useSelector(selectLogoutError);
  const user = useSelector(selectCurrentUser);
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const isProvider = isAuthenticated && user?.role === 'PROVIDER';

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);

  const handleLogout = async () => {
    try {
      await dispatch(logoutSession()).unwrap();
    } catch {
      return;
    }
    setProfileDropdownOpen(false);
    navigate(ROUTES.home);
  };

  const isActive = (path) => location.pathname === path;

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white shadow-xs">
      {logoutError && (
        <p role="alert" className="border-b border-danger/30 bg-red-50 px-5 py-3 text-center text-sm text-danger">
          {logoutError}
        </p>
      )}
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-5 py-3">
        
        {/* Brand Logo & Provider Label */}
        <div className="flex items-center gap-2">
          <Link
            to={isAuthenticated ? (isProvider ? ROUTES.providerDashboard : ROUTES.dashboard) : ROUTES.home}
            className="text-[22px] font-bold tracking-[1px] text-navy hover:opacity-90"
          >
            FIXLY
          </Link>
          {isProvider && (
            <span className="text-[13px] font-semibold text-muted">
              Provider
            </span>
          )}
        </div>

        {/* Mobile Hamburger Toggle */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="phone:hidden rounded-md border border-line px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
          aria-label="Toggle navigation menu"
        >
          ☰ Menu
        </button>

        {/* ============================================================== */}
        {/* DESKTOP NAVIGATION                                            */}
        {/* ============================================================== */}
        {isAuthenticated ? (
          <div className="hidden phone:flex items-center gap-2">
            
            <nav className="mr-2 flex min-w-0 flex-wrap items-center gap-1">
              {isProvider ? (
                /* PROVIDER NAVIGATION (Matches Prototype phdr()) */
                <>
                  <Link
                    to={ROUTES.providerDashboard}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerDashboard)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Dashboard
                  </Link>
                  <Link
                    to={ROUTES.providerRequests}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerRequests)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Available Jobs
                  </Link>
                  <Link
                    to={ROUTES.providerBids}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      location.pathname.startsWith(`${ROUTES.providerBids}/`) || isActive(ROUTES.providerBids)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    My Bids
                  </Link>
                  <Link
                    to={ROUTES.providerBookings}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerBookings) || location.pathname.startsWith(`${ROUTES.providerBookings}/`)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    My Bookings
                  </Link>
                  <Link
                    to={ROUTES.providerEarnings}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerEarnings)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Earnings & Payments
                  </Link>
                  <Link
                    to={ROUTES.providerReviews}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerReviews)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Ratings & Reviews
                  </Link>
<Link
                    to={ROUTES.providerWarrantyClaims}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerWarrantyClaims)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >Warranty Claims</Link>
                  <Link
                    to={ROUTES.providerOnboarding}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.providerOnboarding)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Verification
                  </Link>
                </>
              ) : (
                /* CUSTOMER NAVIGATION (Matches Prototype hdr()) */
                <>
                  <Link
                    to={ROUTES.dashboard}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.dashboard) || isActive(ROUTES.home)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Home
                  </Link>
                  <Link
                    to={ROUTES.requests}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.requests)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    My Requests
                  </Link>
                  <Link
                    to={ROUTES.customerBookings}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.customerBookings) || location.pathname.startsWith(`${ROUTES.customerBookings}/`)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    My Bookings
                  </Link>
                  <Link
                    to={ROUTES.messages}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors relative ${
                      isActive(ROUTES.messages)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Messages
                  </Link>
                  <Link
                    to={ROUTES.history}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.history)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >
                    Repair History
                  </Link>
<Link
                    to={ROUTES.customerWarranties}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive(ROUTES.customerWarranties)
                        ? 'bg-page text-navy font-bold'
                        : 'text-muted hover:text-navy hover:bg-navy-light/60'
                    }`}
                  >My Warranties</Link>
                </>
              )}
              <Link to={isProvider ? ROUTES.providerCases : ROUTES.customerCases} className="rounded-lg px-3 py-2 text-sm font-semibold text-brand hover:bg-page">Complaints &amp; Disputes</Link>
              {isProvider ? <CaseNotificationLink key={user?.id} userId={user?.id} role="provider" /> : <CustomerAlerts key={user?.id} userId={user?.id} />}
            </nav>

            {/* Customer Emergency Button (Hidden for Providers) */}
            {!isProvider && (
              <Link
                to={ROUTES.emergency}
                className="rounded-lg border-2 border-danger bg-white px-3 py-1.5 text-xs font-bold text-danger hover:bg-danger hover:text-white transition-colors"
              >
                Emergency
              </Link>
            )}

            {/* Alerts Dropdown Button */}
            <div className={isProvider ? "relative" : "hidden"}>
              <button
                type="button"
                onClick={() => {
                  setAlertsOpen(!alertsOpen);
                  setProfileDropdownOpen(false);
                }}
                className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-navy hover:bg-navy-light transition-colors cursor-pointer"
              >
                Alerts
              </button>

              {alertsOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-line bg-white p-3 shadow-lg z-30">
                  <div className="flex items-center justify-between border-b border-line pb-2 mb-2">
                    <span className="text-xs font-bold text-navy uppercase">Recent Alerts</span>
                    <button
                      type="button"
                      onClick={() => setAlertsOpen(false)}
                      className="text-xs text-muted hover:text-navy font-bold"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="space-y-2 text-xs text-ink">
                    <div className="p-2 rounded-lg bg-page border border-line/60">
                      <Link to={isProvider ? ROUTES.providerNotifications : ROUTES.customerNotifications} onClick={() => setAlertsOpen(false)} className="font-semibold text-brand underline">View case notifications</Link>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Profile Avatar & Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileDropdownOpen(!profileDropdownOpen);
                  setAlertsOpen(false);
                }}
                className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1 text-xs font-bold text-navy hover:bg-navy-light transition-colors cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy text-[11px] text-white">
                  {user?.fullName?.charAt(0) || (isProvider ? 'P' : 'U')}
                </span>
                <span>{user?.fullName?.split(' ')[0] || (isProvider ? 'Provider' : 'Profile')}</span>
                <span>▾</span>
              </button>

              {profileDropdownOpen && (
                <div className="absolute right-0 mt-2 w-48 rounded-xl border border-line bg-white py-1.5 shadow-lg z-30">
                  <div className="px-3 py-2 border-b border-line">
                    <p className="text-xs font-bold text-navy truncate">{user?.fullName || (isProvider ? 'Provider' : 'Customer')}</p>
                    <p className="text-[11px] text-muted truncate">{user?.email || ''}</p>
                  </div>
                  <Link
                    to={isProvider ? ROUTES.providerDashboard : ROUTES.profile}
                    onClick={() => setProfileDropdownOpen(false)}
                    className="block px-3 py-2 text-xs font-semibold text-ink hover:bg-navy-light"
                  >
                    {isProvider ? 'Provider Dashboard' : 'View & Edit Profile'}
                  </Link>
                  <Link to={isProvider ? ROUTES.providerComplaintSubmission : ROUTES.customerComplaintSubmission} onClick={() => setProfileDropdownOpen(false)} className="block px-3 py-2 text-xs font-semibold text-ink hover:bg-navy-light">Submit complaint</Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-left px-3 py-2 text-xs font-bold text-danger hover:bg-red-50 cursor-pointer"
                  >
                    Log Out
                  </button>
                </div>
              )}
            </div>

          </div>
        ) : (
          /* ============================================================== */
          /* PUBLIC / LOGGED-OUT NAVIGATION (Matches Prototype)             */
          /* ============================================================== */
          <nav className="hidden phone:flex items-center gap-2">
            <Link
              to={ROUTES.how}
              className="rounded-lg px-3.5 py-2 text-base text-muted hover:text-navy hover:bg-navy-light/60 transition-colors"
            >
              How Fixly Works
            </Link>
            <Link
              to={ROUTES.login}
              className="rounded-lg px-3.5 py-2 text-base font-medium text-navy hover:bg-navy-light transition-colors"
            >
              Sign In
            </Link>
            <Link
              to={ROUTES.signup}
              className="rounded-lg bg-brand px-4 py-2 text-base font-semibold text-white hover:bg-[#1648a0] transition-colors"
            >
              Join as a Customer
            </Link>
            <Link
              to={ROUTES.providerSignup}
              className="rounded-lg border border-line px-3.5 py-2 text-base font-medium text-navy hover:bg-navy-light transition-colors"
            >
              Join as a Provider
            </Link>
          </nav>
        )}

      </div>

      {/* ============================================================== */}
      {/* MOBILE MENU DROPDOWN                                           */}
      {/* ============================================================== */}
      {mobileMenuOpen && (
        <div className="border-t border-line bg-white px-5 py-4 phone:hidden flex flex-col gap-2">
          {isAuthenticated && (isProvider ? <CaseNotificationLink key={user?.id} userId={user?.id} role="provider" /> : <CustomerAlerts key={user?.id} userId={user?.id} />)}
          {isAuthenticated && <Link to={isProvider ? ROUTES.providerCases : ROUTES.customerCases} onClick={() => setMobileMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light">Complaints &amp; Disputes</Link>}
          {isAuthenticated && <Link to={isProvider ? ROUTES.providerComplaintSubmission : ROUTES.customerComplaintSubmission} onClick={() => setMobileMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light">Submit complaint</Link>}
          {isAuthenticated ? (
            isProvider ? (
              /* Mobile Menu for Provider */
              <>
                <Link
                  to={ROUTES.providerDashboard}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Dashboard
                </Link>
                <Link
                  to={ROUTES.providerRequests}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Available Jobs
                </Link>
                <Link
                  to={ROUTES.providerBids}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  My Bids
                </Link>
                <Link
                  to={ROUTES.providerBookings}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  My Bookings
                </Link>
                <Link
                  to={ROUTES.providerEarnings}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Earnings & Payments
                </Link>
                <Link
                  to={ROUTES.providerReviews}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Ratings & Reviews
                </Link>
<Link
                  to={ROUTES.providerWarrantyClaims}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >Warranty Claims</Link>
                <Link
                  to={ROUTES.providerOnboarding}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Verification
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full text-left rounded-md px-3 py-2 text-sm font-bold text-danger hover:bg-red-50"
                >
                  Log Out
                </button>
              </>
            ) : (
              /* Mobile Menu for Customer */
              <>
                <Link
                  to={ROUTES.dashboard}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Home
                </Link>
                <Link
                  to={ROUTES.requests}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  My Requests
                </Link>
                <Link
                  to={ROUTES.customerBookings}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  My Bookings
                </Link>
                <Link
                  to={ROUTES.messages}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Messages
                </Link>
                <Link
                  to={ROUTES.history}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Repair History
                </Link>
<Link
                  to={ROUTES.customerWarranties}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >My Warranties</Link>
                <Link
                  to={ROUTES.emergency}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md border border-danger px-3 py-2 text-sm font-bold text-danger text-center"
                >
                  🚨 Emergency Guidance
                </Link>
                <Link
                  to={ROUTES.profile}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light"
                >
                  Profile Settings
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full text-left rounded-md px-3 py-2 text-sm font-bold text-danger hover:bg-red-50"
                >
                  Log Out
                </button>
              </>
            )
          ) : (
            /* Mobile Menu for Logged-Out Users */
            <>
              <Link
                to={ROUTES.how}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md px-3 py-2 text-base text-muted hover:bg-navy-light"
              >
                How Fixly Works
              </Link>
              <Link
                to={ROUTES.login}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md px-3 py-2 text-base font-semibold text-navy hover:bg-navy-light"
              >
                Sign In
              </Link>
              <Link
                to={ROUTES.signup}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md bg-brand px-3 py-2 text-base font-semibold text-white text-center"
              >
                Join as a Customer
              </Link>
              <Link
                to={ROUTES.providerSignup}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md border border-line px-3 py-2 text-base font-semibold text-navy text-center"
              >
                Join as a Provider
              </Link>
            </>
          )}
        </div>
      )}
    </header>
  );
}
