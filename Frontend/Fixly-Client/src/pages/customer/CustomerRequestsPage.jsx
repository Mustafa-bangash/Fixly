import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import ProviderReviewList from '../../components/reviews/ProviderReviewList.jsx';
import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { acceptRepairRequestOffer, cancelRepairRequest, getMyRepairRequest } from '../../api/repairRequestApi.js';
import { groupCustomerRequests, isUnbookedBiddingRequest, loadAllMyRepairRequestOffers, offerPresentation, offersError, loadAllMyRepairRequests, requestDate, requestError, requestPresentation, validRequest, providerScoreText, sortCustomerOffers } from '../../utils/customerRequests.js';
import { generatePath, Link, useLocation, useNavigate } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';

const offerStatusLabels = { PENDING: 'Pending', ACCEPTED: 'Accepted', REJECTED: 'Not selected' };

function SelectedProviderBadge() {
  return (
    <span className="inline-flex w-fit items-center gap-2 rounded-lg bg-emerald-100 px-3 py-1.5 text-sm font-bold text-emerald-900">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 2.5 2.5L16 9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Selected Provider
    </span>
  );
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
    const timer = window.setTimeout(() => setDeadlineTick(value => value + 1),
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
  const requestGroups = groupCustomerRequests(requests);
  const drafts = requests.filter(request => request.status === 'DRAFT');
  const currentRequest = detailMatches ? requestPresentation(detail.request) : null;
  const unsupportedAction = () => window.alert('This action is not available yet. No changes have been made.');

  const [currentView, setCurrentView] = useState(initialRequestId ? 'offers' : 'list');
  const [routeRequestId, setRouteRequestId] = useState(initialRequestId);
  // Alerts can navigate between request queries while this route stays mounted.
  // Adjust before commit so a new alert never opens the previous request's offers.
  if (routeRequestId !== initialRequestId) {
    setRouteRequestId(initialRequestId);
    setSelectedId(initialRequestId);
    setCurrentView(initialRequestId ? 'offers' : 'list');
  }
  const [activeTab, setActiveTab] = useState('active');
  const visibleRequests = requestGroups[activeTab];
  const requestTabs = [
    ['active', `Active Requests (${requestGroups.active.length})`, 'No active requests.'],
    ['expired', `Expired Requests (${requestGroups.expired.length})`, 'No expired requests yet.'],
    ['completed', 'Completed / Closed', 'No completed or closed requests.'],
  ];
  
  // Selected request & provider state
  const [offersAttempt, setOffersAttempt] = useState(0);
  const [offersState, setOffersState] = useState(null);
  const [selectedOffer, setSelectedOffer] = useState(null);
  const [offerSort, setOfferSort] = useState({ requestId: null, value: 'newest' });
  const sort = offerSort.requestId === selectedId ? offerSort.value : 'newest';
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
  const offersMatch = Boolean(user?.id && offersState?.ownerId === user.id && offersState.requestId === selectedId && offersState.attempt === offersAttempt);
  const offersLoading = !offersMatch;
  const offersFailure = offersMatch ? offersState.error : '';
  const providers = offersMatch ? sortCustomerOffers(offersState.offers, sort).map(offerPresentation) : [];
  const selectedProvider = selectedOffer?.ownerId === user?.id && selectedOffer?.requestId === selectedId
    ? providers.find(provider => provider.id === selectedOffer.id) : null;
  const [selectionTarget, setSelectionTarget] = useState(null);
  const [selection, setSelection] = useState(null);
  const selectionInFlight = useRef(null);
  const selectionDialog = useRef(null);
  useEffect(() => () => {
    selectionInFlight.current?.abort();
    selectionInFlight.current = null;
  }, [user?.id, selectedId, offersOpen]);

  const selectionState = selection?.ownerId === user?.id && selection?.requestId === selectedId ? selection : null;
  const context = offersMatch && !offersFailure ? offersState.request : null;
  const winningBidId = context ? context.selectedBidId : selectionState?.confirmed?.acceptedBid?.id;
  const winningOffer = providers.find(offer => offer.id === winningBidId && offer.status === 'ACCEPTED');
  const confirmedName = winningOffer?.name || selectionState?.confirmed?.name;
  const isSelectedOffer = Boolean(winningOffer && selectedProvider?.id === winningOffer.id);
  const selecting = selectionState?.pending === true;
  const canChooseProvider = Boolean(currentView === 'offer_detail' && currentRequest &&
    ['OPEN', 'BIDDING_CLOSED'].includes(currentRequest.status) &&
    context?.status === currentRequest.status && context.biddingDeadline && !context.hasJob &&
    !providers.some(provider => provider.status === 'ACCEPTED') &&
    selectedProvider?.status === 'PENDING' && !selectionState?.confirmed && !selecting);
  const showSelectionDialog = Boolean(offersOpen && selectionTarget && selectionTarget.ownerId === user?.id &&
    selectionTarget.requestId === selectedId && selectionTarget.bidId === selectedProvider?.id);
  useEffect(() => {
    const dialog = selectionDialog.current;
    if (!showSelectionDialog || !dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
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
  // Ranking badges stay hidden: historical offers are not a hiring comparison set.
  const getProviderBadges = () => [];

  const handleSiteVisit = unsupportedAction;

  function openOffers(requestId) {
    setSelectedId(requestId);
    setDetailAttempt(value => value + 1);
    setOffersAttempt(value => value + 1);
    setCurrentView('offers');
    navigate({ pathname: ROUTES.requests, search: `?${new URLSearchParams({ request: requestId })}` }, { replace: true });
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
    <div className="mx-auto max-w-[960px] space-y-6">
      {offersOpen && confirmedName && (
        <section role="status" className="space-y-1 rounded-xl border-2 border-emerald-700 bg-emerald-50 p-4 text-sm text-navy">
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
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-navy">My Service Requests</h1>
              <p className="mt-1 text-sm text-muted">Track your active repair jobs, compare provider bids, and view progress.</p>
            </div>
            <Link
              to={ROUTES.createRepairRequest}
              className="inline-block rounded-xl bg-brand px-5 py-2.5 text-center text-sm font-semibold text-white hover:bg-[#1648a0] transition-colors shadow-2xs"
            >
              + Request New Service
            </Link>
          </div>

          {!listLoading && !listError && drafts.length > 0 && (
            <section className="space-y-2 rounded-xl border border-line bg-white p-4" aria-labelledby="saved-drafts-heading">
              <h2 id="saved-drafts-heading" className="font-bold text-navy">Saved drafts</h2>
              <ul className="space-y-2">
                {drafts.map(draft => <li key={draft.id}>
                  <Link className="text-sm font-semibold text-brand hover:underline"
                    to={`${ROUTES.createRepairRequest}?draft=${encodeURIComponent(draft.id)}`}>
                    Continue draft · {draft.category?.name || 'Repair request'} · {requestDate(draft.createdAt)}
                  </Link>
                </li>)}
              </ul>
            </section>
          )}

          {/* Filter Tabs */}
          <div className="flex border-b border-line gap-4 flex-wrap">
            {requestTabs.map(([tab, label]) => <button
              key={tab}
              type="button"
              aria-pressed={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={`pb-3 text-sm font-bold transition-all cursor-pointer ${
                activeTab === tab
                  ? 'border-b-2 border-brand text-brand'
                  : 'text-muted hover:text-navy'
              }`}
            >
              {label}
            </button>)}
          </div>

          {/* List Content */}
          {!listLoading && !listError && visibleRequests.length > 0 ? (
            <div className="space-y-4">
              {visibleRequests.map(currentRequest => {
                return <div key={currentRequest.id} className="rounded-xl border border-line bg-white p-5 sm:p-6 shadow-2xs hover:border-brand transition-all">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-line pb-3.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-navy text-sm"></span>
                    {currentRequest.urgent && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-danger">
                        Emergency · {currentRequest.emergencyType}
                      </span>
                    )}
                  </div>
                  <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">
                    {currentRequest.statusLabel} · {currentRequest.bidCount} Bids Received
                  </span>
                </div>

                <div className="mt-3.5 space-y-1">
                  <h3 className="text-lg font-bold text-navy">{currentRequest.service}</h3>
                  <p className="text-sm text-muted">{currentRequest.problem}</p>
                  <p className="text-xs text-muted">📍 Location: {currentRequest.area} · {currentRequest.time}</p>
                </div>

                <div className="mt-4 pt-3.5 border-t border-line flex items-center justify-between flex-wrap gap-3">
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200">
                    ⚡ {currentRequest.bidCount} bids{activeTab === 'expired'
                      ? ` · Deadline: ${requestDate(currentRequest.biddingDeadline)}`
                      : currentRequest.biddingClosesIn && ` · ${currentRequest.biddingClosesIn}`}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {currentRequest.canCancel && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancellation(null);
                          setCancelTarget({ ownerId: user.id, id: currentRequest.id, service: currentRequest.service, description: currentRequest.problem });
                        }}
                        className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-danger hover:bg-red-50 cursor-pointer"
                      >
                        Cancel Request
                      </button>
                    )}
                    <Link
                      to={ROUTES.messages}
                      className="rounded-lg border border-line px-4 py-2 text-xs font-semibold text-navy hover:bg-slate-50 transition-colors"
                    >
                      Chat
                    </Link>
                    <button
                      type="button"
                      onClick={() => openOffers(currentRequest.id)}
                      className="rounded-lg bg-brand px-5 py-2 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-2xs"
                    >
                      {currentRequest.status === 'CANCELLED' ? 'View Offers' : 'Compare Offers'} ({currentRequest.bidCount}) →
                    </button>
                  </div>
                </div>
              </div>;
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted" role={listError ? 'alert' : 'status'}>
              <p>{listLoading ? 'Loading requests...' : listError || requestTabs.find(([tab]) => tab === activeTab)[2]}</p>
              {listError && <button type="button" className="mt-2 inline-block font-semibold text-brand hover:underline" onClick={() => setListAttempt(value => value + 1)}>Try again</button>}
              <Link to={ROUTES.history} className="mt-2 inline-block font-semibold text-brand hover:underline">
                View Past Completed Jobs in Repair History →
              </Link>
            </div>
          )}
        </>
      )}

      {currentView === 'offers' && !currentRequest && (
        <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted" role={detailError ? 'alert' : 'status'}>
          <p>{detailError || 'Loading request details...'}</p>
          {detailError && <button type="button" className="mt-2 inline-block font-semibold text-brand hover:underline" onClick={() => setDetailAttempt(value => value + 1)}>Try again</button>}
          <button type="button" className="mt-2 inline-block font-semibold text-brand hover:underline" onClick={backToRequests}>← Back to My Requests</button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: OFFERS COMPARISON VIEW (reqview in prototype)                     */}
      {/* ========================================================================= */}
      {currentView === 'offers' && currentRequest && (
        <div className="space-y-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={backToRequests}
              className="text-xs font-semibold text-brand hover:underline flex items-center gap-1 cursor-pointer"
            >
              ← Back to My Requests
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-line pb-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-navy">Received Offers</h1>
              <p className="mt-1 text-sm text-muted">
                {currentRequest.time}
              </p>
            </div>
            <div className="text-xs font-bold text-brand bg-brand-light px-3.5 py-2 rounded-lg border border-brand/20">
              {currentRequest.statusLabel}{currentRequest.biddingClosesIn && ` · ${currentRequest.biddingClosesIn}`}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
            
            {/* Left Column: Offers List */}
            <div className="space-y-4">
              
              {/* Site Visit alerts if any */}
              {providers.filter(p => p.hasSiteVisit).map(p => (
                <div key={`sv-${p.id}`} className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-900">🔍 Site Visit Suggested</span>
                    <span className="text-xs font-bold text-navy">Visit Fee: PKR {p.siteVisitFee}</span>
                  </div>
                  <p className="text-xs text-ink">
                    <b>{p.name}:</b> "{p.message}"
                  </p>
                  {!p.siteVisitAccepted ? (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        disabled
                        onClick={() => handleSiteVisit(p.id, true)}
                        className="rounded-lg bg-navy px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#16406b] cursor-pointer"
                      >
                        Accept Visit
                      </button>
                      <button
                        type="button"
                        disabled
                        onClick={() => handleSiteVisit(p.id, false)}
                        className="rounded-lg border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  ) : p.siteVisitAccepted === 'accepted' ? (
                    <p className="text-xs font-semibold text-emerald-700">✓ You accepted site visit. {p.name.split(' ')[0]} will contact you shortly.</p>
                  ) : (
                    <p className="text-xs text-muted">Site visit declined.</p>
                  )}
                </div>
              ))}

              {/* Providers Offers Cards */}
              <div className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <label htmlFor="offer-sort" className="text-sm font-semibold text-navy">Sort offers</label>
                  <select id="offer-sort" value={sort} disabled={offersLoading || Boolean(offersFailure)}
                    onChange={event => setOfferSort({ requestId: selectedId, value: event.target.value })}
                    className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-navy focus-visible:outline-2 focus-visible:outline-brand">
                    <option value="newest">Newest first (default)</option>
                    <option value="score">Highest Provider Score</option>
                    <option value="price">Lowest price</option>
                    <option value="rating">Highest customer rating</option>
                  </select>
                </div>
                <p className="text-xs text-muted">Sorting helps you compare. You choose your provider.</p>
                {offersLoading ? <p className="text-sm text-muted" role="status">Loading offers…</p> : offersFailure ? (
                  <p className="text-sm text-muted" role="alert">{offersFailure} <button type="button" onClick={() => setOffersAttempt(value => value + 1)}>Try again</button></p>
                ) : providers.length === 0 ? <p className="text-sm text-muted">No offers are available for this request.</p> : null}
                {providers.map((p) => {
                  const badges = getProviderBadges(p);
                  const isWinner = p.id === winningOffer?.id;
                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border bg-white p-5 shadow-2xs transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${isWinner ? 'border-emerald-700 ring-2 ring-emerald-700' : 'border-line hover:border-brand'}`}
                    >
                      <div className="flex items-start gap-4">
                        <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-full bg-navy text-base font-bold text-white shadow-2xs">
                          {p.profilePhotoUrl ? <img src={p.profilePhotoUrl} alt="" className="h-full w-full rounded-full object-cover" /> : p.name.charAt(0)}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-bold text-navy">{p.name}</h3>
                            <span hidden={!p.isVerified} className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                              ✓ Fixly Verified
                            </span>
                            <span className="text-xs text-muted">· {p.trade}</span>
                          </div>

                          <div className="mt-1 flex items-center gap-3 text-xs text-muted flex-wrap">
                            <span className="font-semibold text-navy">{providerScoreText(p.performance)}</span>
                            <span className="font-bold text-amber-600">{typeof p.rating === 'number' ? `★ ${p.rating.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : p.rating}</span>
                            <span>({p.reviewsCount} reviews)</span>
                            <span>· {p.jobsCompleted} jobs completed</span>
                            {!isWinner && <span>{cancelled && p.status === 'PENDING' ? 'Pending at cancellation' : offerStatusLabels[p.status]}</span>}
                          </div>

                          {isWinner && <div className="mt-3"><SelectedProviderBadge /></div>}

                          {/* Comparison Badges */}
                          {badges.length > 0 && (
                            <div className="mt-2 flex gap-1.5 flex-wrap">
                              {badges.map((b, i) => (
                                <span key={i} className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${b.color}`}>
                                  {b.text}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t sm:border-t-0 border-line pt-3 sm:pt-0 shrink-0 gap-2">
                        <div className="text-left sm:text-right">
                          <span className="text-xs text-muted block">Quoted Price</span>
                          <span className="text-lg font-black text-brand">PKR {p.displayPrice}</span>
                          <p className="text-sm font-semibold">Warranty: {p.warrantyLabel}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOffer({ ownerId: user.id, requestId: selectedId, id: p.id });
                            setCurrentView('offer_detail');
                          }}
                          className="rounded-xl bg-brand px-5 py-2 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-2xs"
                        >
                          View Offer Details →
                        </button>
                        <ComplaintLink role="customer" type="BID" id={p.id} />
                      </div>
                    </div>
                  );
                })}
              </div>

            </div>

            {/* Right Column: Request Details Sidebar */}
            <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
              <h3 className="font-bold text-navy text-sm uppercase tracking-wider border-b border-line pb-2.5">
                Your Service Request
              </h3>
              
              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-muted block">Service:</span>
                  <span className="font-semibold text-navy">{currentRequest.service} · {currentRequest.urgent ? 'Emergency' : 'Not an emergency'}</span>
                </div>
                <div>
                  <span className="text-muted block">Problem Description:</span>
                  <span className="text-ink">{currentRequest.problem}</span>
                </div>
                <div>
                  <span className="text-muted block">Area:</span>
                  <span className="font-semibold text-navy">{currentRequest.area}{currentRequest.detailedAddress ? ` · ${currentRequest.detailedAddress}` : ''}</span>
                </div>
                <div>
                  <span className="text-muted block">Preferred Schedule:</span>
                  <span className="font-semibold text-navy">{currentRequest.preferredSchedule}</span>
                </div>
                <div>
                  <span className="text-muted block">Uploaded Media:</span>
                  <span className="font-semibold text-navy">{currentRequest.photoCount} photos · {currentRequest.videoCount} videos
                    {currentRequest.media.map((media, index) => (
                      <a key={media.id} className="ml-2 font-semibold text-brand hover:underline" href={/^https:\/\//i.test(media.fileUrl) ? media.fileUrl : undefined} target="_blank" rel="noopener noreferrer">{media.mediaType === 'PHOTO' ? 'Photo' : 'Video'} {index + 1}</a>
                    ))}
                  </span>
                </div>
              </div>

              <div className="rounded-lg bg-navy-light/50 p-3 text-[11px] text-muted border border-line">
                🔒 <b>Privacy Notice:</b> Providers can only see your general area. Your exact street address and phone number are only revealed after you choose a provider.
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 3: OFFER DETAIL & RELIABILITY PROFILE (offer in prototype)           */}
      {/* ========================================================================= */}
      {currentView === 'offer_detail' && !selectedProvider && (
        <div className="space-y-6"><p className="text-sm text-muted">{offersFailure || (offersLoading ? 'Loading offers…' : 'Offer unavailable.')}</p><button type="button" onClick={() => setCurrentView('offers')}>← Back to All Offers</button></div>
      )}
      {currentView === 'offer_detail' && selectedProvider && (
        <div className="space-y-6">
          <div>
            <button
              type="button"
              onClick={() => setCurrentView('offers')}
              className="text-xs font-semibold text-brand hover:underline flex items-center gap-1 cursor-pointer"
            >
              ← Back to All Offers
            </button>
          </div>

          {/* Provider Profile Header */}
          <div className={`rounded-xl border bg-white p-6 shadow-2xs space-y-6 ${isSelectedOffer ? 'border-emerald-700 ring-2 ring-emerald-700' : 'border-line'}`}>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-line pb-6">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-navy text-2xl font-bold text-white shadow-xs">
                  {selectedProvider.profilePhotoUrl ? <img src={selectedProvider.profilePhotoUrl} alt="" className="h-full w-full rounded-full object-cover" /> : selectedProvider.name.charAt(0)}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-xl font-bold text-navy">{selectedProvider.name}</h2>
                    <span hidden={!selectedProvider.isVerified} className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      ✓ Fixly Verified
                    </span>
                  </div>
                  <p className="text-xs text-muted mt-0.5">
                    {selectedProvider.trade} · {isSelectedOffer ? 'Job Confirmed' : cancelled && selectedProvider.status === 'PENDING' ? 'Pending at cancellation' : offerStatusLabels[selectedProvider.status]} · {typeof selectedProvider.rating === 'number' ? `★ ${selectedProvider.rating.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : selectedProvider.rating} ({selectedProvider.reviewsCount} reviews) · {selectedProvider.jobsCompleted} jobs completed
                  </p>
                  <p className="mt-2 text-sm font-semibold text-navy">{providerScoreText(selectedProvider.performance)}</p>
                </div>
              </div>

              <div className="flex gap-2 w-full sm:w-auto">
                <Link
                  to={ROUTES.messages}
                  className="flex-1 sm:flex-none rounded-xl border border-line px-5 py-2.5 text-center text-xs font-bold text-navy hover:bg-slate-50 transition-colors"
                >
                  💬 Chat
                </Link>
              </div>
            </div>

            {isSelectedOffer && <SelectedProviderBadge />}

            {/* Offer Key Metrics Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-page p-3.5 border border-line">
                <span className="text-xs text-muted block">Quoted Price</span>
                <span className="text-lg font-black text-brand">PKR {selectedProvider.displayPrice}</span>
              </div>
              <div className="rounded-xl bg-page p-3.5 border border-line">
                <span className="text-xs text-muted block">Quoted ETA · Estimate, not a guarantee</span>
                <span className="text-sm font-bold text-navy">{selectedProvider.timeSlot}</span>
                <p className="text-sm font-semibold">Warranty: {selectedProvider.warrantyLabel}</p>
              </div>
              <div className="rounded-xl bg-page p-3.5 border border-line col-span-2 sm:col-span-1">
                <span className="text-xs text-muted block">Repair Warranty</span>
                <span className="text-sm font-bold text-emerald-700">Not available</span>
              </div>
            </div>

            {/* Provider Message */}
            {selectedProvider.message && (
              <div className="rounded-xl bg-blue-50/60 border border-blue-200 p-4">
                <span className="text-xs font-bold text-brand uppercase tracking-wider block mb-1">
                  Provider Message:
                </span>
                <p className="text-sm text-ink italic">"{selectedProvider.message}"</p>
              </div>
            )}

            {/* Provider Reliability Profile Table */}
            <div>
              <h3 className="text-base font-bold text-navy mb-3">Provider Reliability Profile</h3>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="bg-page border-b border-line text-muted font-bold uppercase">
                    <tr>
                      <th className="p-3 w-1/3">Reliability Metric</th>
                      <th className="p-3">Verified Record</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-ink">
                    <tr>
                      <td className="p-3 font-semibold text-navy">Completed Jobs</td>
                      <td className="p-3">{selectedProvider.jobsCompleted} completed jobs</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Customer Rating</td>
                      <td className="p-3 text-amber-600 font-bold">{typeof selectedProvider.rating === 'number' ? `★ ${selectedProvider.rating.toLocaleString(undefined, { maximumFractionDigits: 2 })} average from ${selectedProvider.reviewsCount} customer reviews` : 'No Reviews Yet'}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Punctuality</td>
                      <td className="p-3">{selectedProvider.reliability}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Verified Skills</td>
                      <td className="p-3">{selectedProvider.skills.join(', ') || 'No approved skills available'}</td>
                    </tr>
                    <tr>
                      <td className="p-3 font-semibold text-navy">Work History</td>
                      <td className="p-3">{selectedProvider.workHistory.join(' · ')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <section aria-label="Customer reviews" className="space-y-3">
              <h3 className="text-base font-bold text-navy">Customer Reviews</h3>
              <ProviderReviewList key={`${user.id}-${selectedProvider.providerId}`} providerId={selectedProvider.providerId} />
            </section>

            <div className="flex flex-col gap-3 border-t border-line pt-4 sm:items-end">
              {winningBidId && !isSelectedOffer && (
                <p className="text-sm font-medium text-navy">This job has already been assigned to another provider.</p>
              )}
              <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setCurrentView('offers')}
                  className="min-h-12 rounded-xl border border-line px-5 py-3 text-sm font-bold text-navy hover:bg-slate-50"
                >
                  Back to Offers
                </button>
                {!winningBidId && !cancelled && (canChooseProvider || selecting) && (
                  <button
                    type="button"
                    disabled={!canChooseProvider}
                    onClick={() => {
                      if (!canChooseProvider || selectionInFlight.current) return;
                      setSelection(null);
                      setSelectionTarget({
                        ownerId: user.id, requestId: selectedId, bidId: selectedProvider.id,
                        name: selectedProvider.name, price: selectedProvider.displayPrice, service: currentRequest.service,
                      });
                    }}
                    className="min-h-12 w-full rounded-xl bg-brand px-6 py-3 text-base font-bold text-white hover:bg-[#1648a0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50 sm:w-auto"
                  >
                    Choose This Provider
                  </button>
                )}
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: CANCEL REQUEST                                                   */}
      {/* ========================================================================= */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="cancel-request-title" aria-describedby="cancel-request-description"
            onKeyDown={event => { if (event.key === 'Escape' && !cancelling) setCancelTarget(null); }}
            className="w-full max-w-[420px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h2 id="cancel-request-title" className="text-lg font-bold text-navy border-b border-line pb-3">
              Cancel Repair Request?
            </h2>
            <p className="text-sm font-semibold text-navy break-words">{cancelTarget.service} · {cancelTarget.description}</p>
            <p id="cancel-request-description" className="text-sm text-muted">
              Are you sure you want to cancel this repair request? Service providers will no longer be able to bid, and existing pre-booking conversations will become read-only.
            </p>
            {cancelState?.error && <p role="alert" className="text-xs text-danger">{cancelState.error}</p>}
            <div className="flex gap-2 pt-2">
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
          </div>
        </div>
      )}
      {showSelectionDialog && (
        <dialog ref={selectionDialog} aria-labelledby="provider-selection-title" aria-describedby="provider-selection-description"
          onCancel={event => {
            event.preventDefault();
            if (!selecting) setSelectionTarget(null);
          }}
          className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-[420px] rounded-2xl bg-white p-6 shadow-xl backdrop:bg-black/50">
          <div className="space-y-4">
            <h2 id="provider-selection-title" className="text-lg font-bold text-navy">Confirm Provider Selection</h2>
            <p className="break-words text-sm font-semibold text-navy">{selectionTarget.name} · PKR {selectionTarget.price} · {selectionTarget.service}</p>
            <p id="provider-selection-description" className="text-sm text-muted">Confirming will assign this repair request to the selected provider.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" autoFocus disabled={selecting} onClick={() => setSelectionTarget(null)}
                className="flex-1 rounded-xl border border-line px-4 py-2.5 text-sm font-semibold text-navy">Cancel</button>
              <button type="button" disabled={!canChooseProvider} onClick={confirmSelection}
                className="flex-1 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {selecting ? 'Confirming…' : 'Confirm Selection'}
              </button>
            </div>
          </div>
        </dialog>
      )}

    </div>
  );
}
