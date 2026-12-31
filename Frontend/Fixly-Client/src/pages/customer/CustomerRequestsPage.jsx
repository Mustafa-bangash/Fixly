import CustomerBack from '../../components/common/CustomerBack.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import ProviderReviewList from '../../components/reviews/ProviderReviewList.jsx';
import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { getBooking, listBookings } from '../../api/bookingApi.js';
import { getMyRepairRequestOffers, acceptRepairRequestOffer, cancelRepairRequest, getMyRepairRequest } from '../../api/repairRequestApi.js';
import { formatDecimalPrice, groupCustomerRequests, isUnbookedBiddingRequest, loadAllMyRepairRequestOffers, offerPresentation, offersError, loadAllMyRepairRequests, requestError, requestPresentation, validRequest, providerScoreText, sortCustomerOffers } from '../../utils/customerRequests.js';
import { generatePath, Link, useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

const offerStatusLabels = { PENDING: 'Pending', ACCEPTED: 'Accepted', REJECTED: 'Not selected' };

function renderRequestDetails(request, booked = false) {
  const location = [request.detailedAddress, request.serviceArea].filter(Boolean).join(', ');
  const counts = [[request.photoCount, 'photo'], [request.videoCount, 'video']]
    .filter(([count]) => count > 0).map(([count, type]) => `${count} ${type}${count === 1 ? '' : 's'}`).join(' · ');
  return (
    <aside className="min-w-0 space-y-4 rounded-xl border border-line bg-white p-4 text-sm leading-relaxed sm:p-5">
      <h2 className="text-lg font-bold text-navy">Request details</h2>
      <div>
        <h3 className="mb-1 font-semibold text-navy">Problem</h3>
        <p className="whitespace-pre-wrap">{request.problem}</p>
      </div>
      {(location || request.landmark) && <div>
        <h3 className="mb-1 font-semibold text-navy">Service location</h3>
        <p>{location}</p>
        {request.landmark && <p className="text-muted">Near {request.landmark}</p>}
      </div>}
      {request.media.length > 0 && <div>
        <h3 className="mb-2 font-semibold text-navy">{counts}</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
          {request.media.map((media, index) => {
            const video = media.mediaType === 'VIDEO';
            const label = video ? 'Video' : 'Photo';
            if (!/^https:\/\//i.test(media.fileUrl)) return <span key={media.id}>{label} unavailable</span>;
            return (
              <a key={media.id} href={media.fileUrl} target="_blank" rel="noopener noreferrer"
                aria-label={`Open ${label.toLowerCase()} (attachment ${index + 1}, new tab)`}
                className="relative grid aspect-video place-items-center overflow-hidden rounded-lg bg-page hover:ring-2 hover:ring-brand">
                {video ? <>
                  <video muted playsInline preload="metadata" aria-hidden="true" src={media.fileUrl} className="absolute size-full object-contain" />
                  <span className="z-10 rounded-full bg-navy/90 px-3 py-1 text-xs font-semibold text-white">▶ Video</span>
                </> : <img loading="lazy" referrerPolicy="no-referrer" src={media.fileUrl} alt="Repair photo" className="absolute size-full object-contain" />}
              </a>
            );
          })}
        </div>
      </div>}
      {!booked && <p className="border-t border-line pt-3 text-muted">Before booking, providers see your general area, not your exact service address.</p>}
    </aside>
  );
}

function renderEmptyOffers(request) {
  const waiting = request.statusLabel === 'Open';
  const title = waiting ? 'Waiting for offers' : ({
    Cancelled: 'Request cancelled',
    Completed: 'Request completed',
    Expired: 'Request expired',
    'Bidding Closed': 'Bidding closed',
  })[request.statusLabel] || 'No offers';
  return (
    <div role="status" className="px-3 py-8 text-center sm:py-12">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"
        className="mx-auto mb-3 size-12 rounded-full bg-navy-light p-3 text-navy">
        <path d="M3 13 7 5h10l4 8v6H3zM3 13h5l2 3h4l2-3h5" />
      </svg>
      <h3 className="text-lg font-bold text-navy">{title}</h3>
      <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted">
        {waiting ? 'Eligible providers can review your request and send offers.' : 'No offers are available for this request.'}
      </p>
    </div>
  );
}

function SelectedProviderBadge() {
  return (
    <span className="inline-flex w-fit items-center gap-2 rounded-lg bg-emerald-100 px-3 py-1.5 text-sm font-bold text-emerald-900">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 2.5 2.5L16 9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Selected provider
    </span>
  );
}

const detailPanel = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';

function renderOfferTerms(offer, detail = false) {
  return (
    <dl className={`grid gap-4 rounded-xl bg-page p-4 text-sm text-muted [&_dd]:mt-1 [&_dd]:leading-7 [&_dd]:text-navy ${detail ? 'sm:grid-cols-3 lg:grid-cols-1' : 'sm:grid-cols-3'}`}>
      <div>
        <dt>Quoted price</dt>
        <dd className={`font-bold tabular-nums ${detail ? 'text-2xl' : 'text-xl'}`}>PKR {offer.displayPrice}</dd>
      </div>
      <div>
        <dt>Estimated arrival</dt>
        <dd className="text-base font-semibold">{offer.etaLabel}
          {offer.hasEta && <span className="block text-xs font-normal leading-5 text-muted">Provider estimate only. Arrival time may vary.</span>}
        </dd>
      </div>
      <div>
        <dt>Warranty</dt>
        <dd className="text-base font-semibold">{offer.warrantyLabel}</dd>
      </div>
    </dl>
  );
}

function renderOfferSummary(offer, service, { returnState, booked = false, detail = false, confirmation = false, selected = false, cancelled = false } = {}) {
  const Heading = confirmation ? 'p' : detail ? 'h2' : 'h3';
  const card = !detail && !confirmation;
  const score = providerScoreText(offer.performance, {
    label: 'Provider score', newProvider: 'New provider', unavailable: null,
  });
  const showStatus = !booked && !confirmation && !selected && (cancelled || offer.status !== 'PENDING');
  const status = cancelled && offer.status === 'PENDING' ? 'Pending at cancellation' : offerStatusLabels[offer.status];
  return (
    <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <div className="flex items-start gap-3">
        <div aria-hidden="true" className="relative grid size-12 shrink-0 place-items-center rounded-full bg-navy text-lg font-bold text-white">
          {offer.name.split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join('').toUpperCase()}
          {offer.profilePhotoUrl && <img key={offer.profilePhotoUrl} src={offer.profilePhotoUrl} alt="" loading="lazy"
            referrerPolicy="no-referrer" className="absolute inset-0 size-12 rounded-full object-cover"
            onError={event => { event.currentTarget.style.display = 'none'; }} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Heading className={detail ? 'text-xl font-bold text-navy' : 'text-lg font-bold text-navy'}>{offer.name}</Heading>
            {!booked && offer.isVerified && <span className="text-sm font-semibold text-brand">✓ Fixly verified</span>}
            {selected && <SelectedProviderBadge />}
          </div>
          <p className="mt-1 text-sm text-muted">{service}{showStatus && <> · {status}</>}</p>
        </div>
        {card && (
          <details className="relative shrink-0" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={event => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary').focus();
            }
          }}>
            <summary aria-label={`More actions for ${offer.name}`}
              className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
              <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
            </summary>
            <div className="absolute right-0 z-10 w-56 max-w-[calc(100vw-5rem)] rounded-lg border border-line bg-white p-1 shadow-md [&_a]:flex [&_a]:min-h-11 [&_a]:rounded-md [&_a]:px-3 [&_a]:text-navy [&_a:hover]:bg-page">
              <ComplaintLink returnState={returnState} role="customer" type="BID" id={offer.id} />
            </div>
          </details>
        )}
      </div>
      {!booked && !confirmation && (
        <div className="space-y-1 text-sm text-muted">
          <p className="flex flex-wrap gap-x-3 gap-y-1">
            {(!detail || typeof offer.rating === 'number') && <span className="font-semibold text-ink">{typeof offer.rating === 'number'
              ? `★ ${offer.rating.toLocaleString(undefined, { maximumFractionDigits: 2 })} · ${offer.reviewsCount} ${offer.reviewsCount === 1 ? 'review' : 'reviews'}`
              : offer.rating}</span>}
            <span>{offer.jobsCompleted} {offer.jobsCompleted === 1 ? 'job' : 'jobs'} completed</span>
            {score && <span>{score}</span>}
          </p>
          {detail && offer.trade && <p className="pt-2"><span className="font-semibold text-navy">Approved skills</span> · {offer.trade}</p>}
        </div>
      )}
      {!booked && !detail && renderOfferTerms(offer)}
    </div>
  );
}

const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-navy';
const outlined = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-navy/40 px-4 text-sm font-semibold text-navy hover:bg-page';
const secondary = 'inline-flex min-h-11 items-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand';
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const deadlineDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

function listingDate(value, format = shortDate) {
  return Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) : '';
}

