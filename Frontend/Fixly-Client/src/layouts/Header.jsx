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

  const [menu, setMenu] = useState(null);
  const providerNav = useRef(null);
  const activeMenu = menu?.owner === user?.id && menu?.location === location.key ? menu?.name : null;
  useEffect(() => {
    if (!isProvider || !activeMenu) return;
    const dismiss = event => {
      if (!providerNav.current?.contains(event.target)) setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [isProvider, activeMenu]);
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

  const primary = [
    [ROUTES.providerDashboard, 'Dashboard'], [ROUTES.providerRequests, 'Available jobs'],
    [ROUTES.providerBids, 'My bids'], [ROUTES.providerBookings, 'My bookings'],
    [ROUTES.providerMessages, 'Messages'],
  ];
  const business = [
    [ROUTES.providerPerformance, 'Performance details'],
    [ROUTES.providerEarnings, 'Earnings & payments'], [ROUTES.providerReviews, 'Ratings & reviews'],
  ];
  const support = [
    [ROUTES.providerWarrantyClaims, 'Warranty claims'], [ROUTES.providerCases, 'Complaints & disputes'],
    [ROUTES.providerComplaintSubmission, 'Submit complaint'],
  ];
  const accountLinks = [[ROUTES.providerOnboarding, 'Profile & settings']];
  const current = to => isActive(to) || location.pathname.startsWith(to + '/') ||
    (to === ROUTES.providerRequests && location.pathname.startsWith('/provider/job/'));
  const item = 'flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold hover:bg-page';
  const dropdown = 'absolute right-0 top-full z-30 mt-2 max-h-[75dvh] w-[min(17rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-white p-2 shadow-lg';
  const selected = 'bg-brand-light text-brand';
  const icons = {
    'Profile & settings': 'M4 21a8 8 0 0 1 16 0M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    'Performance details': 'M4 19V9m8 10V4m8 15v-6',
    'Earnings & payments': 'M3 6h18v13H3zM3 6l14-4v4m4 4h-6v5h6',
    'Ratings & reviews': 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
    'Warranty claims': 'M5 3h14v18l-4-2-3 2-3-2-4 2zM8 10l3 3 5-6',
    'Complaints & disputes': 'M3 4h18v13H9l-6 4zM8 9h8m-8 4h4',
    'Submit complaint': 'M4 3h10M4 3v18h16v-8M9 15l1-4 9-9 3 3-9 9z',
    'Log out': 'M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5',
  };
  const icon = label => icons[label] && <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
    <path d={icons[label]} />
  </svg>;
  const destination = ([to, label]) => (
    <Link key={to} to={to} aria-current={current(to) ? 'page' : undefined} onClick={() => setMenu(null)}
      className={item + (current(to) ? ' ' + selected : '')}>{icon(label)}{label}</Link>
  );
  function disclosure(name) {
    return {
      id: 'open-' + name, 'aria-expanded': activeMenu === name,
      'aria-controls': activeMenu === name ? name : undefined,
      onClick: () => setMenu(activeMenu === name ? null : { name, owner: user.id, location: location.key }),
    };
  }
  const chevron = <svg aria-hidden="true" width="12" height="8" fill="none" stroke="currentColor" strokeWidth="2"><path d="m1 1 5 5 5-5" /></svg>;
  return <header className="sticky top-0 z-20 border-b border-line bg-white text-navy shadow-xs">
    {logoutError && <p role="alert" className="p-3 text-center text-sm text-danger">{logoutError}</p>}
    <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-1 px-3 py-3 sm:px-5" ref={providerNav}
      onKeyDown={event => {
        if (event.key === 'Escape' && activeMenu) {
          document.getElementById('open-' + activeMenu)?.focus();
          setMenu(null);
        }
      }} onFocus={event => {
        if (activeMenu && !event.target.closest('#' + activeMenu + ', #open-' + activeMenu)) setMenu(null);
      }}>
      <Link to={ROUTES.providerDashboard} className="mr-auto text-[22px] font-bold tracking-[1px] lg:mr-0">FIXLY</Link>
      <nav aria-label="Provider work" className="hidden items-center whitespace-nowrap lg:flex">
        {primary.map(destination)}
      </nav>
      <div className="flex items-center gap-1 sm:gap-2">
        <div className="[&>div>button]:min-h-11 [&>div>button]:whitespace-nowrap [&>div>button]:font-semibold max-sm:[&>div>button]:px-2 max-lg:[&_[role=region]]:fixed max-lg:[&_[role=region]]:right-4 max-lg:[&_[role=region]]:top-16">
          <CustomerAlerts key={user.id} userId={user.id} role="provider" />
        </div>
        <div className="relative lg:hidden">
          <button type="button" {...disclosure('work')} aria-label="Work navigation" className="grid size-11 place-items-center rounded-lg hover:bg-page">
            <svg width="22" height="22" aria-hidden="true" stroke="currentColor" strokeWidth="2"><path d="M2 5h18M2 11h18M2 17h18" /></svg>
          </button>
          {activeMenu === 'work' && <nav id="work" aria-label="Work navigation" className={dropdown + ' max-lg:fixed max-lg:right-4 max-lg:top-16'}>
            {primary.map(destination)}
          </nav>}
        </div>
        <div className="relative">
          <button type="button" {...disclosure('provider-account')} aria-label="Provider account" className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg hover:bg-page sm:px-2">
            <span className="grid size-8 place-items-center rounded-full bg-navy text-sm font-semibold text-white">{user.fullName?.trim()[0] || 'P'}</span>
            <span className="hidden max-w-24 truncate text-sm font-semibold xl:block">{user.fullName?.split(' ')[0]}</span>
            <span className="hidden sm:block">{chevron}</span>
          </button>
          {activeMenu === 'provider-account' && <nav id="provider-account" aria-label="Provider account" className={dropdown}>
            <div className="mb-1 border-b border-line px-3 py-2 text-sm">
              <p className="truncate font-bold">{user.fullName || 'Provider'}</p>
              <p className="truncate text-muted">{user.email}</p>
            </div>
            {accountLinks.map(destination)}
            <div className="my-1 border-y border-line py-1">
              {business.map(destination)}
            </div>
            {support.map(destination)}
            <hr className="my-1 border-line" />
            <button type="button" className={item + ' w-full text-danger'} onClick={handleLogout}>{icon('Log out')}Log out</button>
          </nav>}
        </div>
      </div>
    </div>
  </header>;
}
