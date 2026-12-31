import CustomerBack from '../../components/common/CustomerBack.jsx';
import CustomerJourney from './CustomerJourney.jsx';
import { ConfirmedStage, TrackingLocation, TrackingOverview } from './CustomerTracking.jsx';
import CustomerBookingDetails, { WarrantySummary } from './CustomerBookingDetails.jsx';
import CustomerBookingList from './CustomerBookingList.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import WarrantyDetails from '../../components/WarrantyDetails.jsx';
import CashPayment from './CashPayment.jsx';
import { ratingText } from '../../utils/reviews.js';
import BookingReviewActions from '../../components/reviews/BookingReviewActions.jsx';
import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { bookingStatuses, getBooking, listBookings, serviceOutcomeLabels, startBooking, startJourney } from '../../api/bookingApi.js';
import { isProviderRequestId, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { formatDecimalPrice, requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { savedServicePoint } from '../../utils/serviceLocation.js';
import ProgressSteps from '../../components/ProgressSteps.jsx';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import LiveServiceTracking from './LiveServiceTracking.jsx';
import JourneyDecisionActions from './JourneyDecisionActions.jsx';
import { RepairEvidenceForm, SavedRepairEvidence } from './BeforeRepairEvidence.jsx';
import ProviderIdentity from './ProviderIdentity.jsx';
import { useBookingJourneyUpdates } from '../../hooks/useBookingJourneyUpdates.js';
import { clearLocationRecovery, readLocationRecovery } from '../../utils/locationConsentRecovery.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs';
const link = 'text-sm font-semibold text-brand hover:underline';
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

function EmergencySummary({ booking }) {
  if (!booking.request.isEmergency) return null;
  const minutes = booking.acceptedBid?.etaMinutes;
  return <div className="text-sm">
    <p className="font-bold text-danger">Emergency · {booking.request.emergencyType?.replaceAll('_', ' ').toLowerCase() || 'Urgent repair'}</p>
    {Number.isSafeInteger(minutes) && <p>Arrival estimate at bid time: {minutes} minutes. This is not a live ETA or a guarantee.</p>}
  </div>;
}

function BookingFacts({ booking }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="font-semibold text-navy">Agreed price</dt><dd className="wrap-break-word">PKR {formatDecimalPrice(booking.agreedPrice)}</dd></div>
      <div><dt className="font-semibold text-navy">Booking status</dt><dd>{bookingStatuses[booking.status]}</dd></div>
      <div><dt className="font-semibold text-navy">Confirmed on</dt><dd>{requestDate(booking.confirmedAt)}</dd></div>
      {booking.request.serviceArea && <div><dt className="font-semibold text-navy">Service area</dt><dd>{booking.request.serviceArea}</dd></div>}
    </dl>
  );
}

function StartBookingAction({ booking, actionType, onStart, onFailure }) {
  const journey = actionType === 'journey';
  const action = journey ? 'Start Journey' : 'Start Job';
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
      <button type="button" className={primaryButton}
        onClick={() => dialog.current?.showModal()}>{action}</button>
      <dialog ref={dialog} aria-labelledby="start-booking-title"
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-white p-5 text-ink backdrop:bg-black/50"
        onCancel={event => { if (inFlight.current) event.preventDefault(); }}>
        <h3 id="start-booking-title" className="text-lg font-bold text-navy">{journey ? 'Start travelling to the customer?' : 'Start this job?'}</h3>
        <p className="mt-2 text-sm">{journey ? 'The customer will see that you are on the way and when you left.' : 'The booking will move to In progress and record the start time.'}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2" aria-busy={pending}>
          <button type="button" className={button} disabled={pending} onClick={() => dialog.current?.close()}>Go Back</button>
          <button type="button" className={button} disabled={pending} onClick={confirmStart}>
            {pending ? 'Starting…' : 'Confirm Start'}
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
    title = 'Service Completed';
    description = 'The booking is recorded as completed.';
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

  const counterpart = provider ? booking.customer : booking.provider;
  const displayTime = provider ? requestDate : value => trackingTime.format(new Date(value));
  const stageStatus = (
    <div key={title} className={provider ? 'space-y-2 tracking-stage-enter' : 'min-w-0 space-y-1 tracking-stage-enter'} role="status">
      <h2 id="tracking-stage" className={provider ? 'text-xl font-bold text-navy' : 'text-xl font-bold tracking-tight text-navy sm:text-2xl'}>{title}</h2>
      {description && (provider || !travelling) && <p className="text-sm text-ink">{description}</p>}
      {!nextStep && booking.identityDecidedAt && booking.arrivedAt && <p className="text-sm text-muted">
        Arrived on <time dateTime={booking.arrivedAt}>{displayTime(booking.arrivedAt)}</time>
      </p>}
      {timestamp && <p className="text-sm text-muted">{!provider && travelling ? 'Departed' : timestampLabel} <time dateTime={timestamp}>{displayTime(timestamp)}</time></p>}
    </div>
  );
  const stage = (
    <section aria-labelledby="tracking-stage" className={`${panel} space-y-4 self-start empty:hidden`}>
      {provider && stageStatus}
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
    <div className="space-y-5 tracking-page-enter">
      <section aria-label="Service summary" className={`${panel} flex flex-wrap items-center justify-between gap-4`}>
        <div className="min-w-0 space-y-1">
          {role === 'customer' && <ServicePhoto name={booking.request.category.name} />}
          <h2 className="wrap-break-word text-lg font-bold text-navy">{booking.request.category.name}</h2>
          <EmergencySummary booking={booking} />
          <p className="wrap-break-word text-sm text-muted">{provider ? 'Customer' : 'Provider'} · {counterpart.fullName}</p>
          {role === 'provider' && <p className="wrap-break-word text-xs text-muted">Booking reference {booking.id}</p>}
          <ComplaintLink role={role} type="BOOKING" id={booking.id} />
        </div>
        <button type="button" className={button} onClick={onRefresh} disabled={refreshing}>
          {refreshing ? 'Refreshing…' : 'Refresh tracking'}
        </button>
      </section>
      {refreshFailed && <p role="alert" className="text-sm">Unable to refresh tracking. Please try again.</p>}
      <ProgressSteps label="Service journey progress" steps={steps} wrap />
      <div className={travelling ? 'grid items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'grid gap-5'}>
        {travelling && <LiveServiceTracking booking={booking} role={role} userId={userId} refreshing={refreshing} />}
        {stage}
        {!travelling && <ServiceDestination request={booking.request} />}
      </div>
    </div>
  );
}

function BookingDetails({ booking, role, userId, trackingPath, onStart, onFailure, onRefresh }) {
  const { request, acceptedBid } = booking;
  const isCustomer = role === 'customer';
  return (
    <article className={`${panel} space-y-5`}>
      <div>
        {role === 'customer' && <ServicePhoto name={request.category.name} />}
        <h2 className="wrap-break-word text-xl font-bold text-navy">{request.category.name}</h2>
        <p className="mt-2 whitespace-pre-wrap wrap-break-word text-sm">{request.description}</p>
      </div>
      <EmergencySummary booking={booking} />
      <BookingFacts booking={booking} />
      <WarrantyDetails warranty={booking.warranty} />
      <ComplaintLink role={role} type="BOOKING" id={booking.id} />
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold text-navy">{isCustomer ? 'Selected provider' : 'Customer'}</dt><dd>{isCustomer ? booking.provider.fullName : booking.customer.fullName}</dd>
          {isCustomer && <dd className="text-muted">{ratingText(booking.provider.rating)}</dd>}
        </div>
        {booking.startedAt && <div><dt className="font-semibold text-navy">Started on</dt><dd>{requestDate(booking.startedAt)}</dd></div>}
        {booking.completedAt && <div><dt className="font-semibold text-navy">Completed on</dt><dd>{requestDate(booking.completedAt)}</dd></div>}
      </dl>
      <BookingJourneySummary booking={booking} role={role} trackingPath={trackingPath} onStart={onStart} onFailure={onFailure} />
      {isCustomer && booking.status === 'COMPLETED' && <BookingReviewActions key={`${userId}-${booking.id}`}
        bookingId={booking.id} onSaved={onRefresh} />}
      <ServiceDestination request={request} />
      <section className="border-t border-line pt-4 text-sm">
        <h3 className="font-semibold text-navy">Accepted offer</h3>
        <p className="mt-1">Submitted on {requestDate(acceptedBid.createdAt)}</p>
        {!request.isEmergency && Number.isSafeInteger(acceptedBid.etaMinutes) && <p>Quoted ETA: {acceptedBid.etaMinutes} minutes</p>}
        {acceptedBid.note && <p className="mt-2 whitespace-pre-wrap wrap-break-word">{acceptedBid.note}</p>}
      </section>
    </article>
  );
}

function BookingJourneySummary({ booking, role, trackingPath, onStart, onFailure }) {
  const enrolled = booking.journeyStage != null;
  const travelling = booking.journeyStage === 'ON_THE_WAY';
  const actionType = bookingStartAction(booking, role);
  const canTrack = enrolled || booking.status === 'IN_PROGRESS' || Boolean(booking.serviceOutcome);
  if (!canTrack && !actionType) return null;

  return (
    <section className="space-y-3 rounded-xl border border-line bg-page p-4" aria-labelledby="journey-summary">
      <h3 id="journey-summary" className="font-semibold text-navy">{enrolled ? 'Service journey' : 'Repair start'}</h3>
      {canTrack && <p className="text-sm">{travelling ? 'On the Way' : booking.status === 'COMPLETED' ? 'Service Completed'
        : booking.serviceOutcome ? 'Service Outcome' : booking.status === 'IN_PROGRESS' ? 'Repair in Progress'
        : booking.identityDecision === 'MISMATCH' ? 'Identity Mismatch Reported'
          : booking.identityDecision === 'CONFIRMED' ? 'Provider Identity Confirmed'
            : booking.arrivedAt ? 'Provider Arrived' : 'Booking Confirmed'}
        {travelling && <> · <time dateTime={booking.journeyStartedAt}>{requestDate(booking.journeyStartedAt)}</time></>}
      </p>}
      {actionType && actionType !== 'evidence' && <StartBookingAction booking={booking} actionType={actionType} onStart={onStart} onFailure={onFailure} />}
      {canTrack && role === 'customer' &&
        <Link className={primaryButton} to={trackingPath}>Track Service</Link>}
      {(booking.journeyStartedAt || booking.startedAt) && role === 'provider' &&
        <Link className={primaryButton} to={trackingPath}>Continue Tracking</Link>}
      {booking.journeyStage === 'CONFIRMED' && role === 'provider' && !actionType &&
        <p className="text-sm text-muted">Journey start is currently unavailable.</p>}
    </section>
  );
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

function BookingList({ data, status, detailRoute, setPage, role }) {
  const { bookings, pagination } = data;
  const { page, totalPages, total } = pagination;
  const lastPage = Math.min(totalPages, PROVIDER_REQUEST_MAX_PAGE);
  if (!total) return <p role="status" className={panel}>{status ? 'No bookings match this status.' : 'You have no confirmed bookings yet.'}</p>;
  return (
    <>
      <ul className="space-y-4">
        {bookings.map(booking => (
          <li key={booking.id} className={`${panel} space-y-3`}>
            {role === 'customer' && <ServicePhoto name={booking.request.category.name} />}
            <h2 className="wrap-break-word text-lg font-bold text-navy">{booking.request.category.name}</h2>
            <EmergencySummary booking={booking} />
            <BookingFacts booking={booking} />
            <WarrantyDetails warranty={booking.warranty} />
      <ComplaintLink role={role} type="BOOKING" id={booking.id} />
            <Link className={link} to={generatePath(detailRoute, { bookingId: booking.id })}>View Booking</Link>
          </li>
        ))}
      </ul>
      {!bookings.length && <p role="status">This page is unavailable. Use Previous to return to your bookings.</p>}
      <nav className="flex flex-wrap items-center gap-3" aria-label="Booking pagination">
        <button type="button" className={button} disabled={page === 1} onClick={() => setPage(Math.min(page - 1, lastPage))}>Previous</button>
        <span className="text-sm text-muted">Page {page} of {lastPage}</span>
        <button type="button" className={button} disabled={page >= lastPage} onClick={() => setPage(page + 1)}>Next</button>
      </nav>
    </>
  );
}

function BookingContent({ role, bookingId, tracking, userId }) {
  const navigate = useNavigate();
  const heading = useRef(null);
  const dispatch = useDispatch();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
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
  const queryKey = `${page}:${status}:${attempt}`;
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
        const data = detail
          ? await getBooking(role, bookingId, controller.signal)
          : await listBookings(role, { page, status, signal: controller.signal });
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
  }, [bookingId, detail, dispatch, invalid, page, queryKey, refresh, role, status, tracking]);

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

  return (
    <div className={customerDetail || customerTracking ? 'mx-auto max-w-[1080px] space-y-4' : 'mx-auto max-w-[960px] space-y-5'}>
      {role === 'customer' && detail ? (
        customerTracking && !invalid
          ? <CustomerBack to={generatePath(detailRoute, { bookingId })} state={state}>Back to booking details</CustomerBack>
          : state?.requests
            ? <CustomerBack to={requestPath} state={{ requests: state.requests }}>{fromRequest ? 'Back to request details' : 'Back to My Requests'}</CustomerBack>
            : state?.warranties
              ? <CustomerBack to={ROUTES.customerWarranties} state={state}>Back to warranties</CustomerBack>
              : <CustomerBack to={listRoute} state={state}>Back to My Bookings</CustomerBack>
      ) : tracking && !invalid
        ? <Link className={link} to={generatePath(detailRoute, { bookingId })}>← Back to Booking Details</Link>
        : detail && <Link className={link} to={listRoute}>← Back to My Bookings</Link>}
      {!customerDetail && <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={tracking ? -1 : undefined} className={`text-2xl font-bold text-navy sm:text-3xl ${customerTracking ? 'outline-none' : ''}`}>{customerTracking ? 'Track service' : tracking ? 'Service Tracking' : detail ? 'Booking Details' : 'My Bookings'}</h1>
        {!detail && (
          <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-navy">
            Booking status
            <select className={button} value={status} onChange={event => { setPage(1); setStatus(event.target.value); }}>
              <option value="">All statuses</option>
              {Object.entries(bookingStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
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
            : detail ? <BookingDetails booking={result.data} role={role} userId={userId} trackingPath={trackingPath}
              onStart={handleStarted} onFailure={handleStartFailure} onRefresh={() => setRefresh(value => value + 1)} />
            : <BookingList role={role} data={result.data} status={status} detailRoute={detailRoute} setPage={setPage} />}
      {role === 'provider' && detail && result?.queryKey === queryKey && result.data?.serviceOutcome && !result.failed && !unavailable && !denied &&
        <CashPayment key={`${userId}-${bookingId}`} bookingId={bookingId} role={role} refresh={refresh} />}
    </div>
  );
}

export default function BookingsPage({ role, tracking = false }) {
  const { bookingId } = useParams();
  const userId = useSelector(selectCurrentUser)?.id;
  if (userId && role === 'customer' && bookingId === undefined && !tracking) return <CustomerBookingList key={userId} />;
  return userId && <BookingContent key={`${role}:${userId}:${bookingId ?? ''}`} role={role} bookingId={bookingId} tracking={tracking} userId={userId} />;
}
