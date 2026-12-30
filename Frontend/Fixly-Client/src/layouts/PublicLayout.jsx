import { useLayoutEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router-dom';
import OfflineBanner from '../components/common/OfflineBanner.jsx';
import Header from './Header.jsx';
import { useSelector } from 'react-redux';
import { selectIsAuthenticated } from '../store/authSlice.js';
import { ROUTES } from '../utils/routes.js';
import { AccountFooter, PublicFooter } from './Footer.jsx';

// Frame for pages that visitors see: offline bar, header, page content and footer
export default function PublicLayout({ children }) {
  const { pathname, hash, key } = useLocation();
  const landing = pathname === ROUTES.home;
  const guide = pathname === ROUTES.how;
  const authenticated = useSelector(selectIsAuthenticated);
  const publicPage = !authenticated || landing || guide;
  const mainClass = landing || guide
    ? 'flex-1 bg-white'
    : publicPage
      ? 'mx-auto w-full max-w-[1240px] flex-1 px-4 py-8 sm:px-5'
      : 'mx-auto w-full max-w-[1240px] flex-1 px-5 pt-7 pb-[120px]';
  const previousPublicPage = useRef(publicPage);
  const navigation = useNavigationType();

  useLayoutEffect(() => {
    if (landing && hash === '#services') {
      document.getElementById('services')?.scrollIntoView();
    } else if ((publicPage || previousPublicPage.current) && navigation !== 'POP' && !hash) {
      window.scrollTo(0, 0);
    }
    previousPublicPage.current = publicPage;
  }, [publicPage, landing, hash, key, navigation]);
  return (
    <>
      <OfflineBanner />
      <div className="flex min-h-screen flex-col bg-page">
        <Header />
        <main className={mainClass}>
          {children || <Outlet />}
        </main>
        {publicPage ? <PublicFooter /> : <AccountFooter />}
      </div>
    </>
  );
}
