import CustomerBack from '../../components/common/CustomerBack.jsx';
import CustomerJourney from './CustomerJourney.jsx';
import { ConfirmedStage, TrackingLocation, TrackingOverview } from './CustomerTracking.jsx';
import CustomerBookingDetails, { WarrantySummary } from './CustomerBookingDetails.jsx';
import CustomerBookingList from './CustomerBookingList.jsx';
import ProviderBookingList from './ProviderBookingList.jsx';
import CashPayment from './CashPayment.jsx';
import ProviderBookingDetails, { Customer } from './ProviderBookingDetails.jsx';
import BookingReviewActions from '../../components/reviews/BookingReviewActions.jsx';
import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getBooking, serviceOutcomeLabels, startBooking, startJourney } from '../../api/bookingApi.js';
import { isProviderRequestId } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { savedServicePoint } from '../../utils/serviceLocation.js';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import LiveServiceTracking from './LiveServiceTracking.jsx';
import JourneyDecisionActions from './JourneyDecisionActions.jsx';
import { RepairEvidenceForm, SavedRepairEvidence } from './BeforeRepairEvidence.jsx';
import ProviderIdentity from './ProviderIdentity.jsx';
import { useBookingJourneyUpdates } from '../../hooks/useBookingJourneyUpdates.js';
import { clearLocationRecovery, readLocationRecovery } from '../../utils/locationConsentRecovery.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs';
const button = 'min-h-10 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50 motion-safe:transition motion-safe:enabled:active:scale-[.98]';
const primaryButton = 'inline-flex min-h-10 items-center rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-navy motion-safe:transition motion-safe:active:scale-[.98]';

function bookingStartAction(booking, role) {
  if (role !== 'provider' || booking.status !== 'CONFIRMED' || booking.request.status !== 'CONFIRMED' ||
      booking.startedAt !== null || booking.completedAt !== null) return null;
  if (booking.journeyStage == null) return 'job';
  if (booking.identityDecision === 'CONFIRMED') return 'evidence';
  return booking.journeyStage === 'CONFIRMED' && booking.canStartJourney === true ? 'journey' : null;
}

const trackingTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', hour12: true });
const bookingMilestones = ['journeyStartedAt', 'arrivedAt', 'identityDecidedAt', 'startedAt', 'outcomeReportedAt', 'completedAt'];

function isEarlierBookingSnapshot(current, incoming) {
  // These timestamps persist once recorded. Disputes are authoritative even if earlier fields are absent.
  return current?.id === incoming.id && current.status !== 'DISPUTED' && incoming.status !== 'DISPUTED' &&
    bookingMilestones.some(field => current[field] != null && incoming[field] == null);
}