// Only look up pending offers for expired cards near the viewport. The full
// comparison and final provider eligibility checks stay in the existing flow.
function ExpiredAction({ request, onOpen }) {
  const button = useRef(null);
  const [pending, setPending] = useState(false);
  const { id, status, isEmergency } = request;
  useEffect(() => {
    const controller = new AbortController();
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      getMyRepairRequestOffers(id, { status: 'PENDING', limit: 1, signal: controller.signal })
        .then(({ request: context, offers }) => {
          if (controller.signal.aborted) return;
          setPending(context?.id === id && context.hasJob === false && context.selectedBidId === null &&
            Boolean(context.biddingDeadline) && (context.status === status ||
              (isEmergency && ['OPEN', 'BIDDING_CLOSED'].includes(context.status))) &&
            offers?.[0]?.status === 'PENDING');
        })
        .catch(() => { /* View request still opens the full offer list and its retry control. */ });
    }, { rootMargin: '200px' });
    observer.observe(button.current);
    return () => { observer.disconnect(); controller.abort(); };
  }, [id, status, isEmergency]);
  return <button type="button" ref={button} className={(pending ? primary : outlined) + " max-[360px]:px-2"} onClick={onOpen}>
    {pending ? 'Compare offers' : 'View request'}
  </button>;
}

function useBookingLinks(list, enabled) {
  const [matches, setMatches] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function resolveBookings(status) {
      const ids = new Set(list.requests.filter(row => row.status === status).map(row => row.id));
      for (let page = 1; ids.size && !controller.signal.aborted; page++) {
        const result = await listBookings('customer', { page, status, signal: controller.signal });
        if (controller.signal.aborted) return;
        const found = result.bookings.filter(job => job.status === status && ids.delete(job.requestId));
        if (found.length) setMatches(previous => {
          const links = new Map(previous?.list === list ? previous.links : []);
          for (const job of found) links.set(job.requestId, generatePath(ROUTES.customerBookingDetail, { bookingId: job.id }));
          return { list, links };
        });
        if (page >= result.pagination.totalPages) break;
      }
    }
    for (const status of ['CONFIRMED', 'IN_PROGRESS']) {
      resolveBookings(status).catch(() => { /* Fall back to the authenticated booking list. */ });
    }
    return () => controller.abort();
  }, [list, enabled]);
  return enabled && matches?.list === list ? matches.links : null;
}

// Acceptance returns the job ID. A reloaded request only identifies the accepted bid.
function useConfirmedBooking(ownerId, requestId, jobId, bidId, attempt) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!ownerId || !requestId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const scope = { ownerId, requestId, jobId, bidId, attempt };
    async function findBooking() {
      if (jobId) return getBooking('customer', jobId, signal);
      for (let page = 1; !signal.aborted; page++) {
        const data = await listBookings('customer', { status: 'CONFIRMED', page, signal });
        const match = data.bookings.find(job => job.requestId === requestId);
        if (match || page >= data.pagination.totalPages) return match;
      }
    }
    findBooking().then(job => {
      if (signal.aborted) return;
      if (job?.status !== 'CONFIRMED' || job.requestId !== requestId || !job.acceptedBidId ||
          (bidId && job.acceptedBidId !== bidId)) throw new Error('Booking unavailable');
      setResult({ ...scope, job });
    }).catch(() => {
      if (!signal.aborted) setResult({ ...scope, failed: true });
    });
    return () => controller.abort();
  }, [ownerId, requestId, jobId, bidId, attempt]);
  return result?.ownerId === ownerId && result?.requestId === requestId && result?.jobId === jobId &&
    result?.bidId === bidId && result?.attempt === attempt ? result : null;
}

function committedWarranty(warranty) {
  if (warranty?.status === 'NOT_OFFERED') return 'No warranty';
  const days = warranty?.durationDays;
  if (warranty?.coverage !== 'WORKMANSHIP_ONLY' || !Number.isSafeInteger(days) || days <= 0) return null;
  return `${days} ${days === 1 ? 'day' : 'days'} · Workmanship only`;
}

