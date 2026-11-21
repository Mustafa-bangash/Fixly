import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { acceptRepairRequestOffer, cancelRepairRequest, getMyRepairRequest } from '../../api/repairRequestApi.js';
import { groupCustomerRequests, isUnbookedBiddingRequest, loadAllMyRepairRequestOffers, offerPresentation, offersError, loadAllMyRepairRequests, requestDate, requestError, requestPresentation, validRequest } from '../../utils/customerRequests.js';
import { Link, useLocation, useNavigate } from 'react-router-dom';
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
  const currentRequest = detailMatches ? requestPresentation(detail.request) : null;
  const unsupportedAction = () => window.alert('This action is not available yet. No changes have been made.');

  // Navigation / View states matching prototype: 'list' | 'offers' | 'offer_detail' | 'job_tracking' | 'payment' | 'rating' | 'thank_you'
  const [currentView, setCurrentView] = useState(initialRequestId ? 'offers' : 'list');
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
  const providers = offersMatch ? offersState.offers.map(offerPresentation) : [];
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
  const confirmedName = winningOffer?.name || (!context ? selectionState?.confirmed?.name : null);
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
  const [showConfirmModal, setShowConfirmModal] = useState(false);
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
  const [showProblemModal, setShowProblemModal] = useState(false);
  const reportFlagged = false;

  // Active Job tracking stage (0 to 4)
  // 0: Provider confirmed
  // 1: Provider is on the way
  // 2: Provider arrived (Identity check)
  // 3: Work in progress
  // 4: Work completed
  const jobStage = 0;

  // Payment states
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('JazzCash');
  const isPaid = false;

  // Rating states
  const [userRating, setUserRating] = useState(5);
  const [userComment, setUserComment] = useState('');

  // Ranking badges stay hidden: historical offers are not a hiring comparison set.
  const getProviderBadges = () => [];

  const handleSiteVisit = unsupportedAction;
  const handleConfirmProvider = unsupportedAction;
  const handlePaySubmit = (event) => { event.preventDefault(); unsupportedAction(); };
  const handleRatingSubmit = (event) => { event.preventDefault(); unsupportedAction(); };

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
                        Emergency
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
                            <span className="font-bold text-amber-600">{typeof p.rating === 'number' ? `★ ${p.rating}` : p.rating}</span>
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
                    {selectedProvider.trade} · {isSelectedOffer ? 'Job Confirmed' : cancelled && selectedProvider.status === 'PENDING' ? 'Pending at cancellation' : offerStatusLabels[selectedProvider.status]} · {typeof selectedProvider.rating === 'number' ? `★ ${selectedProvider.rating}` : selectedProvider.rating} ({selectedProvider.reviewsCount} reviews) · {selectedProvider.jobsCompleted} jobs completed
                  </p>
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
                <span className="text-xs text-muted block">Quoted ETA</span>
                <span className="text-sm font-bold text-navy">{selectedProvider.timeSlot}</span>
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
                      <td className="p-3 text-amber-600 font-bold">{typeof selectedProvider.rating === 'number' ? `★ ${selectedProvider.rating} average from ${selectedProvider.reviewsCount} customer reviews` : 'Not rated'}</td>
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

            {/* Customer Reviews Section */}
            <div>
              <h3 className="text-base font-bold text-navy mb-3">Recent Customer Reviews</h3>
              <div className="space-y-3">
                <p className="text-xs text-muted">Public reviews are not available.</p>
                {selectedProvider.reviews.map((rev, idx) => (
                  <div key={idx} className="rounded-xl border border-line p-3.5 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-navy">{rev.name}</span>
                      <span className="text-amber-500 font-bold">{'★'.repeat(rev.stars)}</span>
                    </div>
                    <p className="text-xs text-muted">{rev.service} · {rev.date}</p>
                    <p className="text-xs text-ink pt-1">{rev.text}</p>
                  </div>
                ))}
              </div>
            </div>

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
      {/* VIEW 4: ACTIVE JOB TRACKING (5 STAGES) (job in prototype)                 */}
      {/* ========================================================================= */}
      {currentView === 'job_tracking' && selectedProvider && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-navy">Live Job Tracking</h1>
              <p className="mt-1 text-sm text-muted">{currentRequest.service}</p>
            </div>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              Active Job
            </span>
          </div>

          {/* 5-Stage Stepper */}
          <div className="rounded-xl border border-line bg-white p-5 shadow-2xs">
            <h3 className="text-xs font-bold text-muted uppercase tracking-wider mb-4">Job Status Progress</h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-center text-xs">
              {[
                '1. Provider Confirmed',
                '2. On The Way',
                '3. Provider Arrived',
                '4. Work in Progress',
                '5. Work Completed'
              ].map((stName, idx) => (
                <div
                  key={idx}
                  className={`p-2.5 rounded-lg border font-semibold transition-all ${
                    idx < jobStage
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                      : idx === jobStage
                      ? 'border-brand bg-brand-light text-brand shadow-xs ring-2 ring-brand/20'
                      : 'border-line bg-page text-muted'
                  }`}
                >
                  {idx < jobStage ? `✓ ${stName}` : stName}
                </div>
              ))}
            </div>

            {/* Prototype Stage Simulation Control Pill */}
            <div className="mt-4 pt-3 border-t border-line flex items-center justify-between flex-wrap gap-2 text-xs">
              <span className="text-muted">Interactive Demo Stage Control:</span>
              <div className="flex gap-1.5">
                {[0, 1, 2, 3, 4].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={unsupportedAction}
                    className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer transition-colors ${
                      jobStage === s ? 'bg-navy text-white' : 'bg-slate-100 text-ink hover:bg-slate-200'
                    }`}
                  >
                    Stage {s + 1}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
            
            {/* Left: Current Stage Card */}
            <div className="space-y-4">
              
              {/* STAGE 0: Provider Confirmed */}
              {jobStage === 0 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 font-bold text-lg">
                      ✓
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">You Selected {selectedProvider.name}</h2>
                      <p className="text-xs text-muted">The provider has confirmed your booking and is preparing equipment.</p>
                    </div>
                  </div>
                  <div className="rounded-lg bg-page p-4 border border-line space-y-2 text-xs">
                    <p className="font-semibold text-navy">Next Step:</p>
                    <p className="text-muted">The provider will leave shortly to reach your location in {currentRequest.area}.</p>
                  </div>
                  <button
                    type="button"
                    onClick={unsupportedAction}
                    className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                  >
                    Simulate: Provider Leaves & Travels →
                  </button>
                </div>
              )}

              {/* STAGE 1: Provider is On The Way (Map View) */}
              {jobStage === 1 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div>
                    <h2 className="text-lg font-bold text-navy">{selectedProvider.name} is on the way!</h2>
                    <p className="text-xs text-muted">Estimated arrival in approximately 18 minutes.</p>
                  </div>

                  {/* SVG Route Map from Fixly Prototype */}
                  <div className="overflow-hidden rounded-xl border border-line bg-slate-100">
                    <svg className="w-full h-[220px]" viewBox="0 0 400 220" role="img" aria-label={`Map showing ${selectedProvider.name} on the way`}>
                      <rect width="400" height="220" fill="#E8EEF4"/>
                      <path d="M0 70h400M0 150h400M90 0v220M250 0v220M330 0v220" stroke="#fff" strokeWidth="10"/>
                      <path d="M60 190 L90 150 L250 150 L250 70 L330 70" fill="none" stroke="#1D5DC8" strokeWidth="4" strokeDasharray="8 6"/>
                      <circle cx="60" cy="190" r="14" fill="#0B2A4A"/>
                      <text x="60" y="195" textAnchor="middle" fontSize="12" fontFamily="Arial" fill="#fff" fontWeight="bold">
                        {selectedProvider.profilePhotoUrl ? <img src={selectedProvider.profilePhotoUrl} alt="" className="h-full w-full rounded-full object-cover" /> : selectedProvider.name.charAt(0)}
                      </text>
                      <path d="M330 70m-9 0a9 9 0 1 1 18 0c0 9-9 20-9 20s-9-11-9-20z" fill="#B42318"/>
                      <text x="330" y="58" textAnchor="middle" fontSize="12" fontFamily="Arial" fill="#1B2433" fontWeight="bold">
                        {currentRequest.area}
                      </text>
                    </svg>
                  </div>
                  <p className="text-xs text-muted">
                    Live GPS simulation: technician is driving along Murree Road toward your sector.
                  </p>

                  <button
                    type="button"
                    onClick={unsupportedAction}
                    className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                  >
                    Simulate: Provider Arrives at Door →
                  </button>
                </div>
              )}

              {/* STAGE 2: Provider Arrived & Identity Check */}
              {jobStage === 2 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 text-brand font-bold text-lg">
                      📍
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">Provider Has Arrived!</h2>
                      <p className="text-xs text-muted">Please verify the technician's identity before inviting them inside.</p>
                    </div>
                  </div>

                  {reportFlagged && (
                    <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-xs font-semibold text-danger">
                      ⚠️ Your safety report was sent to Fixly Dispatch. Do not allow work to start if you feel unsafe.
                    </div>
                  )}

                  {/* Safety Identity Card */}
                  <div className="rounded-xl border-2 border-brand/30 bg-brand-light/30 p-5 space-y-3">
                    <h3 className="text-xs font-bold text-navy uppercase tracking-wider">
                      Identity Verification Checklist
                    </h3>
                    <div className="flex items-center gap-4">
                      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-navy text-xl font-bold text-white">
                        {selectedProvider.profilePhotoUrl ? <img src={selectedProvider.profilePhotoUrl} alt="" className="h-full w-full rounded-full object-cover" /> : selectedProvider.name.charAt(0)}
                      </div>
                      <div className="text-xs space-y-1">
                        <p className="text-sm font-bold text-navy">{selectedProvider.name}</p>
                        <p className="text-muted">Fixly ID: <b className="text-ink">FX-P8821</b></p>
                        <p className="text-emerald-700 font-semibold">✓ Verified CNIC & Background Check on File</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={unsupportedAction}
                      className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                    >
                      ✓ Verify & Allow Work to Start
                    </button>
                    <button
                      type="button"
                      onClick={unsupportedAction}
                      className="rounded-xl border border-red-300 bg-white px-4 py-2.5 text-xs font-bold text-danger hover:bg-red-50 cursor-pointer"
                    >
                      Report Identity Mismatch
                    </button>
                  </div>
                </div>
              )}

              {/* STAGE 3: Work in Progress */}
              {jobStage === 3 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-700 font-bold text-lg animate-pulse">
                      ⚙️
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">Work in Progress</h2>
                      <p className="text-xs text-muted">Identity verified. {selectedProvider.name} is currently working on your repair.</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-line bg-page p-4 space-y-3">
                    <h3 className="text-xs font-bold text-navy uppercase">Initial Diagnosis & Photos</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg bg-white border border-line p-3 text-center">
                        <span className="text-2xl">📸</span>
                        <p className="text-xs font-semibold text-navy mt-1">Before Repair Photo</p>
                        <p className="text-[11px] text-muted">Uploaded by technician</p>
                      </div>
                      <div className="rounded-lg bg-white border border-line p-3 text-center">
                        <span className="text-2xl">🔍</span>
                        <p className="text-xs font-semibold text-navy mt-1">Inspection Note</p>
                        <p className="text-[11px] text-muted">Refrigerant low; coils cleaned</p>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={unsupportedAction}
                    className="rounded-xl bg-brand px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] cursor-pointer"
                  >
                    Simulate: Provider Marks Completed →
                  </button>
                </div>
              )}

              {/* STAGE 4: Work Completed */}
              {jobStage === 4 && (
                <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 font-bold text-lg">
                      ✓
                    </span>
                    <div>
                      <h2 className="text-lg font-bold text-navy">Your Provider Marked the Job as Completed</h2>
                      <p className="text-xs text-muted">Please inspect the repair before approving final payment.</p>
                    </div>
                  </div>

                  {/* Summary & Proof Cards */}
                  <div className="rounded-xl border border-line bg-page p-4 space-y-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted">Work Summary:</span>
                      <span className="font-semibold text-navy text-right">{selectedProvider.workSummary}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Final Amount:</span>
                      <span className="font-black text-brand text-sm">PKR {selectedProvider.displayPrice}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Warranty Included:</span>
                      <span className="font-bold text-emerald-700">{selectedProvider.warrantyDays} Days Fixly Warranty</span>
                    </div>
                  </div>

                  {/* Before / After Photo Proof */}
                  <div>
                    <h3 className="text-xs font-bold text-navy uppercase mb-2">Repair Proof Photos</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg border border-line bg-white p-3 text-center">
                        <div className="h-24 bg-slate-100 rounded flex items-center justify-center text-xs text-muted font-medium">
                          [ Before Photo ]
                        </div>
                        <span className="text-xs font-semibold text-navy mt-1.5 block">Before Repair</span>
                      </div>
                      <div className="rounded-lg border border-line bg-white p-3 text-center">
                        <div className="h-24 bg-emerald-50 rounded flex items-center justify-center text-xs text-emerald-700 font-medium">
                          [ After Photo - Repaired ]
                        </div>
                        <span className="text-xs font-semibold text-emerald-700 mt-1.5 block">After Repair</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row gap-3">
                    <button
                      type="button"
                      onClick={() => unsupportedAction()}
                      className="flex-1 rounded-xl bg-brand py-3 text-center text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                    >
                      Yes, Job is Complete (Proceed to Payment) →
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowProblemModal(true)}
                      className="rounded-xl border border-red-300 px-4 py-3 text-xs font-bold text-danger hover:bg-red-50 cursor-pointer"
                    >
                      There is a problem
                    </button>
                  </div>
                </div>
              )}

            </div>

            {/* Right: Selected Provider Sidebar */}
            <div className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-3 border-b border-line pb-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-navy text-sm font-bold text-white">
                  {selectedProvider.profilePhotoUrl ? <img src={selectedProvider.profilePhotoUrl} alt="" className="h-full w-full rounded-full object-cover" /> : selectedProvider.name.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-navy">{selectedProvider.name}</h3>
                  <p className="text-xs text-emerald-700 font-semibold">✓ Fixly Verified</p>
                  <p className="text-xs text-muted">★ {selectedProvider.rating} · {selectedProvider.jobsCompleted} jobs</p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Agreed Price:</span>
                  <span className="font-bold text-brand">PKR {selectedProvider.displayPrice}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Time Slot:</span>
                  <span className="font-semibold text-navy">{selectedProvider.timeSlot}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Location:</span>
                  <span className="font-semibold text-navy text-right">{currentRequest.area}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Warranty:</span>
                  <span className="font-semibold text-emerald-700">{selectedProvider.warrantyDays} Days</span>
                </div>
              </div>

              <div className="pt-2 border-t border-line flex gap-2">
                <Link
                  to={ROUTES.messages}
                  className="flex-1 rounded-lg border border-line py-2 text-center text-xs font-bold text-navy hover:bg-slate-50"
                >
                  💬 Chat
                </Link>
                <button
                  type="button"
                  onClick={unsupportedAction}
                  className="flex-1 rounded-lg bg-navy py-2 text-center text-xs font-bold text-white hover:bg-[#16406b] cursor-pointer"
                >
                  📞 Call
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 5: PAYMENT RECORDING (pay in prototype)                              */}
      {/* ========================================================================= */}
      {currentView === 'payment' && selectedProvider && (
        <div className="space-y-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => unsupportedAction()}
              className="text-xs font-semibold text-brand hover:underline flex items-center gap-1 cursor-pointer"
            >
              ← Back to Job Tracking
            </button>
          </div>

          <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-6 max-w-[650px] mx-auto">
            <div className="border-b border-line pb-4">
              <h1 className="text-2xl font-bold text-navy">Payment Recording</h1>
              <p className="mt-1 text-xs text-muted">
                Fixly tracks payment directly between you and {selectedProvider.name}.
              </p>
            </div>

            {/* Job Summary */}
            <div className="rounded-xl bg-page p-4 border border-line space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Service Completed:</span>
                <span className="font-semibold text-navy">{currentRequest.service}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Provider:</span>
                <span className="font-semibold text-navy">{selectedProvider.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Final Amount:</span>
                <span className="font-bold text-brand text-sm">PKR {selectedProvider.displayPrice}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Payment Status:</span>
                <span className={`font-bold ${isPaid ? 'text-emerald-700' : 'text-amber-600'}`}>
                  {isPaid ? '✓ Paid & Confirmed' : 'Pending Payment'}
                </span>
              </div>
            </div>

            <form onSubmit={handlePaySubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider">
                  Amount Paid (PKR)
                </label>
                <input
                  type="number"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(Number(e.target.value))}
                  disabled={isPaid}
                  className="mt-1.5 w-full rounded-lg border border-line px-3.5 py-2.5 text-sm font-bold text-ink outline-none focus:border-brand disabled:bg-slate-50"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-2">
                  Select Payment Method
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {['Cash', 'JazzCash', 'Easypaisa', 'Bank Transfer'].map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={isPaid}
                      onClick={() => setPaymentMethod(m)}
                      className={`p-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        paymentMethod === m
                          ? 'border-brand bg-brand-light text-brand shadow-xs'
                          : 'border-line bg-white text-muted hover:border-slate-400'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {!isPaid ? (
                <button
                  type="submit"
                  className="w-full rounded-xl bg-brand py-3 text-center text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                >
                  I Paid PKR {Number(paymentAmount).toLocaleString()} via {paymentMethod}
                </button>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-center">
                    <span className="text-emerald-800 font-bold text-sm">✓ Payment Recorded Successfully!</span>
                    <p className="text-xs text-muted mt-1">Receipt generated. Now leave a review for {selectedProvider.name}.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => unsupportedAction()}
                    className="w-full rounded-xl bg-brand py-3 text-center text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
                  >
                    Rate Your Service Provider →
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 6: SERVICE RATING & REVIEW (rate in prototype)                       */}
      {/* ========================================================================= */}
      {currentView === 'rating' && selectedProvider && (
        <div className="space-y-6 max-w-[600px] mx-auto">
          <div className="rounded-xl border border-line bg-white p-6 shadow-2xs space-y-6">
            <div className="text-center space-y-1">
              <h1 className="text-2xl font-bold text-navy">How was your service?</h1>
              <p className="text-xs text-muted">
                Rate your experience with <b>{selectedProvider.name}</b> for {currentRequest.service}
              </p>
            </div>

            {/* Interactive Star Rating */}
            <div className="flex justify-center gap-2 pt-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setUserRating(star)}
                  className="text-4xl transition-transform hover:scale-110 cursor-pointer focus:outline-none"
                >
                  {star <= userRating ? '★' : '☆'}
                </button>
              ))}
            </div>
            <p className="text-center text-xs font-bold text-amber-600">
              {userRating === 5 && 'Outstanding Service!'}
              {userRating === 4 && 'Very Good Service'}
              {userRating === 3 && 'Average Experience'}
              {userRating === 2 && 'Below Expectations'}
              {userRating === 1 && 'Unsatisfactory'}
            </p>

            {/* Review Comment Textarea */}
            <div>
              <label className="block text-xs font-bold text-navy uppercase tracking-wider mb-1.5">
                Feedback Comments (Optional)
              </label>
              <textarea
                rows={3}
                value={userComment}
                onChange={(e) => setUserComment(e.target.value)}
                placeholder="What did you like about the technician's work, punctuality, and behavior?"
                className="w-full rounded-xl border border-line p-3 text-xs text-ink outline-none focus:border-brand"
              />
            </div>

            <button
              type="button"
              onClick={handleRatingSubmit}
              className="w-full rounded-xl bg-brand py-3 text-center text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer shadow-xs"
            >
              Submit Rating & Complete
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 7: THANK YOU & COMPLETED CONFIRMATION (thanks in prototype)          */}
      {/* ========================================================================= */}
      {currentView === 'thank_you' && (
        <div className="space-y-6 max-w-[550px] mx-auto text-center py-8">
          <div className="rounded-2xl border border-line bg-white p-8 shadow-md space-y-4">
            <span className="flex h-16 w-16 mx-auto items-center justify-center rounded-full bg-emerald-100 text-3xl font-bold text-emerald-700">
              ✓
            </span>
            <h1 className="text-2xl font-bold text-navy">Thank You!</h1>
            <p className="text-sm text-muted">
              Your rating and payment confirmation have been recorded. Your job warranty is now active.
            </p>

            <div className="pt-4 flex flex-col sm:flex-row gap-3">
              <Link
                to={ROUTES.history}
                className="flex-1 rounded-xl bg-brand py-3 text-center text-xs font-bold text-white hover:bg-[#1648a0] transition-colors"
              >
                View in Repair History →
              </Link>
              <button
                type="button"
                onClick={() => {
                  setCurrentView('list');
                  setSelectedOffer(null);
                }}
                className="flex-1 rounded-xl border border-line py-3 text-center text-xs font-bold text-navy hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Back to Requests
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: CONFIRM PROVIDER SELECTION                                      */}
      {/* ========================================================================= */}
      {showConfirmModal && selectedProvider && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[460px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-bold text-navy border-b border-line pb-3">
              Confirm Provider Selection
            </h2>
            <p className="text-xs text-muted">
              You are about to hire <b>{selectedProvider.name}</b> for this job.
            </p>

            <div className="rounded-xl bg-page p-4 border border-line space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted">Selected Provider:</span>
                <span className="font-bold text-navy">{selectedProvider.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Quoted Price:</span>
                <span className="font-bold text-brand">PKR {selectedProvider.displayPrice}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Arrival Time:</span>
                <span className="font-semibold text-navy">{selectedProvider.timeSlot}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Warranty:</span>
                <span className="font-bold text-emerald-700">{selectedProvider.warrantyDays} Days</span>
              </div>
            </div>

            <p className="text-[11px] text-muted">
              Once confirmed, your contact number and exact address will be shared with the provider so they can travel to you.
            </p>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="flex-1 rounded-xl border border-line py-2.5 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmProvider}
                className="flex-1 rounded-xl bg-brand py-2.5 text-xs font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
              >
                Confirm Booking
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: REPORT A PROBLEM                                                 */}
      {/* ========================================================================= */}
      {showProblemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-[460px] rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-bold text-navy border-b border-line pb-3">
              Report an Issue with this Job
            </h2>
            <p className="text-xs text-muted">
              Fixly Support will step in to help resolve any dispute or quality issue.
            </p>

            <div className="space-y-2">
              {[
                'Work is incomplete or unsatisfactory',
                'Technician asked for extra unquoted money',
                'Damaged item or property',
                'Other reason'
              ].map((reason, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    unsupportedAction();
                    setShowProblemModal(false);
                  }}
                  className="w-full p-3 rounded-xl border border-line text-left text-xs font-semibold text-ink hover:border-danger hover:bg-red-50/50 transition-colors cursor-pointer"
                >
                  ⚠️ {reason}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowProblemModal(false)}
              className="w-full rounded-xl border border-line py-2 text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
            >
              Close
            </button>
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