function StartBookingAction({ booking, actionType, onStart, onFailure, detail = false }) {
  const journey = actionType === 'journey';
  const action = detail ? (journey ? 'Start journey' : 'Start job') : journey ? 'Start Journey' : 'Start Job';
  const dialog = useRef(null);
  const inFlight = useRef(null);
  const [pending, setPending] = useState(false);

  useEffect(() => () => inFlight.current?.abort(), []);

  async function confirmStart() {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setPending(true);
    try {
      const started = await (journey ? startJourney : startBooking)(booking.id, booking.requestId, controller.signal);
      if (!controller.signal.aborted) {
        dialog.current?.close();
        onStart(started);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      dialog.current?.close();
      onFailure(error.response?.status, journey);
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div>
      <button type="button" className={detail ? primaryButton + ' min-h-11 justify-center max-sm:w-full' : primaryButton}
        onClick={() => dialog.current?.showModal()}>{action}</button>
      <dialog ref={dialog} aria-labelledby="start-booking-title"
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-white p-5 text-ink backdrop:bg-black/50"
        onCancel={event => { if (inFlight.current) event.preventDefault(); }}>
        <h3 id="start-booking-title" className="text-lg font-bold text-navy">{journey ? 'Start travelling to the customer?' : 'Start this job?'}</h3>
        <p className="mt-2 text-sm">{journey ? 'The customer will see that you are on the way and when you left.' : 'The booking will move to In progress and record the start time.'}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2" aria-busy={pending}>
          <button type="button" className={button} disabled={pending} onClick={() => dialog.current?.close()}>{detail ? 'Go back' : 'Go Back'}</button>
          <button type="button" className={button} disabled={pending} onClick={confirmStart}>
            {pending ? 'Starting…' : detail ? 'Confirm start' : 'Confirm Start'}
          </button>
        </div>
      </dialog>
    </div>
  );
}

function RepairOutcome({ booking, onDecision, onDecisionFailure }) {
  return (
    <section aria-labelledby="repair-outcome" className="space-y-3">
      <h2 id="repair-outcome" className="text-xl font-bold">Repair outcome</h2>
      <p>Reported outcome <strong>{serviceOutcomeLabels[booking.serviceOutcome]}</strong></p>
      {booking.provider.administrativelyVerified === false &&
        <p className="font-medium text-amber-800">Fixly verification pending for {booking.provider.fullName}</p>}
      {booking.completionConcernOpen
        ? <>
          <p role="status" className="font-medium text-danger">A concern has been recorded. Completion is blocked while it is open.</p>
          <Link className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
            to={generatePath(ROUTES.customerBookingDetail, { bookingId: booking.id })}>Manage payment in booking details</Link>
        </>
        : <>
          <p className="text-base font-semibold">Are you satisfied with the repair?</p>
          <JourneyDecisionActions bookingId={booking.id} role="customer" completion button={button}
            onSuccess={onDecision} onFailure={onDecisionFailure} />
        </>}
    </section>
  );
}

function CompletedService({ booking, refresh, onRefresh }) {
  const summary = (payment, warranty, paymentStatus) => <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">Cash payment</h2>
      {payment && <strong role="status" className={payment.status === 'Paid' ? 'text-emerald-800' : 'text-amber-800'}>{paymentStatus}</strong>}
    </div>
    {payment && <p className={payment.status === 'Paid' ? 'text-lg font-bold tabular-nums' : 'text-2xl font-bold tabular-nums sm:text-3xl'}>
      <span className="sr-only">{payment.status === 'Paid' ? 'Settled amount ' : 'Payable amount '}</span>PKR {formatDecimalPrice(payment.amount)}
    </p>}
    <WarrantySummary warranty={warranty ?? booking.warranty} />
  </>;
  return (
    <>
      {booking.serviceOutcome && <CashPayment bookingId={booking.id} role="customer" refresh={refresh} checkout renderSummary={summary} />}
      <div className="empty:hidden not-first:border-t not-first:border-line not-first:pt-5">
        <BookingReviewActions bookingId={booking.id} onSaved={onRefresh} checkout />
      </div>
    </>
  );
}

function BookingTracking({ booking, role, userId, refresh, onStart, onFailure, onDecision, onDecisionFailure, onRefresh, refreshing, refreshFailed }) {
  const [recordingOutcome, setRecordingOutcome] = useState(false);
  const reported = Boolean(booking.serviceOutcome);
  const travelling = booking.journeyStage === 'ON_THE_WAY' && (role === 'provider' || booking.status === 'CONFIRMED');
  const enrolled = booking.journeyStage != null;
  const arrived = Boolean(booking.arrivedAt);
  const awaitingIdentity = booking.journeyStage === 'ARRIVED';
  const identityConfirmed = booking.identityDecision === 'CONFIRMED';
  const mismatch = booking.identityDecision === 'MISMATCH';
  const completed = booking.status === 'COMPLETED';
  const repairing = booking.status === 'IN_PROGRESS';
  const confirmed = booking.status === 'CONFIRMED';
  const provider = role === 'provider';
  const waitingForRepair = !provider && confirmed && identityConfirmed && !booking.startedAt;
  const activeRepair = !provider && repairing && !reported;
  const nextStep = activeRepair ? 'Review service outcome' : waitingForRepair ? 'Repair in progress' : null;
  const actionType = bookingStartAction(booking, role);

  useEffect(() => {
    if (!arrived) return;
    const recovery = readLocationRecovery();
    if (recovery?.bookingId === booking.id && recovery.role === role && recovery.userId === userId) {
      clearLocationRecovery(recovery.lease);
    }
  }, [arrived, booking.id, role, userId]);

  const steps = [
    { label: 'Booking Confirmed', state: confirmed && !booking.journeyStartedAt ? 'current' : 'completed' },
    { label: 'On the Way', state: travelling ? 'current' : arrived ? 'completed' : enrolled ? 'upcoming' : 'unavailable' },
    { label: 'Arrival', state: arrived ? 'completed' : enrolled ? 'upcoming' : 'unavailable' },
    { label: 'Identity Verification', state: awaitingIdentity ? 'current' : identityConfirmed ? 'completed'
      : mismatch ? 'recorded' : enrolled ? 'upcoming' : 'unavailable' },
    { label: 'Repair in Progress', state: repairing && !reported ? 'current' : booking.startedAt
      ? completed || reported ? 'completed' : 'recorded' : confirmed && (!enrolled || identityConfirmed) ? 'upcoming' : 'unavailable' },
    { label: 'Service Outcome', state: reported ? completed ? 'completed' : 'current' : repairing ? 'upcoming' : 'unavailable' },
    { label: 'Service Completed', state: completed ? 'completed' : booking.completedAt
      ? 'recorded' : repairing || (!enrolled && confirmed) ? 'upcoming' : 'unavailable' },
  ];

  let title = 'Booking Confirmed';
  let description = provider ? 'Your offer was accepted.' : 'Your provider has been booked.';
  let timestampLabel = 'Confirmed on';
  let timestamp = booking.confirmedAt;

  if (travelling) {
    title = provider ? 'On the Way' : 'Your provider is on the way';
    description = provider ? 'Your departure has been recorded.' : 'Your provider has recorded their departure.';
    timestampLabel = 'Journey started on';
    timestamp = booking.journeyStartedAt;
  } else if (repairing && reported) {
    title = 'Service Outcome';
    description = booking.completionConcernOpen ? 'A concern has been recorded. Completion is blocked while it is open.'
      : provider ? 'Waiting for the customer to confirm completion.' : 'Your provider has reported the service outcome.';
    timestampLabel = 'Outcome reported on';
    timestamp = booking.outcomeReportedAt;
  } else if (repairing) {
    title = provider ? 'Repair in Progress' : 'Repair in progress';
    description = provider ? 'Your repair start has been recorded.' : null;
    timestampLabel = 'Started on';
    timestamp = booking.startedAt;
  } else if (completed) {
    title = 'Service completed';
    description = null;
    timestampLabel = 'Completed on';
    timestamp = booking.completedAt;
  } else if (waitingForRepair) {
    title = 'Identity confirmed';
    description = 'Waiting for your provider to start the repair.';
    timestampLabel = 'Confirmed';
    timestamp = booking.identityDecidedAt;
  } else if (!provider && confirmed && arrived && awaitingIdentity) {
    title = 'Your provider has arrived';
    description = 'Live location sharing has ended.';
    timestampLabel = 'Reported arrival';
    timestamp = booking.arrivedAt;
  } else if (arrived && confirmed) {
    title = identityConfirmed ? 'Provider Identity Confirmed' : mismatch ? 'Identity Mismatch Reported' : 'Provider Arrived';
    description = identityConfirmed
      ? (provider ? 'The customer confirmed your identity. Record the condition of the item or work area before starting repair.' : 'The provider is preparing to begin repair.')
      : mismatch
        ? (provider ? 'The customer reported an identity mismatch. Repair start is blocked.' : 'Repair start is blocked. Do not let anyone begin work.')
        : (provider ? 'Live location sharing ended. Wait for the customer to verify your identity.' : '');
    timestampLabel = booking.identityDecidedAt ? 'Decision recorded on' : 'Arrived on';
    timestamp = booking.identityDecidedAt ?? booking.arrivedAt;
  } else if (!confirmed) {
    title = 'Booking Disputed';
    description = 'The booking is recorded as disputed.';
    timestamp = null;
  }

  const displayTime = value => trackingTime.format(new Date(value));
  const stageStatus = (
    <div key={title} className={provider ? 'space-y-2 tracking-stage-enter' : 'min-w-0 space-y-1 tracking-stage-enter'} role="status">
      <h2 id="tracking-stage" className={provider ? 'text-xl font-bold text-navy' : 'text-xl font-bold tracking-tight text-navy sm:text-2xl'}>{title}</h2>
      {description && !provider && !travelling && <p className="text-sm text-ink">{description}</p>}
      {!provider && !nextStep && booking.identityDecidedAt && booking.arrivedAt && <p className="text-sm text-muted">
        Arrived on <time dateTime={booking.arrivedAt}>{displayTime(booking.arrivedAt)}</time>
      </p>}
      {timestamp && <p className="text-sm text-muted">{!provider && (travelling ? 'Departed' : timestampLabel)} <time dateTime={timestamp}>{displayTime(timestamp)}</time></p>}
    </div>
  );
  const stage = (
    <section aria-labelledby="tracking-stage" className={`${panel} space-y-4 self-start empty:hidden`}>
      {provider && <p className="text-sm text-muted"><span className="font-semibold text-navy">Customer</span> {booking.customer.fullName}</p>}
      {provider && description && <p className="text-sm text-muted">{description}</p>}
      {provider && booking.identityDecidedAt && booking.arrivedAt && <p className="text-sm text-muted">Arrived on <time dateTime={booking.arrivedAt}>{displayTime(booking.arrivedAt)}</time></p>}
      {provider && travelling && confirmed &&
        <JourneyDecisionActions bookingId={booking.id} role={role} button={button}
          onSuccess={onDecision} onFailure={onDecisionFailure} />}
      {!enrolled && <p className="text-sm text-muted">Travel tracking is unavailable for this booking.</p>}
      {provider && booking.journeyStage === 'CONFIRMED' && confirmed && !actionType &&
        <p className="text-sm text-muted">Journey start is currently unavailable.</p>}
      {actionType === 'journey' &&
        <StartBookingAction booking={booking} actionType={actionType} onStart={onStart} onFailure={onFailure} />}
      {actionType === 'evidence' && <RepairEvidenceForm booking={booking} button={button}
        onSaved={onStart} onAccessFailure={onFailure} onRefresh={onRefresh} />}
      {reported && <p className="text-sm">Reported outcome <strong>{serviceOutcomeLabels[booking.serviceOutcome]}</strong></p>}
      {provider && repairing && booking.startedAt && !reported && (recordingOutcome
        ? <RepairEvidenceForm after booking={booking} button={button}
          onSaved={onDecision} onAccessFailure={onFailure} onRefresh={onRefresh} />
        : <button type="button" className={button} onClick={() => setRecordingOutcome(true)}>Record Service Outcome</button>)}
      {provider && booking.startedAt && (enrolled || repairing || reported) && <SavedRepairEvidence bookingId={booking.id}
        button={button} onAccessFailure={onFailure} />}
      {provider && reported && <SavedRepairEvidence bookingId={booking.id} stage="after"
        button={button} onAccessFailure={onFailure} />}
    </section>
  );

  if (!provider && (completed || (repairing && reported))) {
    return (
      <>
        <TrackingOverview booking={booking} steps={steps} refreshing={refreshing} onRefresh={onRefresh} refreshFailed={refreshFailed}>
          <div role="status" className="space-y-1">
            <h2 id="tracking-stage" className="text-xl font-bold tracking-tight text-navy sm:text-2xl">
              {completed ? 'Service completed' : 'Service outcome'}
            </h2>
            {completed && booking.completedAt && <time className="block text-sm text-muted" dateTime={booking.completedAt}>
              {displayTime(booking.completedAt)}
            </time>}
          </div>
        </TrackingOverview>
        <div className="mx-auto max-w-2xl space-y-5 rounded-xl border border-line bg-white p-4 text-sm leading-relaxed text-navy [overflow-wrap:anywhere] sm:p-6 has-[>div:only-child:empty]:hidden">
          {completed
            ? <CompletedService key={`${userId}-${booking.id}`} booking={booking} refresh={refresh} onRefresh={onRefresh} />
            : <RepairOutcome booking={booking} onDecision={onDecision} onDecisionFailure={onDecisionFailure} />}
        </div>
      </>
    );
  }

  if (!provider) {
    const waiting = confirmed && (!enrolled || booking.journeyStage === 'CONFIRMED');
    const atArrival = confirmed && arrived && (awaitingIdentity || identityConfirmed || mismatch);
    const identity = <ProviderIdentity key={`${userId}-${booking.provider.id}`} provider={booking.provider}
      service={booking.request.category.name} showVerification={enrolled} travelling={travelling} atArrival={atArrival} compact={waitingForRepair || activeRepair}
      renderActions={confirmed && awaitingIdentity ? ready => (
        <JourneyDecisionActions bookingId={booking.id} role={role} button={button} identityReady={ready}
          onSuccess={onDecision} onFailure={onDecisionFailure} />
      ) : undefined} />;
    return (
      <div className="space-y-4 text-sm leading-relaxed tracking-page-enter [overflow-wrap:anywhere]">
        <TrackingOverview booking={booking} steps={steps} refreshing={refreshing} onRefresh={onRefresh} refreshFailed={refreshFailed}>
          {waiting ? <ConfirmedStage booking={booking} /> : stageStatus}
          {nextStep && <div className="flex flex-wrap items-center gap-x-5 text-sm">
            <p className="flex min-h-11 items-center gap-2 text-muted">Next
              <span aria-hidden="true">→</span>
              <strong className="font-semibold text-navy">{nextStep}</strong>
            </p>
            {booking.arrivedAt && <details className="text-muted">
              <summary className="cursor-pointer py-3 font-medium text-navy underline underline-offset-4">Arrival details</summary>
              <p>Reported arrival <time dateTime={booking.arrivedAt}>{displayTime(booking.arrivedAt)}</time></p>
            </details>}
          </div>}
        </TrackingOverview>
        {travelling ? (
          <CustomerJourney key={`${userId}-${booking.id}`} booking={booking} userId={userId} refreshing={refreshing}>
            {identity}
            <TrackingLocation request={booking.request} mapVisible />
          </CustomerJourney>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            {atArrival || activeRepair ? <>
              {identity}
              <TrackingLocation request={booking.request} addressOnly />
              {activeRepair && !enrolled && <p className="text-sm text-muted">Travel tracking is unavailable for this booking.</p>}
            </> : <>
              <div className="min-w-0 space-y-5 lg:col-start-1 lg:row-start-1">
                {!waiting && stage}
                <TrackingLocation request={booking.request} />
              </div>
              {identity}
            </>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 text-sm leading-relaxed tracking-page-enter [overflow-wrap:anywhere]">
      <TrackingOverview booking={booking} role="provider" steps={steps} refreshing={refreshing} onRefresh={onRefresh} refreshFailed={refreshFailed}>
        {stageStatus}
      </TrackingOverview>
      {completed ? <CompletedJourney booking={booking} refresh={refresh} onAccessFailure={onFailure} />
        : <div className={travelling ? 'grid items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'grid gap-5'}>
          {travelling && <LiveServiceTracking booking={booking} role={role} userId={userId} refreshing={refreshing} />}
          {stage}
          {!travelling && <ServiceDestination request={booking.request} />}
        </div>}
    </div>
  );
}

function CompletedJourney({ booking, refresh, onAccessFailure }) {
  const outcome = booking.serviceOutcome;
  const color = outcome === 'RESOLVED' ? 'text-emerald-800' : outcome === 'UNRESOLVED' ? 'text-danger' : 'text-amber-800';
  return <div className={'grid items-start gap-4 text-muted lg:gap-5 ' + (outcome ? 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : '')}>
    <div className="min-w-0 space-y-4 empty:hidden has-[>section:only-child>div:empty]:hidden">
      {outcome && <section className={panel}>
        <h2 className="text-lg font-bold text-navy">Repair outcome</h2>
        <p className={'mt-1 text-xl font-bold ' + color}>{serviceOutcomeLabels[outcome]}</p>
      </section>}
      {booking.startedAt && <section className={panel + ' space-y-3 has-[>div:empty]:hidden'}>
        <h2 className="text-lg font-bold text-navy">Repair evidence</h2>
        <div className="grid gap-4 sm:grid-cols-2 [&>section:only-child]:col-span-full">
          {['before', 'after'].map(stage => <SavedRepairEvidence key={stage} compact stage={stage}
            bookingId={booking.id} button={button} onAccessFailure={onAccessFailure} />)}
        </div>
      </section>}
    </div>
    <div className="min-w-0 space-y-4">
      {outcome && <CashPayment bookingId={booking.id} role="provider" refresh={refresh} journeySummary />}
      <Customer booking={booking} />
    </div>
  </div>;
}

function ServiceDestination({ request }) {
  const [showMap, setShowMap] = useState(false);
  const point = savedServicePoint(request);
  if (!request.detailedAddress && !request.landmark && !point) return null;
  return (
    <section className="space-y-3 border-t border-line pt-4 text-sm">
      <h3 className="font-semibold text-navy">Service destination</h3>
      {point && showMap && <ServiceMap serviceArea={request.serviceArea} point={point} />}
      {request.detailedAddress && <p className="whitespace-pre-wrap wrap-break-word">{request.detailedAddress}</p>}
      {request.landmark && <p className="wrap-break-word">Landmark: {request.landmark}</p>}
      {point && !showMap && <button type="button" className={button} onClick={() => setShowMap(true)}>Show service location on map</button>}
      {!point && <p className="text-muted">No map pin was saved for this address.</p>}
    </section>
  );
}

function TrackingSkeleton() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading service tracking…</span>
      <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
        <div className="h-20 rounded-xl bg-navy-light" />
        <div className="h-28 rounded-xl bg-navy-light" />
        <div className="h-56 rounded-xl bg-navy-light" />
      </div>
    </div>
  );
}

function BookingContent({ role, bookingId, tracking, userId }) {
  const navigate = useNavigate();
  const heading = useRef(null);
  const dispatch = useDispatch();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [startNotice, setStartNotice] = useState(null);
  const detail = bookingId !== undefined;
  const customerDetail = detail && !tracking && role === 'customer';
  const customerTracking = tracking && role === 'customer';
  const { state } = useLocation();
  const fromRequest = state?.requests && state.requestId;
  const requestPath = fromRequest ? `${ROUTES.requests}?request=${encodeURIComponent(state.requestId)}` : ROUTES.requests;
  const invalid = detail && !isProviderRequestId(bookingId);
  const queryKey = String(attempt);
  const listRoute = role === 'customer' ? ROUTES.customerBookings : ROUTES.providerBookings;
  const detailRoute = role === 'customer' ? ROUTES.customerBookingDetail : ROUTES.providerBookingDetail;
  const trackingRoute = role === 'customer' ? ROUTES.customerBookingTracking : ROUTES.providerBookingTracking;
  const trackingPath = detail && generatePath(trackingRoute, { bookingId });

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    async function load() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      try {
        const data = await getBooking(role, bookingId, controller.signal);
        if (!controller.signal.aborted) {
          setResult(current => ({
            queryKey,
            data: detail && current?.queryKey === queryKey && isEarlierBookingSnapshot(current.data, data)
              ? current.data : data,
            refresh,
          }));
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const httpStatus = error.response?.status;
        setResult(current => refresh > 0 && current?.queryKey === queryKey && current?.data &&
          ![401, 403, 404].includes(httpStatus)
          ? { ...current, refresh, refreshFailed: true } : { queryKey, failed: true, httpStatus });
        if (httpStatus === 401) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [bookingId, detail, dispatch, invalid, queryKey, refresh, role, tracking]);

  useBookingJourneyUpdates(detail && result?.queryKey === queryKey && result.data ? bookingId : null, setRefresh);

  useEffect(() => {
    if (tracking) heading.current?.focus();
  }, [tracking]);

  function handleStarted(started) {
    const travelled = started.journeyStage === 'ON_THE_WAY';
    setResult(current => ({ queryKey, refresh, data: {
      ...current.data, status: started.status, startedAt: started.startedAt,
      request: { ...current.data.request, status: started.request.status },
      ...(travelled && {
        journeyStage: started.journeyStage, journeyStartedAt: started.journeyStartedAt, canStartJourney: false,
      }),
    } }));
    setStartNotice(travelled ? null : { message: 'Job started.' });
    setRefresh(value => value + 1);
    if (travelled && !tracking) navigate(trackingPath);
  }

  function handleStartFailure(httpStatus, journey) {
    const action = journey ? 'journey' : 'job';
    if ([401, 403, 404].includes(httpStatus)) {
      setStartNotice(null);
      setResult({ queryKey, failed: true, httpStatus });
      if (httpStatus === 401) dispatch(restoreSession());
      return;
    }
    if (httpStatus === 409) {
      setStartNotice({ error: true, message: `The ${action} could not be started. Check the refreshed booking status.` });
      setAttempt(value => value + 1);
      return;
    }
    setStartNotice({ error: true, message: `Unable to confirm that the ${action} started. Please try again.` });
  }

  function handleDecision(updated) {
    setResult(current => current?.data ? { ...current, data: {
      ...current.data, ...updated,
      request: { ...current.data.request, ...updated.request },
    } } : current);
    setStartNotice(null);
    setRefresh(value => value + 1);
  }

  function handleDecisionFailure(httpStatus) {
    if ([401, 403, 404].includes(httpStatus)) {
      handleStartFailure(httpStatus);
      return;
    }
    setStartNotice({ error: true, message: httpStatus === 409
      ? 'This update conflicts with the current booking. Check the refreshed tracking status.'
      : 'Unable to verify that your update was saved. Check tracking and try again if needed.' });
    setRefresh(value => value + 1);
  }

  const loading = !invalid && result?.queryKey !== queryKey;
  const unavailable = invalid || (detail && result?.httpStatus === 404);
  const denied = [401, 403].includes(result?.httpStatus);
  const startAction = detail && !tracking && result?.data && bookingStartAction(result.data, role);

  return (
    <div className="mx-auto max-w-[1080px] space-y-4">
      {role === 'customer' && detail ? (
        customerTracking && !invalid
          ? <CustomerBack to={generatePath(detailRoute, { bookingId })} state={state}>Back to booking details</CustomerBack>
          : state?.requests
            ? <CustomerBack to={requestPath} state={{ requests: state.requests }}>{fromRequest ? 'Back to request details' : 'Back to My Requests'}</CustomerBack>
            : state?.warranties
              ? <CustomerBack to={ROUTES.customerWarranties} state={state}>Back to warranties</CustomerBack>
              : <CustomerBack to={listRoute} state={state}>Back to My Bookings</CustomerBack>
      ) : tracking && !invalid
        ? <CustomerBack to={generatePath(detailRoute, { bookingId })}>Back to booking details</CustomerBack>
        : detail && <CustomerBack to={listRoute}>Back to my bookings</CustomerBack>}
      {!customerDetail && <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={tracking ? -1 : undefined} className={detail && !tracking ? 'text-3xl font-bold tracking-tight text-navy' : `text-2xl font-bold text-navy sm:text-3xl ${tracking ? 'outline-none' : ''}`}>{customerTracking ? 'Track service' : tracking ? 'Service journey' : 'Booking details'}</h1>
      </header>}
      {startNotice && !unavailable && !denied && (
        <p role={startNotice.error ? 'alert' : 'status'} className={panel}>{startNotice.message}</p>
      )}
      {loading ? (tracking ? <TrackingSkeleton /> : <p role="status" className={panel}>Loading {detail ? 'booking details' : 'your bookings'}…</p>)
        : unavailable ? <p role="alert" className={panel}>This booking could not be found or accessed.</p>
          : result.failed ? (
            <div role="alert" className={`${panel} space-y-3`}>
              <p>{denied ? 'Your booking access could not be confirmed.' : 'Unable to load bookings. Please try again.'}</p>
              {!denied && <button type="button" className={button} onClick={() => setAttempt(value => value + 1)}>Retry</button>}
            </div>
          ) : tracking ? <BookingTracking refresh={refresh} booking={result.data} role={role} userId={userId} onStart={handleStarted} onFailure={handleStartFailure}
            onDecision={handleDecision} onDecisionFailure={handleDecisionFailure}
            onRefresh={() => setRefresh(value => value + 1)} refreshing={result.refresh !== refresh}
            refreshFailed={result.refreshFailed} />
            : customerDetail ? <CustomerBookingDetails booking={result.data} trackingPath={trackingPath}
              refresh={refresh} onRefresh={() => setRefresh(value => value + 1)} />
            : <ProviderBookingDetails key={queryKey} booking={result.data} trackingPath={trackingPath} refresh={refresh}
              start={['job', 'journey'].includes(startAction) &&
                <StartBookingAction detail booking={result.data} actionType={startAction}
                  onStart={handleStarted} onFailure={handleStartFailure} />} />}
      {role === 'provider' && tracking && detail && result?.queryKey === queryKey && result.data?.serviceOutcome && result.data.status !== 'COMPLETED' && !result.failed && !unavailable && !denied &&
        <CashPayment key={`${userId}-${bookingId}`} bookingId={bookingId} role={role} refresh={refresh} />}
    </div>
  );
}

export default function BookingsPage({ role, tracking = false }) {
  const { bookingId } = useParams();
  const userId = useSelector(selectCurrentUser)?.id;
  if (userId && bookingId === undefined && !tracking) {
    return role === 'customer' ? <CustomerBookingList key={userId} /> : <ProviderBookingList key={userId} />;
  }
  return userId && <BookingContent key={`${role}:${userId}:${bookingId ?? ''}`} role={role} bookingId={bookingId} tracking={tracking} userId={userId} />;
}
