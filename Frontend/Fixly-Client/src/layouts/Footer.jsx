import { Link } from 'react-router-dom';
import { ROUTES } from '../utils/routes.js';

export function PublicFooter() {
  return <NavyFooter />;
}

export function CustomerFooter() {
  return <NavyFooter customer />;
}

function NavyFooter({ customer = false }) {
  return (
    <footer className="bg-navy text-[15px] text-line [&_a]:underline-offset-4 [&_a:hover]:text-white [&_a:hover]:underline [&_a:focus-visible]:outline-white">
      <div className="mx-auto max-w-[1240px] px-4 pt-8 sm:px-5 lg:pt-10">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-[1.45fr_1fr_1fr_0.8fr] lg:gap-8 [&_h2]:mb-1 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-white [&_nav_a]:flex [&_nav_a]:min-h-11 [&_nav_a]:w-fit [&_nav_a]:items-center">
          <div>
            <Link to={customer ? ROUTES.dashboard : ROUTES.home} className="inline-block text-[22px] font-bold tracking-[1px] text-white">FIXLY</Link>
            <p className="mt-2 text-base">Home repairs, made simple.</p>
            <p className="mt-3 flex items-start gap-2">
              <svg aria-hidden="true" className="mt-0.5 shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
                <circle cx="12" cy="10" r="2.5" />
              </svg>
              Islamabad &amp; Rawalpindi, Pakistan
            </p>
          </div>
          {customer ? <>
            <nav aria-labelledby="footer-services">
              <h2 id="footer-services">My services</h2>
              <Link to={ROUTES.dashboard + '#services'}>Explore services</Link>
              <Link to={ROUTES.requests}>My Requests</Link>
              <Link to={ROUTES.customerBookings}>My Bookings</Link>
            </nav>
            <nav aria-labelledby="footer-account">
              <h2 id="footer-account">My account</h2>
              <Link to={ROUTES.profile}>Profile</Link>
              <Link to={ROUTES.history}>Repair history</Link>
              <Link to={ROUTES.customerWarranties}>Warranties</Link>
            </nav>
          </> : <>
            <nav aria-labelledby="footer-customers">
              <h2 id="footer-customers">For customers</h2>
              <a href="/#services">Explore services</a>
              <Link to={ROUTES.how}>How Fixly works</Link>
              <Link to={ROUTES.login}>Customer sign in</Link>
            </nav>
            <nav aria-labelledby="footer-providers">
              <h2 id="footer-providers">For providers</h2>
              <Link to={ROUTES.providerSignup}>Become a provider</Link>
              <Link to={ROUTES.providerLogin}>Provider sign in</Link>
            </nav>
          </>}
          <nav aria-labelledby="footer-legal">
            <h2 id="footer-legal">Legal</h2>
            <Link to={ROUTES.privacy}>Privacy Policy</Link>
            <Link to={ROUTES.terms}>Terms &amp; Conditions</Link>
          </nav>
        </div>
        <p className="mt-6 border-t border-white/20 py-5 text-sm">© {new Date().getFullYear()} Fixly</p>
      </div>
    </footer>
  );
}

export function AccountFooter() {
  return (
    <footer className="border-t border-line bg-white text-[15px] text-muted [&_a:hover]:underline">
      <div className="mx-auto max-w-[1240px] px-4 py-7 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div>
            <Link to={ROUTES.home} className="text-[22px] font-bold tracking-[1px] text-navy">FIXLY</Link>
            <p>Home repairs and cleaning in Islamabad and Rawalpindi.</p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 font-semibold text-navy [&_a]:py-3">
            <a href="/#services">Services</a>
            <Link to={ROUTES.how}>How Fixly works</Link>
            <Link to={ROUTES.providerSignup}>Become a Provider</Link>
          </nav>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 border-t border-line pt-3 text-sm [&_a]:py-3">
          <span className="mr-auto">© Fixly · Pakistan</span>
          <Link to={ROUTES.privacy}>Privacy Policy</Link>
          <Link to={ROUTES.terms}>Terms &amp; Conditions</Link>
        </div>
      </div>
    </footer>
  );
}
