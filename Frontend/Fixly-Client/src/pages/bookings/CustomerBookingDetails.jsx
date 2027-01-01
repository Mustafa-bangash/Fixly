import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { serviceOutcomeLabels } from '../../api/bookingApi.js';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import BookingReviewActions from '../../components/reviews/BookingReviewActions.jsx';
import ProviderReviewList from '../../components/reviews/ProviderReviewList.jsx';
import ProviderScoreProfile from '../../components/reviews/ProviderScoreProfile.jsx';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { savedServicePoint } from '../../utils/serviceLocation.js';
import { warrantyPresentation } from '../../utils/warranty.js';
import CashPayment from './CashPayment.jsx';

const panel = 'min-w-0 space-y-4 rounded-xl border border-line bg-white p-4 sm:p-5';
const heading = 'text-lg font-bold text-navy';
const secondary = 'inline-flex min-h-11 items-center font-semibold text-navy underline underline-offset-4';
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const date = value => dateFormat.format(new Date(value));

function serviceStage(booking) {
  const { status, serviceOutcome, identityDecision, journeyStage, completionConcernOpen } = booking;
  if (status === 'DISPUTED') return ['Booking disputed', 'This booking has been marked as disputed.'];
  if (status === 'COMPLETED') return ['Service completed', serviceOutcome && serviceOutcomeLabels[serviceOutcome], booking.completedAt, 'View service history'];
  if (status === 'IN_PROGRESS') {
    if (completionConcernOpen) return ['Concern reported', 'Completion is paused while the concern is open.', booking.outcomeReportedAt];
    if (serviceOutcome) return ['Outcome reported', `Your provider reported the repair as ${serviceOutcomeLabels[serviceOutcome].toLowerCase()}.`, booking.outcomeReportedAt, 'Review outcome'];
    return ['Repair in progress', 'Your provider has started the repair.', booking.startedAt];
  }
  if (identityDecision === 'MISMATCH') return ['Identity mismatch reported', 'The repair cannot start while the identity mismatch is unresolved.', booking.identityDecidedAt];
  if (identityDecision === 'CONFIRMED') return ['Provider identity confirmed', 'Your provider is preparing to start the repair.', booking.identityDecidedAt];
  if (journeyStage === 'ARRIVED') return ['Provider arrived', 'Check that the person who arrived is your assigned provider.', booking.arrivedAt, 'Verify provider'];
  if (journeyStage === 'ON_THE_WAY') return ['Provider on the way', 'Your provider has started the journey to your service location.', booking.journeyStartedAt];
  return ['Booking confirmed', journeyStage ? 'Track your provider’s journey and the progress of your repair.' : 'Your provider is booked for this service.'];
}

function CurrentStage({ booking, trackingPath }) {
  const { state } = useLocation();
  const [title, description, timestamp, action = 'Track service'] = serviceStage(booking);
  const canTrack = booking.journeyStage != null || booking.status === 'IN_PROGRESS' || Boolean(booking.serviceOutcome);
  return (
    <section className={panel} aria-labelledby="current-stage">
      <div role="status" className="space-y-1">
        <h2 id="current-stage" className="text-2xl font-bold tracking-tight text-navy">{title}</h2>
        {description && <p>{description}</p>}
        {timestamp && <time className="block text-muted" dateTime={timestamp}>{date(timestamp)}</time>}
      </div>
      {canTrack && <Link state={state} to={trackingPath} className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-brand px-6 font-semibold text-white hover:bg-navy sm:w-auto">{action}</Link>}
    </section>
  );
}

function Overview({ booking }) {
  const { request } = booking;
  return (
    <header className="grid grid-cols-[auto_minmax(0,1fr)_44px] items-center gap-x-2 gap-y-1 rounded-xl border border-line bg-white p-4 sm:gap-x-4 sm:p-5 [&>img]:h-11 [&>img]:w-16 sm:[&>img]:row-span-2 sm:[&>img]:h-14 sm:[&>img]:w-[84px]">
      <ServicePhoto name={request.category.name} />
      <h1 className="col-start-2 text-lg font-bold text-navy sm:self-end sm:text-2xl">{request.category.name}</h1>
      <div className="col-span-full row-start-2 sm:col-span-1 sm:col-start-2 sm:self-start">
        <p className="text-muted">Confirmed <time dateTime={booking.confirmedAt}>{date(booking.confirmedAt)}</time></p>
        {request.isEmergency && <p className="font-semibold text-danger">Emergency{request.emergencyType && ' · ' + request.emergencyType.replaceAll('_', ' ').toLowerCase()}</p>}
      </div>
      <details className="relative col-start-3 row-start-1 sm:row-span-2 sm:row-start-1" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }} onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary').focus();
        }
      }}>
        <summary aria-label="More booking actions" className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-navy hover:bg-page focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
          <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
        </summary>
        <div className="absolute right-0 z-10 w-56 max-w-[calc(100vw-5rem)] rounded-lg border border-line bg-white p-1 shadow-md [&_a]:flex [&_a]:min-h-11 [&_a]:rounded-md [&_a]:px-3 [&_a]:text-navy [&_a:hover]:bg-page">
          <ComplaintLink role="customer" type="BOOKING" id={booking.id} />
        </div>
      </details>
    </header>
  );
}

