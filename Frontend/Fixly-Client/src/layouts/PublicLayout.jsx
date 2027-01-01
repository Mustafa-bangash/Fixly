import { useLayoutEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import OfflineBanner from '../components/common/OfflineBanner.jsx';
import Header from './Header.jsx';
import { useSelector } from 'react-redux';
import { selectCurrentUser, selectIsAuthenticated } from '../store/authSlice.js';
import { ROUTES } from '../utils/routes.js';
import { AccountFooter, CustomerFooter, PublicFooter } from './Footer.jsx';

// Frame for pages that visitors see: offline bar, header, page content and footer
export default function PublicLayout({ children }) {
  const { pathname, hash, key } = useLocation();
  const landing = pathname === ROUTES.home;
  const guide = pathname === ROUTES.how;
  const authenticated = useSelector(selectIsAuthenticated);
  const role = useSelector(selectCurrentUser)?.role;
  const publicPage = !authenticated || landing || guide;
  const customer = !publicPage && role === 'CUSTOMER';
  const provider = !publicPage && role === 'PROVIDER';
  const dashboard = customer && pathname === ROUTES.dashboard;
  const messages = customer && pathname === ROUTES.messages;
  const mainClass = landing || guide
    ? 'flex-1 bg-white'
    : publicPage || dashboard || (provider && [ROUTES.providerDashboard, ROUTES.providerRequests].includes(pathname))
      ? 'mx-auto w-full max-w-[1240px] flex-1 px-4 py-8 sm:px-5'
      : messages
        ? 'mx-auto w-full max-w-[1240px] flex-1 px-5 pt-4 pb-10 md:pt-6'
        : 'mx-auto w-full max-w-[1240px] flex-1 px-5 pt-7 pb-[120px]';
  const previousPublicPage = useRef(publicPage);
  const navigation = useNavigationType();

  useLayoutEffect(() => {
    if (provider && pathname === ROUTES.providerOnboarding && hash === '#verification') {
      document.getElementById('verification')?.scrollIntoView();
    } else if (provider && navigation !== 'POP' && !hash && (pathname === ROUTES.providerOnboarding || document.activeElement?.closest('footer'))) {
      window.scrollTo(0, 0);
    } else if ((landing || dashboard) && hash === '#services') {
      document.getElementById('services')?.scrollIntoView();
    } else if ((publicPage || previousPublicPage.current || (customer && document.activeElement?.closest('footer'))) && navigation !== 'POP' && !hash) {
      window.scrollTo(0, 0);
    }
    previousPublicPage.current = publicPage;
  }, [publicPage, provider, pathname, customer, dashboard, landing, hash, key, navigation]);
  return (
    <>
      <OfflineBanner />
      <div className="flex min-h-screen flex-col bg-page">
        <Header />
        <main className={dashboard ? mainClass + ' [&_#services]:scroll-mt-24' : mainClass}>
          {children || <Outlet />}
        </main>
        {publicPage ? <PublicFooter /> : customer ? <CustomerFooter /> : <AccountFooter />}
      </div>
    </>
  );
}
