import CustomerNotifications from '../components/notifications/CustomerNotifications.jsx';
import { useMessageUnread } from '../hooks/useMessageUnread.js';
import CustomerAlerts from '../components/notifications/CustomerAlerts.jsx';
import { useEffect, useRef, useState } from 'react';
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

  const unread = useMessageUnread(isAuthenticated && user?.role === 'CUSTOMER' ? user.id : null);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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

  const account = useRef(null);
  const customer = isAuthenticated && !isProvider;
  useEffect(() => {
    if (isProvider || !profileDropdownOpen) return;
    function dismiss(event) {
      if (!account.current?.contains(event.target)) setProfileDropdownOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [isProvider, profileDropdownOpen]);

  if (!isAuthenticated) {
    const close = () => setProfileDropdownOpen(false);
    const navigation = <>
      <a href="/#services">Services</a>
      <Link to={ROUTES.how} aria-current={isActive(ROUTES.how) ? 'page' : undefined}
        className="aria-[current=page]:text-brand aria-[current=page]:underline underline-offset-4">How it works</Link>
    </>;
    return (
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1240px] items-center gap-3 px-4 py-3 text-[15px] font-semibold text-navy sm:px-5">
          <Link to={ROUTES.home} className="mr-auto py-1 text-[22px] font-bold tracking-[1px]">FIXLY</Link>
          <nav aria-label="Main" className="mr-auto hidden gap-8 md:flex [&_a]:py-3 [&_a:hover]:underline">
            {navigation}
          </nav>
          <Link to={ROUTES.createRepairRequest} className="rounded-lg bg-brand px-4 py-3 text-sm text-white hover:bg-navy md:order-last md:px-5 md:text-base">Get a service</Link>
          <div ref={account} className="relative" onKeyDown={event => {
            if (event.key === 'Escape') {
              close();
              account.current.querySelector('button').focus();
            }
          }}>
            <button type="button" aria-expanded={profileDropdownOpen} aria-controls="visitor-links"
              onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
              className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-lg hover:bg-page aria-expanded:bg-page md:px-3">
              <span className="hidden md:inline">Sign in</span>
              <span className="sr-only md:hidden">Menu</span>
              <svg aria-hidden="true" width="22" height="22" className="md:hidden" stroke="currentColor" strokeWidth="2"><path d="M1 5h20M1 11h20M1 17h20" /></svg>
              <svg aria-hidden="true" width="12" height="8" className={profileDropdownOpen ? "hidden rotate-180 md:block" : "hidden md:block"} fill="none" stroke="currentColor" strokeWidth="2"><path d="m1 1 5 5 5-5" /></svg>
            </button>
            <nav hidden={!profileDropdownOpen} id="visitor-links" aria-label="Visitor links"
              onClick={close} className="absolute right-0 top-full mt-2 max-h-[75dvh] w-64 overflow-auto rounded-xl border border-line bg-white p-2 shadow-lg [&_a]:block [&_a]:rounded-md [&_a]:p-3 [&_a:hover]:bg-page [&_a:focus-visible]:bg-page">
              <div className="border-b border-line md:hidden">{navigation}</div>
              <Link to={ROUTES.login}>Customer sign in</Link>
              <Link to={ROUTES.signup}>Create customer account</Link>
              <div className="border-t border-line">
                <Link to={ROUTES.providerLogin}>Provider sign in</Link>
                <Link to={ROUTES.providerSignup}>Become a Provider</Link>
              </div>
            </nav>
          </div>
        </div>
      </header>
    );
  }

  if (customer) {
    const primary = [
      [ROUTES.dashboard, 'Home'], [ROUTES.requests, 'My Requests'],
      [ROUTES.customerBookings, 'My Bookings'], [ROUTES.messages, 'Messages'],
    ];
    const secondary = [
      [ROUTES.profile, 'View & Edit Profile'], [ROUTES.history, 'Repair History'],
      [ROUTES.customerWarranties, 'My Warranties'], [ROUTES.customerCases, 'Complaints & Disputes'],
      [ROUTES.customerComplaintSubmission, 'Submit complaint'],
    ];
    function destination([to, label]) {
      const current = isActive(to) || location.pathname.startsWith(to + '/');
      return (
        <Link key={to} to={to} aria-current={current ? 'page' : undefined}
          onClick={() => setProfileDropdownOpen(false)}
          className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold ${current ? 'bg-brand-light text-brand' : 'text-ink hover:bg-page'}`}>
          {label}
          {to === ROUTES.messages && unread?.total > 0 && <span className="ml-2 min-w-5 rounded-full bg-brand px-1.5 text-center text-xs leading-5 text-white"
            aria-label={unread.total + ' unread messages'}>{unread.total}</span>}
        </Link>
      );
    }

    return (
      <header className="sticky top-0 z-20 border-b border-line bg-white shadow-xs">
        {logoutError && <p role="alert" className="p-3 text-center text-sm text-danger">{logoutError}</p>}
        <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-1 px-3 py-3 sm:gap-3 sm:px-5">
          <Link to={ROUTES.dashboard} className="py-2 text-[22px] font-bold tracking-[1px] text-navy">FIXLY</Link>
          <nav aria-label="Main" className="hidden whitespace-nowrap lg:flex">{primary.map(destination)}</nav>
          <div className="flex items-center gap-1 sm:gap-3">
            <div className="[&>div>button]:min-h-11 [&>div>button]:whitespace-nowrap [&>div>button]:font-semibold [&>div>button]:text-navy max-sm:[&>div>button]:px-2 max-sm:[&_[role=region]]:fixed max-sm:[&_[role=region]]:right-4">
              <CustomerNotifications key={user?.id} userId={user?.id} role="customer" />
            </div>
            <Link to={ROUTES.emergency} aria-label="Emergency" className="flex size-11 items-center justify-center gap-2 rounded-lg border border-danger/40 text-sm font-semibold text-danger hover:bg-danger hover:text-white sm:w-auto sm:px-3">
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M5 18v-5a7 7 0 0 1 14 0v5M3 18h18v3H3zM12 1v2M3 4l2 2m16-2-2 2M9 13a3 3 0 0 1 3-3" />
              </svg>
              <span className="hidden sm:inline">Emergency</span>
            </Link>
            <div className="relative" ref={account} onKeyDown={event => {
              if (event.key === 'Escape' && profileDropdownOpen) {
                setProfileDropdownOpen(false);
                account.current.querySelector('button').focus();
              }
            }}>
              <button type="button" aria-label="Account and navigation" aria-expanded={profileDropdownOpen}
                aria-controls={profileDropdownOpen ? 'customer-links' : undefined}
                onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold text-navy hover:bg-page lg:px-2">
                <svg aria-hidden="true" className="lg:hidden" width="24" height="24" stroke="currentColor" strokeWidth="2"><path d="M3 5h18M3 12h18M3 19h18" /></svg>
                <span className="hidden size-8 items-center justify-center rounded-full bg-navy text-white lg:flex">{user?.fullName?.charAt(0) || 'U'}</span>
                <span className="hidden max-w-20 truncate xl:block">{user?.fullName?.split(' ')[0] || 'Profile'}</span>
                <span className="hidden lg:block">▾</span>
              </button>
              {profileDropdownOpen && (
                <nav aria-label="Customer links" id="customer-links" className="absolute right-0 top-full mt-2 max-h-[75dvh] w-[min(18rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-line bg-white p-2 shadow-lg">
                  <div className="mb-1 border-b border-line px-3 py-2">
                    <p className="truncate font-bold text-navy">{user?.fullName || 'Customer'}</p>
                    <p className="truncate text-sm text-muted">{user?.email || ''}</p>
                  </div>
                  <div className="border-b border-line pb-1 lg:hidden">{primary.map(destination)}{destination([ROUTES.emergency, 'Emergency'])}</div>
                  {secondary.map(destination)}
                  <button type="button" onClick={handleLogout} className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-semibold text-danger hover:bg-page">Log Out</button>
                </nav>
              )}
            </div>
          </div>
        </div>
      </header>
    );
  }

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
          <div className="hidden phone:flex items-center gap-2">
            
            <nav className="mr-2 flex min-w-0 flex-wrap items-center gap-1">
              {isProvider && (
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
              )}
              <Link to={isProvider ? ROUTES.providerCases : ROUTES.customerCases} className="rounded-lg px-3 py-2 text-sm font-semibold text-brand hover:bg-page">Complaints &amp; Disputes</Link>
              <CustomerAlerts key={user?.id} userId={user?.id} role={isProvider ? 'provider' : 'customer'} />
            </nav>

            {/* Profile Avatar & Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileDropdownOpen(!profileDropdownOpen);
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

      </div>

      {/* ============================================================== */}
      {/* MOBILE MENU DROPDOWN                                           */}
      {/* ============================================================== */}
      {mobileMenuOpen && (
        <div className="border-t border-line bg-white px-5 py-4 phone:hidden flex flex-col gap-2">
          {isAuthenticated && (<CustomerAlerts key={user?.id} userId={user?.id} role={isProvider ? 'provider' : 'customer'} />)}
          {isAuthenticated && <Link to={isProvider ? ROUTES.providerCases : ROUTES.customerCases} onClick={() => setMobileMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light">Complaints &amp; Disputes</Link>}
          {isAuthenticated && <Link to={isProvider ? ROUTES.providerComplaintSubmission : ROUTES.customerComplaintSubmission} onClick={() => setMobileMenuOpen(false)} className="rounded-md px-3 py-2 text-sm font-semibold text-navy hover:bg-navy-light">Submit complaint</Link>}
          {isProvider && (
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
          )}
        </div>
      )}
    </header>
  );
}
