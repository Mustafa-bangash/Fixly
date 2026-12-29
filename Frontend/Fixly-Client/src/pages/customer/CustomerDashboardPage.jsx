import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { getServiceCategories } from '../../api/repairRequestApi.js';
import { approvedServiceCategories } from '../../utils/serviceCategories.js';
import { latestActiveRequest, loadAllMyRepairRequests, requestDate, requestError, requestPresentation } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

export default function CustomerDashboardPage() {
  const navigate = useNavigate();
  const user = useSelector(selectCurrentUser);
  const dispatch = useDispatch();
  const [requestAttempt, setRequestAttempt] = useState(0);
  const [activeRequestState, setActiveRequestState] = useState({ ownerId: null, request: null, loaded: false, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id) return () => controller.abort();
    loadAllMyRepairRequests(controller.signal).then(requests => {
      if (!controller.signal.aborted) setActiveRequestState({ ownerId: user.id, request: latestActiveRequest(requests), loaded: true, error: '' });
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
  const [searchQuery, setSearchQuery] = useState('');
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

  const displayName = user?.fullName || 'Customer';

  const filteredServices = services.filter((svc) =>
    svc.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (svc.description || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const request = requestPresentation(activeRequest);
  const searching = Boolean(searchQuery);
  return (
    <div className="grid gap-6 [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1fr)_324px] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_360px]">
      <section className="relative isolate overflow-hidden rounded-2xl bg-navy p-5 text-white sm:p-8 lg:col-span-2 lg:px-10">
        <svg aria-hidden="true" viewBox="0 0 360 250" className="absolute right-4 bottom-0 -z-10 hidden w-[31%] lg:block">
          <circle cx="190" cy="148" r="138" className="fill-brand/25" />
          <g stroke="currentColor" strokeWidth="2" strokeLinejoin="round" fill="none" className="text-brand-light/70">
            <path d="M16 218h330M76 218V113l72-62 72 62v105M61 113l87-76 87 76M167 52h78l58 61h-72m60 0v105M99 80V43h21v19" />
            <path d="M127 218v-58h42v58M158 188h5M233 144h44v45h-44zM255 144v45m-22-23h44M126 96h44v38h-44zM148 96v38m-22-19h44" />
            <path d="M42 218v-57m0 37c-37 0-10-78 0-78s37 78 0 78ZM319 218v-37m0 23c-30 0-8-58 0-58s30 58 0 58Z" />
          </g>
        </svg>
        <div className="lg:w-2/3">
          <p className="text-sm font-semibold text-brand-light">{getGreeting()}, {displayName}</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-4xl">What do you need help with?</h1>
          <p className="mt-2 text-sm leading-6 text-brand-light sm:text-base">Find a service, describe the job and compare provider offers.</p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:gap-1 sm:rounded-xl sm:bg-white sm:p-1.5">
            <label className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg bg-white px-3 text-muted focus-within:ring-2 focus-within:ring-brand">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
              <input type="search" aria-label="Search services" aria-controls="services" placeholder="Search services"
                value={searchQuery} onChange={event => setSearchQuery(event.target.value)}
                className="min-w-0 flex-1 text-base text-ink outline-none placeholder:text-muted" />
            </label>
            <Link to={ROUTES.createRepairRequest} className="flex min-h-12 items-center justify-center rounded-lg bg-brand px-5 font-semibold text-white hover:bg-navy hover:ring-1 hover:ring-white focus-visible:ring-2 focus-visible:ring-white">Get a Service</Link>
          </div>
        </div>
      </section>

      <section id="services" className="min-w-0 lg:col-start-1 lg:row-span-2 lg:row-start-2">
        <h2 className="mb-4 text-xl font-bold text-navy">Available Services</h2>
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
        <div className="grid gap-3 sm:grid-cols-2">
          {filteredServices.map(service => (
            <button type="button" key={service.id}
              onClick={() => navigate(`${ROUTES.createRepairRequest}?categoryId=${encodeURIComponent(service.id)}`)}
              className="group flex items-start gap-3 rounded-2xl border border-line bg-white p-3 text-left shadow-2xs hover:border-brand hover:shadow-sm">
              <ServicePhoto name={service.name} size="card" />
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-navy group-hover:text-brand">{service.name}</span>
                <span className="mt-1 block text-sm leading-relaxed text-muted">{service.description || 'Tell us what needs repairing.'}</span>
              </span>
              <svg aria-hidden="true" className="mt-1 text-brand" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 2 6 6-6 6" /></svg>
            </button>
          ))}
        </div>
        <Link to={ROUTES.emergency} className="mt-4 flex min-h-12 items-center justify-between rounded-xl border border-danger/30 bg-white px-4 text-sm font-bold text-danger hover:underline">Get Emergency Help <span aria-hidden="true">→</span></Link>
      </section>

      <section aria-labelledby="active-title" className={`self-start rounded-2xl border border-line bg-white p-5 shadow-sm lg:col-start-2 lg:row-start-2 ${searching ? '' : 'row-start-2'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
          <h2 id="active-title" className="text-lg font-bold text-navy">Active Request</h2>
          {request && <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">{request.statusLabel}</span>}
        </div>
        {loadingRequest ? <p role="status" className="mt-4 text-muted">Loading requests...</p>
          : activeRequestError ? <div role="alert" className="mt-4 text-danger">{activeRequestError}
            <button type="button" className={textAction} onClick={() => {
              setActiveRequestState({ loaded: false });
              setRequestAttempt(value => value + 1);
            }}>Retry</button>
          </div>
          : !request ? <div className="mt-4 text-muted">No active requests.
            <Link className={textAction} to={ROUTES.createRepairRequest}>Request a service →</Link>
          </div>
          : <>
            <div className="my-5 flex items-start gap-3">
              <ServicePhoto name={request.service} />
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-navy">{request.service}</h3>
                {request.submittedAt && <p className="mt-1 text-sm text-muted">Submitted: {requestDate(request.submittedAt)}</p>}
                <p className="mt-2 text-sm font-semibold text-brand">{request.bidCount} {request.bidCount === 1 ? 'bid' : 'bids'} received</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-center text-sm font-semibold">
              <Link to={ROUTES.requests} state={{ requestId: request.id }} className="flex-1 rounded-lg bg-brand px-4 py-3 text-white hover:bg-navy">
                {request.bidCount ? 'View Offers' : 'View Request'}
              </Link>
              <Link to={ROUTES.messages} className="rounded-lg border border-line px-5 py-3 text-navy hover:bg-page">Chat</Link>
            </div>
          </>}
      </section>

      <aside className="self-start space-y-5 text-sm leading-relaxed text-muted lg:col-start-2 lg:row-start-3">
        <section className="rounded-2xl bg-brand-light p-5">
          <h2 className="mb-2 font-bold text-navy">General maintenance tip</h2>
          <p>When planning a deep clean, list the rooms and surfaces that need extra attention.</p>
          {services.some(service => service.name === 'Deep House Cleaning') &&
            <Link to={`${ROUTES.createRepairRequest}?service=${encodeURIComponent('Deep House Cleaning')}`} className={textAction}>Plan a deep house clean →</Link>}
        </section>
        <section className="px-5">
          <h2 className="mb-2 font-bold text-navy">Why Fixly?</h2>
          <p>Compare prices and warranty terms, message providers and keep track of your bookings in one place.</p>
        </section>
      </aside>
    </div>
  );
}

const textAction = 'flex min-h-11 items-center font-semibold text-brand hover:underline';
