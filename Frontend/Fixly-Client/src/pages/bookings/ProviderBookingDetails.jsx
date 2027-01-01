import { renderRequestThumbnail } from '../../components/repair-requests/requestThumbnail.jsx';
import { useEffect, useRef, useState } from 'react';
import { generatePath, Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { bookingStatuses, serviceOutcomeLabels } from '../../api/bookingApi.js';
import { isProviderRequestId } from '../../api/providerRequestApi.js';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { savedServicePoint } from '../../utils/serviceLocation.js';
import { ROUTES } from '../../utils/routes.js';
import { WarrantySummary } from './CustomerBookingDetails.jsx';
import CashPayment from './CashPayment.jsx';

const card = 'min-w-0 space-y-3 rounded-xl border border-line bg-white p-4 sm:p-5';
const heading = 'text-lg font-bold text-navy';
const label = 'font-semibold text-navy';
const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-navy/40 px-4 font-semibold text-navy hover:bg-page';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 font-semibold text-white hover:bg-navy';
const textLink = 'inline-flex min-h-11 items-center font-semibold text-navy underline underline-offset-4 hover:text-brand';
const dates = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const date = value => <time dateTime={value}>{dates.format(new Date(value))}</time>;
const decimal = value => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

function Overview({ booking }) {
  const { request, status } = booking;
  const [event, timestamp] = booking.completedAt ? ['Completed', booking.completedAt]
    : booking.outcomeReportedAt ? ['Outcome reported', booking.outcomeReportedAt]
      : booking.startedAt ? ['Started', booking.startedAt]
        : booking.arrivedAt ? ['Arrived', booking.arrivedAt]
          : booking.journeyStartedAt ? ['Departed', booking.journeyStartedAt] : ['Confirmed', booking.confirmedAt];
  return <header className="grid grid-cols-[auto_minmax(0,1fr)_44px] items-center gap-x-2 min-[360px]:gap-x-3 gap-y-2 rounded-xl border border-line bg-white p-4 sm:gap-x-4 sm:gap-y-1 sm:p-5 sm:[&>img]:row-span-2">
    <ServicePhoto name={request.category.name} />
    <div className="col-start-2 row-start-1 flex flex-wrap items-center gap-2 sm:self-end">
      <h2 className="text-base min-[360px]:text-xl font-bold tracking-tight text-navy">{request.category.name}</h2>
      <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + (status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-800'
        : status === 'DISPUTED' ? 'bg-red-50 text-danger' : 'bg-brand-light text-brand')}>{bookingStatuses[status]}</span>
    </div>
    <div className="col-span-full row-start-2 flex flex-wrap gap-x-3 gap-y-1 sm:col-span-1 sm:col-start-2 sm:self-start">
      <span>{event} {date(timestamp)}</span>
      {request.isEmergency && <strong className="text-danger">Emergency · {request.emergencyType?.replaceAll('_', ' ').toLowerCase() || 'Urgent repair'}</strong>}
    </div>
    <details className="relative col-start-3 row-start-1 self-start sm:row-span-2" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary').focus();
      }
    }}>
      <summary aria-label="More booking actions" className="grid size-11 cursor-pointer list-none place-items-center rounded-lg text-navy hover:bg-page [&::-webkit-details-marker]:hidden">
        <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
      </summary>
      <div className="absolute right-0 z-10 w-56 max-w-[calc(100vw-5rem)] rounded-lg border border-line bg-white p-1 shadow-md [&_a]:flex [&_a]:min-h-11 [&_a]:rounded-md [&_a]:px-3 [&_a]:text-navy [&_a:hover]:bg-page">
        <ComplaintLink role="provider" type="BOOKING" id={booking.id} />
      </div>
    </details>
  </header>;
}

function journeyStage(booking) {
  if (booking.status === 'DISPUTED') return 'Booking under dispute';
  if (booking.completionConcernOpen) return 'Completion concern reported';
  if (booking.status === 'COMPLETED') return null;
  if (booking.serviceOutcome) return 'Awaiting customer review';
  if (booking.status === 'IN_PROGRESS') return 'Repair in progress';
  return {
    ON_THE_WAY: 'On the way', ARRIVED: 'Awaiting identity check',
    IDENTITY_CONFIRMED: 'Identity confirmed', IDENTITY_MISMATCH: 'Identity mismatch reported',
  }[booking.journeyStage];
}