export default function CustomerRequestsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const initialRequestId = new URLSearchParams(location.search).get('request') ||
    (typeof location.state?.requestId === 'string' && location.state.requestId ? location.state.requestId : null);
  const user = useSelector(selectCurrentUser);
  const dispatch = useDispatch();
  const [list, setList] = useState({ ownerId: null, requests: [], loading: true, error: '' });
  const [listAttempt, setListAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState(initialRequestId);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [detail, setDetail] = useState({ ownerId: null, id: null, request: null, loading: true, error: '' });

  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id) return () => controller.abort();
    loadAllMyRepairRequests(controller.signal).then(requests => {
      if (!controller.signal.aborted) setList({ ownerId: user.id, attempt: listAttempt, requests, loading: false, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setList({ ownerId: user.id, attempt: listAttempt, requests: [], loading: false, error: requestError(error) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, listAttempt, dispatch]);

  useEffect(() => {
    const controller = new AbortController();
    if (!selectedId || !user?.id) return () => controller.abort();
    getMyRepairRequest(selectedId, controller.signal).then(result => {
      if (!validRequest(result?.request) || result.request.id !== selectedId || !Array.isArray(result.request.media) || !result.request.media.every(media => media && typeof media.id === 'string' && ['PHOTO', 'VIDEO'].includes(media.mediaType) && typeof media.fileUrl === 'string')) throw new Error('Invalid request details');
      if (!controller.signal.aborted) setDetail({ ownerId: user.id, id: selectedId, attempt: detailAttempt, request: result.request, loading: false, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setDetail({ ownerId: user.id, id: selectedId, attempt: detailAttempt, request: null, loading: false, error: requestError(error, true) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, selectedId, detailAttempt, dispatch]);

  const listLoading = list.loading || list.ownerId !== user?.id || list.attempt !== listAttempt;
  const listError = !listLoading ? list.error : '';
  const detailMatches = detail.ownerId === user?.id && detail.id === selectedId && detail.attempt === detailAttempt;
  const detailError = detailMatches ? detail.error : '';
  const requests = !listLoading ? list.requests : [];
  const [deadlineTick, setDeadlineTick] = useState(0);
  useEffect(() => {
    if (listLoading) return;
    const now = Date.now();
    let nextDeadline = Infinity;
    for (const request of list.requests) {
      if (!isUnbookedBiddingRequest(request)) continue;
      const deadline = Date.parse(request.biddingDeadline);
      if (deadline > now && deadline < nextDeadline) nextDeadline = deadline;
    }
    if (!Number.isFinite(nextDeadline)) return;
    const timer = window.setTimeout(() => {
      setDeadlineTick(value => value + 1);
      if (list.requests.some(row => row.emergencyFeedback && Date.parse(row.biddingDeadline) === nextDeadline)) {
        setListAttempt(value => value + 1);
      }
    },
      Math.min(nextDeadline - now, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [listLoading, list.requests, deadlineTick]);
  useEffect(() => {
    const refresh = () => setDeadlineTick(value => value + 1);
    const refreshVisible = () => { if (!document.hidden) refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, []);
  const currentRequest = detailMatches ? requestPresentation(detail.request) : null;

  const [currentView, setCurrentView] = useState(initialRequestId ? 'offers' : 'list');
  const [routeRequestId, setRouteRequestId] = useState(initialRequestId);
  // Alerts can navigate between request queries while this route stays mounted.
  // Adjust before commit so a new alert never opens the previous request's offers.
  if (routeRequestId !== initialRequestId) {
    setRouteRequestId(initialRequestId);
    setSelectedId(initialRequestId);
    setCurrentView(initialRequestId ? 'offers' : 'list');
  }
  const restored = location.state?.requests;
  const [activeTab, setActiveTab] = useState(['expired', 'completed'].includes(restored?.activeTab) ? restored.activeTab : 'active');
  const [search, setSearch] = useState(restored?.search ?? '');
  const [statusFilter, setStatusFilter] = useState(restored?.statusFilter ?? '');
  const requestState = { requests: { activeTab, search, statusFilter } };
  const bookingLinks = useBookingLinks(list, currentView === 'list' && !listLoading && activeTab === 'active');
  const query = search.trim().toLowerCase();
  const matchesSearch = row => row.category.name.toLowerCase().includes(query) || row.description.toLowerCase().includes(query);
  const requestGroups = groupCustomerRequests(requests);
  const drafts = activeTab === 'active' ? requests.filter(row => row.status === 'DRAFT') : [];
  const statuses = [...new Set(requestGroups[activeTab].map(row => row.statusLabel))];
  if (drafts.length) statuses.unshift('Draft');
  const selectedStatus = statuses.includes(statusFilter) ? statusFilter : '';
  const filtering = Boolean(query || selectedStatus);
  const visibleDrafts = !selectedStatus || selectedStatus === 'Draft' ? drafts.filter(matchesSearch) : [];
  const visibleRequests = requestGroups[activeTab].filter(row => matchesSearch(row) && (!selectedStatus || row.statusLabel === selectedStatus));
  const requestTabs = [
    ['active', 'Active', 'No active requests.'],
    ['expired', 'Expired', 'No expired requests yet.'],
    ['completed', 'Completed / Closed', 'No completed or closed requests.'],
  ];

  // Selected request & provider state
  const [offersAttempt, setOffersAttempt] = useState(0);
  const [offersState, setOffersState] = useState(null);
  const [selectionTarget, setSelectionTarget] = useState(null);
  const [selectedOffer, setSelectedOffer] = useState(null);
  const [offerSort, setOfferSort] = useState({ requestId: initialRequestId, value: location.state?.offerSort ?? 'newest' });
  const sort = offerSort.requestId === selectedId ? offerSort.value : 'newest';
  const offerReturn = { ...requestState, requestId: selectedId, offerSort: sort };
  const offersOpen = currentView === 'offers' || currentView === 'offer_detail';
  useEffect(() => {
    const controller = new AbortController();
    if (!offersOpen || !selectedId || !user?.id) return () => controller.abort();
    loadAllMyRepairRequestOffers(selectedId, controller.signal).then(result => {
      if (!controller.signal.aborted) setOffersState({ ownerId: user.id, requestId: selectedId, attempt: offersAttempt, ...result, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setOffersState({ ownerId: user.id, requestId: selectedId, attempt: offersAttempt, offers: [], error: offersError(error) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => { controller.abort(); setOffersState(null); setSelectedOffer(null); };
  }, [offersOpen, selectedId, user?.id, offersAttempt, dispatch]);
  // Recheck the initial scan and expiry without interrupting an offer selection.
  useEffect(() => {
    if (currentView === 'list' && !listLoading && list.requests.some(row => row.emergencyFeedback === 'MATCHING')) {
      const timer = window.setTimeout(() => setListAttempt(value => value + 1), 5000);
      return () => window.clearTimeout(timer);
    }
    const row = detail.request;
    if ((selectionTarget?.ownerId === user?.id && selectionTarget?.requestId === selectedId) || currentView !== 'offers' || !detailMatches || row?.status !== 'OPEN' ||
        !['MATCHING', 'BIDDING', 'NO_INITIAL_MATCH'].includes(row.emergencyFeedback)) return;
    const remaining = Date.parse(row.biddingDeadline) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const wait = row.emergencyFeedback === 'MATCHING' ? 5000 : Math.max(5000, remaining + 1000);
    const timer = window.setTimeout(() => {
      setDetailAttempt(value => value + 1);
      setOffersAttempt(value => value + 1);
      setListAttempt(value => value + 1);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [currentView, listLoading, list.requests, detailMatches, detail.request, selectionTarget, user?.id, selectedId]);

  const offersMatch = Boolean(user?.id && offersState?.ownerId === user.id && offersState.requestId === selectedId && offersState.attempt === offersAttempt);
  const offersLoading = !offersMatch;
  const offersFailure = offersMatch ? offersState.error : '';
  const providers = offersMatch ? sortCustomerOffers(offersState.offers, sort).map(offerPresentation) : [];
  const selectedProvider = selectedOffer?.ownerId === user?.id && selectedOffer?.requestId === selectedId
    ? providers.find(provider => provider.id === selectedOffer.id) : null;
  const [selection, setSelection] = useState(null);
  const selectionInFlight = useRef(null);
  const selectionDialog = useRef(null);
  useEffect(() => () => {
    selectionInFlight.current?.abort();
    selectionInFlight.current = null;
  }, [user?.id, selectedId, offersOpen]);

  const selectionState = selection?.ownerId === user?.id && selection?.requestId === selectedId ? selection : null;
  const context = offersMatch && !offersFailure ? offersState.request : null;
  const accepted = selectionState?.confirmed;
  const bookedView = Boolean(offersOpen && (currentRequest?.status === 'CONFIRMED' ||
    (context?.status === 'CONFIRMED' && context.hasJob) ||
    (accepted && (!currentRequest || ['OPEN', 'BIDDING_CLOSED'].includes(currentRequest.status)))));
  const expectedBidId = context?.selectedBidId ?? accepted?.acceptedBid.id;
  const loadCommitment = bookedView && (accepted || !offersLoading);
  const bookingRead = useConfirmedBooking(user?.id, loadCommitment ? selectedId : null, accepted?.job.id, expectedBidId, detailAttempt);
  const job = bookingRead?.job;
  const bookingId = job?.id ?? accepted?.job.id;
  const warranty = committedWarranty(job?.warranty);
  const confirmed = Boolean(bookedView && (job || accepted ||
    (context?.hasJob && context.status === 'CONFIRMED' && context.selectedBidId)));
  const winningBidId = expectedBidId ?? job?.acceptedBidId;
  const winningOffer = providers.find(offer => offer.id === winningBidId && offer.status === 'ACCEPTED');
  const otherOffers = bookedView && winningBidId ? providers.filter(offer => offer.id !== winningBidId) : [];
  const confirmedName = winningOffer?.name || accepted?.name;
  const isSelectedOffer = Boolean(winningOffer && selectedProvider?.id === winningOffer.id);
  const selecting = selectionState?.pending === true;
  const submittedDate = listingDate(currentRequest?.submittedAt);
  const deadline = ['OPEN', 'BIDDING_CLOSED', 'EXPIRED'].includes(currentRequest?.status)
    ? listingDate(currentRequest.biddingDeadline, deadlineDate) : '';
  const selectionAllowed = Boolean(!bookedView && offersOpen && currentRequest &&
    ['OPEN', 'BIDDING_CLOSED'].includes(currentRequest.status) &&
    (context?.status === currentRequest.status || (currentRequest.urgent && ['OPEN', 'BIDDING_CLOSED'].includes(context?.status))) && context.biddingDeadline && !context.hasJob &&
    !providers.some(provider => provider.status === 'ACCEPTED') &&
    !selectionState?.confirmed && !selecting);
  const canChoose = provider => selectionAllowed && provider?.status === 'PENDING';
  const canChooseProvider = canChoose(selectedProvider);

  function viewOffer(provider) {
    setSelectedOffer({ ownerId: user.id, requestId: selectedId, id: provider.id, service: currentRequest.service });
    setCurrentView('offer_detail');
  }

  function beginSelection(provider) {
    if (!canChoose(provider) || selectionInFlight.current) return;
    const scope = { ownerId: user.id, requestId: selectedId, service: currentRequest.service };
    setSelectedOffer({ ...scope, id: provider.id });
    setSelection(null);
    setSelectionTarget({ ...scope, bidId: provider.id, name: provider.name });
  }

  const showSelectionDialog = Boolean(offersOpen && selectionTarget && selectionTarget.ownerId === user?.id &&
    selectionTarget.requestId === selectedId && selectionTarget.bidId === selectedProvider?.id);
  useEffect(() => {
    const dialog = selectionDialog.current;
    if (!showSelectionDialog || !dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    dialog.querySelector('button')?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, [showSelectionDialog]);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancellation, setCancellation] = useState(null);
  const cancellationInFlight = useRef(null);
  useEffect(() => () => {
    cancellationInFlight.current?.abort();
    cancellationInFlight.current = null;
  }, [user?.id]);
  const showCancelModal = Boolean(cancelTarget && cancelTarget.ownerId === user?.id && currentView === 'list');
  const cancelState = cancellation?.ownerId === user?.id ? cancellation : null;
  const cancelling = cancelState?.pending === true;
  const cancelled = currentRequest?.status === 'CANCELLED';

  function openOffers(requestId) {
    setSelectedId(requestId);
    setDetailAttempt(value => value + 1);
    setOffersAttempt(value => value + 1);
    setCurrentView('offers');
    navigate({ pathname: ROUTES.requests, search: `?${new URLSearchParams({ request: requestId })}` }, { replace: true, state: requestState });
  }

  function backToRequests() {
    setCurrentView('list');
    setSelectionTarget(null);
    navigate(ROUTES.requests, { replace: true });
  }

  function refreshSelectionReads() {
    setCurrentView('offers');
    setDetailAttempt(value => value + 1);
    setListAttempt(value => value + 1);
    setOffersAttempt(value => value + 1);
  }

  async function confirmSelection() {
    if (!showSelectionDialog || !canChooseProvider || selectionInFlight.current) return;
    const { ownerId, requestId, bidId, name } = selectionTarget;
    const scope = { ownerId, requestId };
    const controller = new AbortController();
    selectionInFlight.current = controller;
    setSelection({ ...scope, pending: true });
    try {
      const confirmed = await acceptRepairRequestOffer(requestId, bidId, controller.signal);
      if (controller.signal.aborted) return;
      setSelection({ ...scope, confirmed: { ...confirmed, name } });
      setSelectionTarget(null);
      refreshSelectionReads();
    } catch (error) {
      if (controller.signal.aborted) return;
      const { status, data } = error.response ?? {};
      let message = "We couldn't confirm the result. Check the refreshed request before trying again.";
      if (status === 400) message = 'This selection could not be submitted. Please review the offer and try again.';
      if (status === 401) {
        message = 'Your session has expired. Please sign in again.';
        dispatch(restoreSession());
      }
      if (status === 403) message = 'You do not have permission to select a provider for this request.';
      if (status === 404) message = 'This request or offer is no longer available.';
      if (status === 409) {
        message = data?.message === 'This provider is no longer eligible for this request.'
          ? 'This provider is no longer available for selection. Please choose another offer.'
          : 'This repair request is no longer available for that selection. Check the refreshed offers.';
      }
      setSelection({ ...scope, error: message });
      setSelectionTarget(null);
      if (status === 404 || status === 409 || !status || status >= 500) refreshSelectionReads();
    } finally {
      if (selectionInFlight.current === controller) selectionInFlight.current = null;
    }
  }

  async function confirmCancellation() {
    if (!showCancelModal || cancellationInFlight.current) return;
    const { id, ownerId } = cancelTarget;
    const controller = new AbortController();
    cancellationInFlight.current = controller;
    setCancellation({ ...cancelTarget, pending: true });
    try {
      const { request } = await cancelRepairRequest(id, controller.signal);
      if (controller.signal.aborted) return;
      if (request?.id !== id || request.status !== 'CANCELLED' || request.canCancel !== false) {
        throw new Error('Invalid cancellation response');
      }
      setDetail(previous => previous.ownerId === ownerId && previous.id === id && previous.request
        ? { ...previous, request: { ...previous.request, status: request.status, canCancel: false } } : previous);
      setListAttempt(value => value + 1);
      setOffersAttempt(value => value + 1);
      setCancelTarget(null);
      setCancellation({ ...cancelTarget, success: true });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error.response?.status;
      let message = 'Unable to confirm cancellation. Please try again.';
      if ([404, 409].includes(status)) {
        message = status === 409 ? 'This request can no longer be cancelled.' : 'This request is no longer available.';
        setCancelTarget(null);
        setDetailAttempt(value => value + 1);
        setListAttempt(value => value + 1);
        setOffersAttempt(value => value + 1);
      }
      if (status === 401) {
        message = 'Your session has expired. Please sign in again.';
        dispatch(restoreSession());
      }
      setCancellation({ ...cancelTarget, error: message });
    } finally {
      if (cancellationInFlight.current === controller) cancellationInFlight.current = null;
    }
  }

  return (
    <div className={currentView === 'list' ? '-mx-1 space-y-6 pt-1 [overflow-wrap:anywhere] sm:mx-0' : 'mx-auto max-w-[1080px] space-y-4 [overflow-wrap:anywhere]'}>
      {currentView === 'offers' && <CustomerBack onClick={backToRequests}>Back to My Requests</CustomerBack>}
      {currentView === 'offer_detail' && <CustomerBack onClick={() => setCurrentView('offers')}>Back to offers</CustomerBack>}
      {offersOpen && !bookedView && confirmedName && (
        <section role="status" className="space-y-1 [overflow-wrap:anywhere] rounded-xl border-2 border-emerald-700 bg-emerald-50 p-4 text-sm text-navy">
          {!winningOffer && <SelectedProviderBadge />}
          <h2 className="text-base font-bold">Your Provider Is Confirmed!</h2>
          <p className="font-semibold text-emerald-900">Job Confirmed</p>
          <p>You have selected <strong>{confirmedName}</strong> for your job.</p>
          <Link className="inline-block font-semibold text-brand hover:underline"
            to={selectionState?.confirmed?.job?.id
              ? generatePath(ROUTES.customerBookingDetail, { bookingId: selectionState.confirmed.job.id })
              : ROUTES.customerBookings}>
            {selectionState?.confirmed?.job?.id ? 'View Booking' : 'Go to My Bookings'}
          </Link>
        </section>
      )}
      {offersOpen && selectionState?.error && (
        <p role="alert" className="rounded-xl border border-line bg-white p-4 text-sm text-danger">{selectionState.error}</p>
      )}
      {!showCancelModal && currentView === 'list' && (cancelState?.success || cancelState?.error) && (
        <p role={cancelState.error ? 'alert' : 'status'} className="rounded-lg border border-line bg-white px-4 py-3 text-sm text-navy">
          {cancelState.error || 'Repair request cancelled.'}
        </p>
      )}

      {/* ========================================================================= */}
      {/* VIEW 1: REQUESTS LIST (DEFAULT)                                          */}
      {/* ========================================================================= */}
      {currentView === 'list' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-navy max-[360px]:text-xl sm:text-4xl">My Requests</h1>
            <Link state={requestState} to={ROUTES.createRepairRequest} className={primary + ' max-[360px]:px-2 max-[360px]:gap-1'}>
              <svg aria-hidden="true" width="16" height="16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M8 2v12M2 8h12" /></svg>
              New request
            </Link>
          </div>

          <div className="space-y-4">
            <div role="group" aria-label="Request groups"
              className="grid grid-cols-[1fr_1fr_1.9fr] gap-1 rounded-xl bg-navy-light p-1 sm:w-fit sm:grid-cols-[1fr_1fr_auto]">
              {requestTabs.map(([tab, label]) => (
                <button key={tab} type="button" aria-pressed={activeTab === tab}
                  onClick={() => { setActiveTab(tab); setStatusFilter(''); }}
                  className="group flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-xs font-bold text-muted hover:text-navy aria-pressed:bg-white aria-pressed:text-navy min-[375px]:text-sm sm:flex-row sm:gap-2 sm:px-6">
                  {label}
                  {!listLoading && !listError && (
                    <span className="min-w-5 rounded-full bg-navy/[0.06] px-1.5 text-xs font-semibold leading-5 group-aria-pressed:bg-navy group-aria-pressed:text-white">
                      {requestGroups[tab].filter(matchesSearch).length}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {!listLoading && !listError && requests.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border border-line bg-white px-3 text-muted focus-within:ring-2 focus-within:ring-brand sm:w-96">
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
                  <input aria-label="Search requests by service or description" type="search" placeholder="Search requests"
                    className="min-w-0 flex-1 text-ink outline-none placeholder:text-muted" value={search} onChange={event => setSearch(event.target.value)} />
                </label>
                {statuses.length > 1 && <select aria-label="Filter by status" value={selectedStatus}
                  onChange={event => setStatusFilter(event.target.value)}
                  className="min-h-11 rounded-lg border border-line bg-white px-3 text-navy max-sm:flex-auto">
                  <option value="">All statuses</option>
                  {statuses.map(label => <option key={label}>{label}</option>)}
                </select>}
                {filtering && <button type="button" className={secondary} onClick={() => { setSearch(''); setStatusFilter(''); }}>Clear filters</button>}
              </div>
            )}
          </div>

          {visibleDrafts.length > 0 && (
            <section aria-labelledby="saved-drafts-heading" className="space-y-3">
              <h2 id="saved-drafts-heading" className="text-lg font-semibold text-navy">Saved drafts</h2>
              {visibleDrafts.map(draft => (
                <div key={draft.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-3 sm:gap-4 sm:p-5 [&_img]:size-16 sm:[&_img]:size-20">
                  <ServicePhoto name={draft.category.name} />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold text-navy">{draft.category.name}</h3>
                    <p className="line-clamp-2 text-sm text-ink">{draft.description}</p>
                    {listingDate(draft.createdAt) && <p className="text-sm text-muted">Saved {listingDate(draft.createdAt)}</p>}
                  </div>
                  <Link state={requestState} className={primary + ' max-sm:w-full'} to={ROUTES.createRepairRequest + '?draft=' + encodeURIComponent(draft.id)}>Continue request</Link>
                </div>
              ))}
            </section>
          )}

          {!listLoading && !listError && visibleRequests.length > 0 ? (
            <div className="space-y-3">
              <p role="status" className="sr-only">{visibleRequests.length} requests shown</p>
              {visibleRequests.map(row => {
                const booked = ['CONFIRMED', 'IN_PROGRESS'].includes(row.status);
                const closed = activeTab === 'completed';
                const expired = activeTab === 'expired';
                const bidding = !closed && !booked && !row.hasAcceptedBidOrBooking;
                const deadline = bidding && listingDate(row.biddingDeadline, expired ? shortDate : deadlineDate);
                const offerText = row.bidCount === 0 ? (row.statusLabel === 'Open' ? 'No offers yet' : 'No offers received')
                  : row.bidCount === 1 ? '1 offer received' : row.bidCount + ' offers received';
                const canCompare = bidding && row.bidCount > 0 && Boolean(deadline) &&
                  !['NO_BIDS', 'NO_INITIAL_MATCH', 'MATCHING'].includes(row.emergencyFeedback);
                const chat = booked || (bidding && Boolean(row.biddingClosesIn));
                const deadlineText = row.statusLabel === 'Open' ? 'Offers close ' : 'Offers closed ';
                const submitted = listingDate(row.submittedAt);
                const dateLabel = expired && deadline ? 'Offers closed on ' + deadline : submitted && 'Submitted ' + submitted;
                const open = () => openOffers(row.id);
                return (
                  <article key={row.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-xl border border-line bg-white p-3 sm:gap-x-4 sm:p-5 lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:items-center [&_img]:size-16 sm:[&_img]:size-20">
                    <ServicePhoto name={row.service} />
                    <div className="col-start-2 min-w-0 row-start-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h2 className="font-semibold text-navy sm:text-lg">{row.service}</h2>
                        <span className={`rounded-md px-2 py-1 text-xs font-semibold ${booked || row.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-900' : row.statusLabel === 'Open' ? 'bg-brand-light text-brand' : expired ? 'bg-amber-50 text-amber-900' : closed ? 'bg-gray-100 text-gray-700' : 'bg-page text-muted'}`}>
                          {row.statusLabel}
                        </span>
                      </div>
                      {row.urgent && <p className="text-sm font-semibold text-danger">Emergency · {row.emergencyType}</p>}
                      <p className="mt-1 line-clamp-2 text-sm leading-5 text-ink">{row.problem}</p>
                      <p className="mt-1 text-sm text-muted">{[row.serviceArea, dateLabel].filter(Boolean).join(' · ')}</p>
                      {bidding && <p className="mt-1 text-sm text-navy">
                        <span className="font-semibold">{offerText}</span>
                        {!expired && deadline && <span className="text-muted"> · {deadlineText}{deadline}</span>}
                      </p>}
                      {row.emergencyMessage && <p className="mt-1 text-sm font-medium text-navy">{row.emergencyMessage.replace('Expired Requests', 'Expired').replace('Request New Service', 'New request')}</p>}
                    </div>
                    <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-1 sm:justify-end lg:col-span-1">
                      {booked ? <Link state={requestState} className={primary} to={bookingLinks?.get(row.id) || ROUTES.customerBookings}>View booking</Link>
                        : expired && canCompare
                          ? <ExpiredAction request={row} onOpen={open} />
                          : <button type="button" className={closed || expired ? outlined : primary} onClick={open}>
                            {closed ? 'View details' : canCompare ? 'Compare offers' : 'View request'}
                          </button>}
                      <Link to={ROUTES.messages} className={secondary}>{chat ? 'Chat' : 'View messages'}</Link>
                      {(row.canCancel || booked) && (
                        <details className="relative ml-auto sm:ml-0" onBlur={event => {
                          if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                        }} onKeyDown={event => {
                          if (event.key === 'Escape') {
                            event.currentTarget.open = false;
                            event.currentTarget.querySelector('summary').focus();
                          }
                        }}>
                          <summary aria-label={'More actions for ' + row.service} className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
                            <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
                          </summary>
                          <div className="absolute right-0 z-10 w-44 rounded-lg border border-line bg-white p-1 shadow-md">
                            {booked && <button type="button" className="min-h-11 w-full rounded-md px-3 text-left text-sm font-semibold text-navy hover:bg-page" onClick={open}>View request</button>}
                            {row.canCancel && <button type="button" className="min-h-11 w-full rounded-md px-3 text-left text-sm font-semibold text-danger hover:bg-page"
                              onClick={event => {
                                const disclosure = event.currentTarget.closest('details');
                                disclosure.open = false;
                                disclosure.querySelector('summary').focus();
                                setCancellation(null);
                                setCancelTarget({ ownerId: user.id, id: row.id, service: row.service, description: row.problem });
                              }}>Cancel Request</button>}
                          </div>
                        </details>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : !visibleDrafts.length && (
            <div className="rounded-xl border border-line bg-white p-6 text-center text-sm text-muted" role={listError ? 'alert' : 'status'}>
              <p>{listLoading ? 'Loading requests...' : listError || (filtering ? 'No matching requests in this group.' : requestTabs.find(([tab]) => tab === activeTab)[2])}</p>
              {listError && <button type="button" className={secondary} onClick={() => setListAttempt(value => value + 1)}>Try again</button>}
              {!listError && !listLoading && <Link to={ROUTES.history} className={secondary}>View repair history</Link>}
            </div>
          )}
        </>
      )}

      {currentView === 'offers' && !currentRequest && (
        <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted" role={detailError ? 'alert' : 'status'}>
          {accepted && <div className="space-y-3">
            <h1 className="text-2xl font-bold text-navy">Booking confirmed</h1>
            <Link state={offerReturn} className={primary} to={generatePath(ROUTES.customerBookingDetail, { bookingId })}>View booking</Link>
          </div>}
          <p>{detailError || 'Loading request details...'}</p>
          {detailError && <button type="button" className="mt-2 inline-block font-semibold text-brand hover:underline" onClick={() => setDetailAttempt(value => value + 1)}>Try again</button>}
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: OFFERS COMPARISON VIEW (reqview in prototype)                     */}
      {/* ========================================================================= */}
      {currentView === 'offers' && currentRequest && (
        <div className="space-y-4">
          {confirmed && <div role="status">
            <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-navy sm:text-3xl">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 text-emerald-700" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <path d="m8 12 2.5 2.5L16 9" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Booking confirmed
            </h1>
          </div>}
          <header className="rounded-xl border border-line bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-4">
              <ServicePhoto name={currentRequest.service} />
              <div className="min-w-0 flex-1 basis-44">
                <div className="flex flex-wrap items-center gap-2">
                  {confirmed ? <h2 className="text-xl font-bold text-navy">{currentRequest.service}</h2> :
                    <h1 className="text-2xl font-bold tracking-tight text-navy sm:text-3xl">{currentRequest.service}</h1>}
                  <span className="rounded-full bg-navy-light px-3 py-1 text-sm font-semibold text-navy">{confirmed ? 'Booked' : currentRequest.statusLabel}</span>
                  {currentRequest.urgent && <span className="text-sm font-semibold text-danger">Emergency</span>}
                </div>
                <p className="mt-1 text-sm text-muted">{[currentRequest.serviceArea, submittedDate && `Submitted ${submittedDate}`].filter(Boolean).join(' · ')}</p>
              </div>
              {!bookedView && deadline && <div className="text-sm text-muted">
                {currentRequest.statusLabel === 'Open' ? 'Bidding closes' : 'Bidding closed'}
                <p className="mt-1 font-semibold text-navy">{deadline}</p>
              </div>}
            </div>
            {currentRequest.emergencyMessage && !winningBidId && <p role="status" className="mt-3 text-sm text-navy">{currentRequest.emergencyMessage}</p>}
            {currentRequest.emergencyFeedback && !cancelled && !winningBidId &&
              <button type="button" className={secondary} onClick={refreshSelectionReads}>Refresh emergency offers</button>}
          </header>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
            {bookedView ? (
              <div className="min-w-0 space-y-4">
                <section aria-label="Your provider" className={`${detailPanel} space-y-4`}>
                  <h2 className="text-lg font-bold text-navy">Your provider</h2>
                  {winningOffer && renderOfferSummary(winningOffer, currentRequest.service, { booked: true })}
                  {job && (
                    <dl className="grid gap-3 rounded-xl bg-page p-4 text-sm text-muted sm:grid-cols-2">
                      <div>
                        <dt>Agreed price</dt>
                        <dd className="mt-1 text-xl font-bold tabular-nums text-navy">PKR {formatDecimalPrice(job.agreedPrice)}</dd>
                      </div>
                      {warranty && <div>
                        <dt>Warranty</dt>
                        <dd className="mt-1 font-semibold leading-7 text-navy">{warranty}</dd>
                      </div>}
                    </dl>
                  )}
                  {bookingRead?.failed || offersFailure || (!offersLoading && !winningOffer && (job || expectedBidId)) ? (
                    <div role="alert" className="text-sm text-muted">
                      <p>{offersFailure || 'Unable to load all booking details.'}</p>
                      <button type="button" className={secondary} onClick={refreshSelectionReads}>Try again</button>
                    </div>
                  ) : (!job || offersLoading) && <p role="status" className="text-sm text-muted">Loading booking details…</p>}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {bookingId ? (
                      <Link state={offerReturn} className={primary} to={generatePath(ROUTES.customerBookingDetail, { bookingId })}>View booking</Link>
                    ) : bookingRead?.failed && <Link className={primary} to={ROUTES.customerBookings}>My bookings</Link>}
                    {winningOffer && <button type="button" className={outlined} onClick={() => viewOffer(winningOffer)}>View provider details</button>}
                  </div>
                </section>
                {otherOffers.length > 0 && (
                  <details className="rounded-xl border border-line bg-white">
                    <summary className="min-h-11 cursor-pointer rounded-xl px-4 py-4 font-semibold text-navy focus-visible:outline-brand sm:px-5">
                      Other offers ({otherOffers.length})
                    </summary>
                    <div className="divide-y divide-line">
                      {otherOffers.map(provider => (
                        <div key={provider.id} role="article" aria-label={`Offer from ${provider.name}`} className="space-y-3 p-4 sm:p-5">
                          {renderOfferSummary(provider, currentRequest.service)}
                          <button type="button" className={outlined} onClick={() => viewOffer(provider)}>View offer</button>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            ) : (
              <section aria-labelledby="offers-title" className={`min-w-0 space-y-4 ${providers.length ? '' : 'rounded-xl border border-line bg-white p-4 sm:p-5'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="offers-title" className="text-lg font-bold text-navy">
                    Provider offers{!offersLoading && !offersFailure && ` (${providers.length})`}
                  </h2>
                  {providers.length > 1 && <div className="flex min-w-0 items-center gap-2 text-sm">
                    <label htmlFor="offer-sort" className="shrink-0 font-medium text-navy">Sort<span className="sr-only"> offers</span></label>
                    <select id="offer-sort" value={sort} onChange={event => setOfferSort({ requestId: selectedId, value: event.target.value })}
                      className="min-h-11 min-w-0 rounded-lg border border-line bg-white px-3 text-sm text-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
                      <option value="newest">Newest first</option>
                      <option value="score">Highest provider score</option>
                      <option value="price">Lowest price</option>
                      <option value="rating">Highest customer rating</option>
                    </select>
                  </div>}
                </div>
                {offersLoading ? <p className="text-sm text-muted" role="status">Loading offers…</p> : offersFailure ? (
                  <p className="text-sm text-muted" role="alert">{offersFailure} <button type="button" className={secondary} onClick={() => setOffersAttempt(value => value + 1)}>Try again</button></p>
                ) : !providers.length && renderEmptyOffers(currentRequest)}
                {providers.map(provider => {
                  const isWinner = provider.id === winningOffer?.id;
                  return (
                    <div key={provider.id} role="article" aria-label={`Offer from ${provider.name}`}
                      className={`min-w-0 space-y-4 rounded-xl border bg-white p-4 sm:p-5 ${isWinner ? 'border-emerald-700 ring-2 ring-emerald-700' : 'border-line'}`}>
                      {renderOfferSummary(provider, currentRequest.service, { returnState: offerReturn, selected: isWinner, cancelled })}
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button type="button" className={`${outlined} w-full sm:w-auto`} onClick={() => viewOffer(provider)}>View offer</button>
                        {canChoose(provider) && <button type="button" className={`${primary} w-full sm:w-auto`}
                          onClick={() => beginSelection(provider)}>Select provider</button>}
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
            {renderRequestDetails(currentRequest, bookedView)}
          </div>
        </div>
      )}

      {/* VIEW 3: Individual offer details */}
      {currentView === 'offer_detail' && (
        <div className="space-y-4">
          <h1 className="text-2xl font-bold tracking-tight text-navy sm:text-3xl">Offer details</h1>
          {!selectedProvider ? (
            <p role={offersFailure ? 'alert' : 'status'} className="text-sm text-muted">
              {offersFailure || (offersLoading ? 'Loading offers…' : 'Offer unavailable.')}
              {offersFailure && <button type="button" className={secondary} onClick={refreshSelectionReads}>Try again</button>}
            </p>
          ) : (
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_1fr]">
              <div className={`${detailPanel} space-y-5 ${isSelectedOffer ? 'ring-2 ring-emerald-700' : ''}`}>
                {renderOfferSummary(selectedProvider, currentRequest?.service ?? selectedOffer.service, { returnState: offerReturn, detail: true, selected: isSelectedOffer, cancelled })}
                {selectedProvider.message && (
                  <section className="space-y-1">
                    <h3 className="font-semibold text-navy">Message from provider</h3>
                    <p className="max-h-32 overflow-auto whitespace-pre-wrap text-sm leading-relaxed lg:max-h-none">{selectedProvider.message}</p>
                  </section>
                )}
              </div>

              <aside aria-labelledby="offer-summary" className={`${detailPanel} space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1`}>
                <h2 id="offer-summary" className="text-lg font-bold text-navy">Offer summary</h2>
                {renderOfferTerms(selectedProvider, true)}
                {winningBidId && !isSelectedOffer && (
                  <p className="text-sm font-medium text-navy">This job has already been assigned to another provider.</p>
                )}
                <div className="grid gap-2">
                  {!winningBidId && !cancelled && (canChooseProvider || selecting) && (
                    <button type="button" disabled={!canChooseProvider} onClick={() => beginSelection(selectedProvider)}
                      className={`${primary} disabled:opacity-50`}>
                      Select provider
                    </button>
                  )}
                  <Link to={ROUTES.messages} className={outlined}>Open inbox</Link>
                </div>
              </aside>

              <section aria-label="Customer reviews" className={`${detailPanel} space-y-3`}>
                <h2 className="text-lg font-bold text-navy">Customer reviews</h2>
                <ProviderReviewList key={`${user.id}-${selectedProvider.providerId}`} providerId={selectedProvider.providerId} offerDetails />
              </section>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: CANCEL REQUEST                                                   */}
      {/* ========================================================================= */}
      {showCancelModal && (
        <dialog ref={openDialog} role="dialog" aria-modal="true" aria-labelledby="cancel-request-title" aria-describedby="cancel-request-description"
          onCancel={event => { event.preventDefault(); if (!cancelling) setCancelTarget(null); }}
          className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-[420px] [&_button]:min-h-11 space-y-4 overflow-y-auto rounded-2xl bg-white p-4 text-ink shadow-xl backdrop:bg-black/50 sm:p-6">
            <h2 id="cancel-request-title" className="text-lg font-bold text-navy border-b border-line pb-3">
              Cancel Repair Request?
            </h2>
            <p className="text-sm font-semibold text-navy break-words">{cancelTarget.service} · {cancelTarget.description}</p>
            <p id="cancel-request-description" className="text-sm text-muted">
              Are you sure you want to cancel this repair request? Service providers will no longer be able to bid, and existing pre-booking conversations will become read-only.
            </p>
            {cancelState?.error && <p role="alert" className="text-xs text-danger">{cancelState.error}</p>}
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                autoFocus
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
                className="flex-1 rounded-xl border border-line py-2.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
              >
                Keep Request
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={confirmCancellation}
                className="flex-1 rounded-xl bg-danger py-2.5 text-xs font-bold text-white hover:bg-red-700 cursor-pointer"
              >
                {cancelling ? 'Cancelling…' : 'Cancel Request'}
              </button>
            </div>
        </dialog>
      )}
      {showSelectionDialog && (
        <dialog ref={selectionDialog} aria-labelledby="provider-selection-title" aria-describedby="provider-selection-description"
          onCancel={event => {
            event.preventDefault();
            if (!selecting) setSelectionTarget(null);
          }}
          className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-h-[90dvh] max-w-2xl overflow-y-auto rounded-2xl bg-white p-4 shadow-xl backdrop:bg-black/50 sm:p-6">
          <div className="space-y-4">
            <h2 id="provider-selection-title" className="text-lg font-bold text-navy">Confirm Provider Selection</h2>
            {renderOfferSummary(selectedProvider, selectionTarget.service, { confirmation: true })}
            <p id="provider-selection-description" className="text-sm text-muted">Confirming creates a booking with this provider. You won’t be able to select another offer for this request.</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" disabled={selecting} onClick={() => setSelectionTarget(null)}
                className={`${outlined} flex-1`}>Cancel</button>
              <button type="button" disabled={!canChooseProvider} onClick={confirmSelection}
                className={`${primary} flex-1 disabled:opacity-50`}>
                {selecting ? 'Confirming…' : 'Confirm Selection'}
              </button>
            </div>
          </div>
        </dialog>
      )}

    </div>
  );
}

function openDialog(element) {
  element.showModal();
  return () => element.close();
}