function YourProvider({ provider, service, completed }) {
  const [expanded, setExpanded] = useState(false);
  const initials = provider.fullName.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join('').toUpperCase();
  return (
    <section className={panel}>
      <h2 className={heading}>Your provider</h2>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div aria-hidden="true" className="relative grid size-12 shrink-0 place-items-center rounded-full bg-navy text-lg font-bold text-white">
          {initials}
          {provider.profilePhotoUrl && <img key={provider.profilePhotoUrl} src={provider.profilePhotoUrl} referrerPolicy="no-referrer" alt=""
            className="absolute inset-0 size-full rounded-full object-cover" onError={event => { event.currentTarget.hidden = true; }} />}
        </div>
        <div className="min-w-0 flex-1 basis-32">
          <p className="text-base font-bold text-navy">{provider.fullName}</p>
          <p className="text-muted">{service}</p>
          {completed && provider.administrativelyVerified === false && <p className="font-medium text-amber-800">Fixly verification pending</p>}
        </div>
        {provider.id && <button type="button" className={secondary} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? 'Hide provider details' : 'View provider details'}
        </button>}
      </div>
      {expanded && <div className="space-y-3 [&_button]:text-navy">
        <ProviderScoreProfile providerId={provider.id} />
        <ProviderReviewList providerId={provider.id} offerDetails />
      </div>}
    </section>
  );
}

function warrantyTerms(warranty) {
  if (warranty?.status === 'NOT_OFFERED') return 'No warranty';
  const days = warranty?.durationDays;
  if (!warranty?.status || !Number.isSafeInteger(days) || days <= 0) return null;
  return `${days} ${days === 1 ? 'day' : 'days'}${warranty.coverage === 'WORKMANSHIP_ONLY' ? ' · Workmanship only' : ''}`;
}