function Journey({ booking, start, trackingPath }) {
  const completed = booking.status === 'COMPLETED';
  const stage = journeyStage(booking);
  const track = booking.journeyStartedAt || booking.startedAt || (completed && booking.serviceOutcome);
  if (!booking.serviceOutcome && !stage && !track && !start && booking.journeyStage !== 'CONFIRMED') return null;
  return <section className={card}>
    <h2 className={heading}>Service journey</h2>
    {stage && <p className={booking.completionConcernOpen || booking.identityDecision === 'MISMATCH' ? 'font-semibold text-danger' : label}>{stage}</p>}
    {booking.serviceOutcome && <p><span className={label}>Service outcome</span> {serviceOutcomeLabels[booking.serviceOutcome]}</p>}
    {start}
    {track && <Link className={(completed || booking.serviceOutcome ? secondary : primary) + ' max-sm:w-full'} to={trackingPath}>
      {completed ? 'View service journey' : 'Continue tracking'}
    </Link>}
    {!start && !track && booking.journeyStage === 'CONFIRMED' && <p>Journey start is currently unavailable.</p>}
  </section>;
}

function Offer({ bid }) {
  return <details className="group rounded-xl border border-line bg-white">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl p-4 text-base min-[360px]:text-lg font-semibold text-navy sm:p-5 [&::-webkit-details-marker]:hidden">
      Accepted offer details
      <svg aria-hidden="true" className="size-5 shrink-0 group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
    </summary>
    <div className="space-y-3 px-4 pb-4 sm:px-5">
      {bid.note && <div><h3 className={label}>Your proposal</h3><p className="mt-1 whitespace-pre-wrap leading-relaxed">{bid.note}</p></div>}
      {Number.isSafeInteger(bid.etaMinutes) && <p><span className={label}>Original arrival estimate</span> {bid.etaMinutes} {bid.etaMinutes === 1 ? 'minute' : 'minutes'}</p>}
      <p>Submitted {date(bid.createdAt)}</p>
      {isProviderRequestId(bid.id) && <Link className={textLink} to={generatePath(ROUTES.providerBidDetail, { bidId: bid.id })}>View bid</Link>}
    </div>
  </details>;
}

export function Customer({ booking }) {
  const name = booking.customer.fullName;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <section className={card}>
    <h2 className={heading}>Your customer</h2>
    <div className="flex flex-wrap items-center gap-3">
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-navy-light font-semibold text-navy">{initials}</span>
      <p className="min-w-0 flex-1 font-semibold text-navy">{name}</p>
      {isProviderRequestId(booking.conversationId) && <Link className={secondary}
        to={ROUTES.providerMessages + '?conversationId=' + encodeURIComponent(booking.conversationId)}>Open chat</Link>}
    </div>
  </section>;
}

function Attachments({ booking }) {
  const files = booking.request.media?.filter(item => item.stage === 'BEFORE' && isProviderRequestId(item.id) && ['PHOTO', 'VIDEO'].includes(item.mediaType));
  if (!files?.length) return null;
  return <div>
    <h3 className={label}>Request attachments</h3>
    <div className="mt-2 flex flex-wrap gap-2">{files.map((file, i) =>
      <Attachment key={file.id} bookingId={booking.id} file={file} index={i} />)}</div>
  </div>;
}

