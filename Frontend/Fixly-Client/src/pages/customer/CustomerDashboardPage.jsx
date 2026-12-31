import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { useEffect, useState } from 'react';
import { generatePath, Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { getServiceCategories } from '../../api/repairRequestApi.js';
import { approvedServiceCategories } from '../../utils/serviceCategories.js';
import { latestActiveRequest, loadAllMyRepairRequests, loadAllMyRepairRequestOffers, isUnbookedBiddingRequest, requestError, requestPresentation } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { listBookings } from '../../api/bookingApi.js';
import { isProviderRequestId } from '../../api/providerRequestApi.js';

const bookings = { isBooking: true, heading: 'Active booking', action: 'View booking', to: ROUTES.customerBookings };

async function dashboardSummary(requests, signal) {
  // The request API returns drafts in descending creation order.
  const current = latestActiveRequest(requests) ?? requests.find(item => item.status === 'DRAFT' && isProviderRequestId(item.id));
  if (!current) return null;
  const request = requestPresentation(current);
  if (current.status === 'DRAFT') {
    return { ...request, heading: 'Unfinished request', action: 'Continue request', to: ROUTES.createRepairRequest + '?draft=' + current.id };
  }

  const booked = ['CONFIRMED', 'IN_PROGRESS'].includes(current.status);
  const fallback = booked || current.hasAcceptedBidOrBooking
    ? { ...request, ...bookings, statusLabel: booked ? request.statusLabel : 'Booked' }
    : { ...request, heading: 'Active request', action: 'View request', to: ROUTES.requests, state: { requestId: current.id } };
  try {
    if (booked) {
      // Keep this lookup bounded. My Bookings remains available for older matches.
      const { bookings: rows } = await listBookings('customer', { page: 1, status: current.status, signal });
      const job = rows.find(row => row.requestId === current.id && row.status === current.status);
      if (!job) return fallback;
      const arrived = job.journeyStage === 'ARRIVED' && job.status === 'CONFIRMED';
      const travelling = job.journeyStage === 'ON_THE_WAY';
      const tracking = arrived || travelling || job.status === 'IN_PROGRESS';
      return {
        ...fallback,
        statusLabel: arrived ? 'Provider arrived' : travelling ? 'On the way' : job.serviceOutcome ? 'Outcome reported' : request.statusLabel,
        action: arrived || job.serviceOutcome ? 'Review booking' : tracking ? 'Track booking' : 'View booking',
        to: generatePath(tracking ? ROUTES.customerBookingTracking : ROUTES.customerBookingDetail, { bookingId: job.id }),
      };
    }
    if (isUnbookedBiddingRequest(current) && current.bidCount > 0) {
      const { request: context, offers } = await loadAllMyRepairRequestOffers(current.id, signal);
      if (context.hasJob || offers.some(offer => offer.status === 'ACCEPTED')) {
        return { ...request, ...bookings, statusLabel: 'Booked' };
      }
      if (context.biddingDeadline && (context.status === current.status ||
          (current.isEmergency && ['OPEN', 'BIDDING_CLOSED'].includes(context.status))) &&
          offers.some(offer => offer.status === 'PENDING')) {
        return { ...fallback, action: 'View offers' };
      }
    }
  } catch (error) {
    // Optional details may be unavailable while the request itself is still accessible.
    if (signal.aborted || error.response?.status === 401) throw error;
  }
  return fallback;
}

export default function CustomerDashboardPage() {
  const navigate = useNavigate();
  const user = useSelector(selectCurrentUser);
  const dispatch = useDispatch();
  const [requestAttempt, setRequestAttempt] = useState(0);
  const [activeRequestState, setActiveRequestState] = useState({ ownerId: null, request: null, loaded: false, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id) return () => controller.abort();
    loadAllMyRepairRequests(controller.signal).then(requests => dashboardSummary(requests, controller.signal)).then(request => {
      if (!controller.signal.aborted) setActiveRequestState({ ownerId: user.id, request, loaded: true, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setActiveRequestState({ ownerId: user.id, request: null, loaded: true, error: requestError(error) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, dispatch, requestAttempt]);
  const loadingRequest = !activeRequestState.loaded || activeRequestState.ownerId !== user?.id;
  const activeRequest = !loadingRequest ? activeRequestState.request : null;
  const activeRequestError = !loadingRequest ? activeRequestState.error : '';
  const { state } = useLocation();
  const [searchQuery, setSearchQuery] = useState(state?.serviceSearch ?? '');
  const [services, setServices] = useState([]);
  const [loadingServices, setLoadingServices] = useState(true);
  const [servicesError, setServicesError] = useState('');
  const [serviceAttempt, setServiceAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getServiceCategories().then(result => {
      if (!Array.isArray(result.categories)) throw new Error('Invalid categories');
      if (active) setServices(approvedServiceCategories(result.categories));
    }).catch(() => {
      if (active) setServicesError('Unable to load services. Please try again.');
    }).finally(() => { if (active) setLoadingServices(false); });
    return () => { active = false; };
  }, [serviceAttempt]);


  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  };

  const displayName = user?.fullName?.trim().split(/\s+/)[0] || 'Customer';

  const query = searchQuery.trim().toLowerCase();
  const filteredServices = services.filter((svc) =>
    svc.name.toLowerCase().includes(query) ||
    (svc.description || '').toLowerCase().includes(query)
  );

  const request = activeRequest;
  const searching = Boolean(query);
  const submitted = Date.parse(request?.submittedAt);
  return (
    <div className="space-y-8 [overflow-wrap:anywhere]">
      <section>
        <p className="font-medium text-muted">{getGreeting()}, {displayName}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-navy sm:text-4xl">What do you need help with?</h1>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg border border-line bg-white px-4 text-muted focus-within:ring-2 focus-within:ring-brand">
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
            <input type="search" aria-label="Search services" aria-controls="services" placeholder="Search services"
              value={searchQuery} onChange={event => setSearchQuery(event.target.value)}
              className="min-w-0 flex-1 text-base text-ink outline-none placeholder:text-muted" />
          </label>
          <Link to={ROUTES.createRepairRequest} state={{ serviceSearch: searchQuery }} className="flex min-h-12 items-center justify-center rounded-lg bg-brand px-6 font-semibold text-white hover:bg-navy">Get a service</Link>
        </div>
      </section>

      {!searching && (loadingRequest || activeRequestError || request) && (
        <section aria-labelledby="active-title">
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <h2 id="active-title" className="text-xl font-semibold text-navy">{request?.heading || 'Active request'}</h2>
            {request && <Link className={textAction} to={request.isBooking ? ROUTES.customerBookings : ROUTES.requests}>
              {request.isBooking ? 'View all bookings' : 'View all requests'}
            </Link>}
          </div>
          {loadingRequest ? <p role="status" className="mt-3 text-muted">Loading requests...</p>
            : activeRequestError ? <div role="alert" className="mt-3 text-danger">{activeRequestError}
              <button type="button" className={textAction} onClick={() => {
                setActiveRequestState({ loaded: false });
                setRequestAttempt(value => value + 1);
              }}>Retry</button>
            </div>
            : <div className="mt-2 flex flex-wrap items-center gap-4 rounded-xl bg-white p-4 sm:p-5">
              <ServicePhoto name={request.service} />
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-navy">{request.service}</h3>
                <p className="text-sm text-muted">{request.statusLabel}
                  {request.to === ROUTES.requests && Number.isFinite(submitted) &&
                    <time dateTime={request.submittedAt}> · Submitted {new Date(submitted).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>}
                </p>
              </div>
              <Link to={request.to} state={request.state}
                className="flex min-h-11 w-full items-center justify-center rounded-lg border border-line px-5 text-sm font-semibold text-navy hover:bg-page sm:w-auto">
                {request.action}
              </Link>
            </div>}
        </section>
      )}

      <section id="services">
        <h2 className="mb-5 text-xl font-semibold tracking-tight text-navy sm:text-2xl">{searching ? 'Search results' : 'Explore services'}</h2>
        {loadingServices && <p role="status">Loading services...</p>}
        {servicesError && <div role="alert" className="text-danger">{servicesError} <button type="button" className={textAction} onClick={() => {
          setServicesError('');
          setLoadingServices(true);
          setServiceAttempt(value => value + 1);
        }}>Try again</button></div>}
        {!loadingServices && !servicesError && (
          <p role="status" className={filteredServices.length ? 'sr-only' : 'rounded-xl bg-white p-5 text-muted'}>
            {filteredServices.length ? `${filteredServices.length} services available` : searching ? 'No matching services. Try another name or keyword.' : 'No services available.'}
          </p>
        )}
        <div className="grid gap-x-3 gap-y-5 min-[360px]:grid-cols-2 sm:gap-6 md:grid-cols-4">
          {filteredServices.map(service => (
            <button type="button" key={service.id}
              onClick={() => navigate(`${ROUTES.createRepairRequest}?categoryId=${encodeURIComponent(service.id)}`, { state: { serviceSearch: searchQuery } })}
              className="group flex min-w-0 cursor-pointer flex-col rounded-xl text-left font-semibold leading-snug text-navy hover:text-brand focus-visible:outline-offset-4 lg:text-lg [&_img]:aspect-[5/3]">
              <ServicePhoto name={service.name} size="tile" />
              <span className="mt-3 flex w-full items-start justify-between gap-1 group-hover:underline underline-offset-4">
                {service.name}
                <svg aria-hidden="true" className="shrink-0 lg:mt-0.5" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 12h16m-7-7 7 7-7 7" />
                </svg>
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

const textAction = 'flex min-h-11 items-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand';