export function WarrantySummary({ warranty, sentenceCase = false, compact = false }) {
  const [now, setNow] = useState(() => Date.now());
  const terms = warrantyTerms(warranty);
  useEffect(() => {
    if (!warranty?.expiresAt || warranty.status !== 'ACTIVE') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [warranty]);
  if (!terms) return null;
  const panel = 'space-y-1 rounded-xl border border-line bg-white p-4 sm:p-5';
  if (warranty.status === 'NOT_OFFERED') return <p className={compact ? panel : 'text-muted'}>{terms}</p>;
  const view = warrantyPresentation(warranty, now);
  const active = view.status === 'Active';
  return (
    <section className={compact ? panel : 'space-y-1'}>
      {compact ? <h2 className="mb-2 text-lg font-bold text-navy">Warranty</h2> : <h3 className="font-semibold text-navy">Warranty</h3>}
      <p>{terms}</p>
      {(!warranty.expiresAt || active) && <p className="text-muted">{sentenceCase ? view.status[0] + view.status.slice(1).toLowerCase() : view.status}</p>}
      {warranty.expiresAt && <p>{active ? 'Expires' : 'Expired'} {date(warranty.expiresAt)}</p>}
      {active && warranty.activatedAt && warranty.expiresAt && <p>{view.remaining.replace(/^1 hours$/, '1 hour')} remaining</p>}
    </section>
  );
}

function BookingSummary({ booking, refresh }) {
  const summary = (payment, warranty, paymentStatus) => <>
    <h2 className={heading}>Booking summary</h2>
    <div>
      <p className="text-muted">Agreed price</p>
      <p className="text-2xl font-bold tabular-nums text-navy">PKR {formatDecimalPrice(booking.agreedPrice)}</p>
    </div>
    <WarrantySummary warranty={warranty ?? booking.warranty} />
    {payment && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
      <h3 className="font-semibold text-navy">Cash payment</h3>
      <strong role="status">{paymentStatus}</strong>
      {payment.originalAmount && payment.originalAmount !== booking.agreedPrice &&
        <p className="w-full">Original accepted bid <strong>PKR {formatDecimalPrice(payment.originalAmount)}</strong></p>}
      <p className="w-full">Final payable amount <strong>PKR {formatDecimalPrice(payment.amount)}</strong></p>
    </div>}
  </>;
  return booking.serviceOutcome
    ? <CashPayment bookingId={booking.id} role="customer" refresh={refresh} renderSummary={summary} />
    : <section className={panel}>{summary()}</section>;
}

function AcceptedOffer({ booking }) {
  const { acceptedBid: bid, warranty, agreedPrice } = booking;
  const terms = warrantyTerms(warranty);
  return (
    <details className="group rounded-xl border border-line bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl p-4 font-semibold text-navy sm:p-5 [&::-webkit-details-marker]:hidden">
        Accepted offer details
        <svg aria-hidden="true" className="size-5 shrink-0 group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <div className="space-y-2 px-4 pb-4 sm:px-5 sm:pb-5">
        <p>Submitted <time dateTime={bid.createdAt}>{date(bid.createdAt)}</time></p>
        <p>Original quote · PKR {formatDecimalPrice(agreedPrice)}</p>
        {Number.isSafeInteger(bid.etaMinutes) && <p>Arrival estimate at bid time: {bid.etaMinutes} {bid.etaMinutes === 1 ? 'minute' : 'minutes'} (not a live ETA)</p>}
        {terms && <p>{terms}</p>}
        {bid.note && <div><h3 className="font-semibold text-navy">Provider message</h3><p className="whitespace-pre-wrap">{bid.note}</p></div>}
      </div>
    </details>
  );
}

function ServiceDetails({ request }) {
  const [mapOpen, setMapOpen] = useState(false);
  const point = savedServicePoint(request);
  const address = [request.detailedAddress, request.serviceArea].filter(Boolean).join(', ');
  return (
    <section className={panel}>
      <h2 className={heading}>Service details</h2>
      {request.description && <p className="whitespace-pre-wrap leading-relaxed">{request.description}</p>}
      {(address || request.landmark || point) && <div className="space-y-1">
        <h3 className="font-semibold text-navy">Service location</h3>
        {address && <p className="whitespace-pre-wrap">{address}</p>}
        {request.landmark && <p>Near {request.landmark}</p>}
        {point && (mapOpen ? <ServiceMap serviceArea={request.serviceArea} point={point} /> :
          <button type="button" className={secondary} onClick={() => setMapOpen(true)}>Show service location on map</button>)}
      </div>}
      {request.id && request.media?.length > 0 && <Link className={secondary} to={`${ROUTES.requests}?request=${encodeURIComponent(request.id)}`}>View request attachments</Link>}
    </section>
  );
}

export default function CustomerBookingDetails({ booking, trackingPath, refresh, onRefresh }) {
  return (
    <article className="space-y-5 text-sm leading-relaxed [overflow-wrap:anywhere]">
      <Overview booking={booking} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <CurrentStage booking={booking} trackingPath={trackingPath} />
          <YourProvider completed={booking.status === 'COMPLETED'} key={booking.provider.id} provider={booking.provider} service={booking.request.category.name} />
          <AcceptedOffer booking={booking} />
          {booking.status === 'COMPLETED' && <div className={`${panel} empty:hidden [&_button.text-brand]:text-navy`}>
            <BookingReviewActions bookingId={booking.id} onSaved={onRefresh} />
          </div>}
        </div>
        <div className="min-w-0 space-y-5">
          <BookingSummary booking={booking} refresh={refresh} />
          <ServiceDetails request={booking.request} />
        </div>
      </div>
    </article>
  );
}