function Attachment({ bookingId, file, index }) {
  const [preview, setPreview] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef(null);
  const video = file.mediaType === 'VIDEO';
  const title = (video ? 'Video ' : 'Photo ') + (index + 1);
  useEffect(() => {
    const controller = new AbortController();
    let url;
    api.get('/provider/bookings/' + bookingId + '/attachments/' + file.id, {
      responseType: 'blob', signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(data);
      setPreview({ url });
    }).catch(() => { if (!controller.signal.aborted) setPreview({ error: true }); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [bookingId, file.id, attempt]);
  if (!preview) return <span role="status" className="grid h-16 w-28 place-items-center rounded-lg bg-page text-xs">Loading {title}…</span>;
  if (preview.error) return <button className={secondary} onClick={() => {
    setPreview(null);
    setAttempt(value => value + 1);
  }}>Retry {title}</button>;
  return <>
    <button type="button" aria-label={'Open ' + title} onClick={() => dialog.current.showModal()}
      className="relative grid h-16 w-28 place-items-center overflow-hidden rounded-lg border border-line bg-page hover:ring-2 hover:ring-brand">
      {renderRequestThumbnail(preview.url, video, () => setPreview({ error: true }))}
    </button>
    <dialog ref={dialog} aria-label="Request attachment" onClose={() => dialog.current.querySelector('video')?.pause()}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-2xl space-y-3 rounded-xl bg-white p-4 backdrop:bg-black/50">
      <button type="button" className={secondary} onClick={() => dialog.current.close()}>Close</button>
      {video ? <video className="max-h-[70vh] w-full" src={preview.url} controls preload="none" />
        : <img className="max-h-[70vh] w-full object-contain" src={preview.url} alt="Customer request" />}
    </dialog>
  </>;
}

function ServiceDetails({ booking }) {
  const { request } = booking;
  const [showMap, setShowMap] = useState(false);
  const point = savedServicePoint(request);
  const address = [request.detailedAddress, request.serviceArea].filter(Boolean);
  if (address.length === 2 && address[0].toLowerCase().includes(address[1].toLowerCase())) address.pop();
  return <section className={card}>
    <h2 className={heading}>Service details</h2>
    {request.description && <div><h3 className={label}>Problem</h3><p className="mt-1 whitespace-pre-wrap leading-relaxed">{request.description}</p></div>}
    {(address.length > 0 || request.landmark || point) && <div className="space-y-1">
      <h3 className={label}>Service location</h3>
      {address.length > 0 && <p className="whitespace-pre-wrap">{address.join(', ')}</p>}
      {request.landmark && <p><span className={label}>Landmark</span> {request.landmark}</p>}
      {point && (showMap ? <ServiceMap serviceArea={request.serviceArea} point={point} />
        : <button className={textLink} onClick={() => setShowMap(true)}>Show service location on map</button>)}
    </div>}
    <Attachments booking={booking} />
  </section>;
}

export default function ProviderBookingDetails({ booking, trackingPath, start, refresh }) {
  const layout = (payment, warranty, cash) => {
    const priority = payment?.concernOpen || (payment?.managed && payment.status === 'Not Paid' &&
      (payment.proposal ? payment.proposal.role === 'CUSTOMER' : !payment.confirmations.includes('PROVIDER')));
    const journey = <Journey booking={booking} trackingPath={trackingPath} start={start} />;
    return <div className="space-y-4 text-sm text-muted [overflow-wrap:anywhere] [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
      <Overview booking={booking} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-5">
        <div className="min-w-0 space-y-4">
          {priority ? cash : journey}
          {priority ? journey : cash}
          <Offer bid={booking.acceptedBid} />
        </div>
        <div className="min-w-0 space-y-4">
          {cash ? <WarrantySummary sentenceCase compact warranty={warranty ?? booking.warranty} /> :
            <section className={card}>
              <h2 className={heading}>Booking summary</h2>
              <div><p className={label}>Agreed price</p>
                <p className="mt-1 text-2xl font-bold tabular-nums text-navy">PKR {formatDecimalPrice(decimal(booking.agreedPrice))}</p></div>
              <WarrantySummary sentenceCase warranty={booking.warranty} />
            </section>}
          <Customer booking={booking} />
          <ServiceDetails booking={booking} />
        </div>
      </div>
    </div>;
  };
  return booking.serviceOutcome && ['IN_PROGRESS', 'COMPLETED'].includes(booking.status)
    ? <CashPayment bookingId={booking.id} role="provider" refresh={refresh} providerView={layout} />
    : layout();
}
