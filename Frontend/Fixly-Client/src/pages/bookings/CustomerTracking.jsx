import { useState } from 'react';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import { savedServicePoint } from '../../utils/serviceLocation.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';
const iconButton = 'grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-brand';
const labels = ['Confirmed', 'On the way', 'Arrived', 'Identity verification', 'Repair', 'Outcome', 'Completed'];
const descriptions = {
  completed: 'Completed', current: 'Current step', upcoming: 'Upcoming',
  recorded: 'Recorded', unavailable: 'Unavailable',
};
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

function TrackingProgress({ steps, booking, provider }) {
  const disputed = booking.status === 'DISPUTED';
  const blocked = disputed || booking.identityDecision === 'MISMATCH' || booking.completionConcernOpen;
  const current = steps.findIndex(step => step.state === 'current');
  const caption = disputed ? 'Booking disputed' : blocked ? 'Progress paused' :
    current >= 0 ? `Step ${current + 1} of 7 · ${labels[current]}` :
      booking.status === 'COMPLETED' ? 'Completed' : 'Step 4 of 7 · Identity confirmed';
  return (
    <div className="border-t border-line pt-4">
      {(!provider || blocked) && <p aria-hidden="true" className={`mb-3 text-sm font-semibold ${blocked ? 'text-danger' : 'text-navy md:hidden'}`}>{caption}</p>}
      <nav aria-label="Service journey progress">
        <ol className={'grid grid-cols-4 gap-y-3 md:grid-cols-7 ' + (provider ? 'max-[380px]:-mx-2 max-[380px]:tracking-tight max-[380px]:[&_li>span:last-child]:text-[10px]' : '')}>
          {steps.map((step, index) => {
            const state = disputed && step.state === 'current' ? 'recorded'
              : blocked && step.state === 'upcoming' ? 'unavailable' : step.state;
            const done = state === 'completed';
            const active = state === 'current';
            const color = done ? 'bg-emerald-700 text-white' : active ? 'bg-brand text-white ring-4 ring-brand-light'
              : state === 'recorded' ? 'bg-navy-light text-navy ring-1 ring-navy' : 'bg-page text-muted ring-1 ring-line';
            return (
              <li key={step.label} aria-current={active ? 'step' : undefined} className="relative flex min-w-0 flex-col items-center gap-2 text-center">
                {index > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-3 h-px w-full md:top-4 ${index === 4 ? 'hidden md:block' : ''} ${steps[index - 1].state === 'completed' && (done || active) ? 'bg-brand' : 'bg-line'}`} />}
                <span aria-hidden="true" className={`relative z-10 grid size-6 place-items-center rounded-full text-xs font-semibold md:size-8 md:text-sm ${color}`}>
                  {done ? '✓' : index + 1}
                </span>
                <span className={`text-[11px] font-semibold leading-tight sm:text-xs lg:text-sm ${active ? 'text-brand' : done ? 'text-navy' : 'text-muted'}`}>
                  {labels[index]}<span className="sr-only"> — {descriptions[state]}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </nav>
    </div>
  );
}

export function TrackingOverview({ booking, steps, role = 'customer', refreshing, onRefresh, refreshFailed, children }) {
  const { request } = booking;
  return (
    <section aria-label="Service summary" className={`${panel} space-y-4`}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 sm:gap-x-4 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,2fr)_auto] [&>img]:h-10 [&>img]:w-12 sm:[&>img]:h-14 sm:[&>img]:w-[84px]">
        <ServicePhoto name={request.category.name} />
        <div className="col-start-2 min-w-0">
          <h2 className="font-bold text-navy sm:text-xl">{request.category.name}</h2>
          {request.serviceArea && <p className="text-sm text-muted">{request.serviceArea}</p>}
          {request.isEmergency && <p className="text-sm font-semibold text-danger">Emergency{request.emergencyType && ' · ' + request.emergencyType.replaceAll('_', ' ').toLowerCase()}</p>}
          {(role !== 'provider' || booking.status !== 'COMPLETED') && request.isEmergency && Number.isSafeInteger(booking.acceptedBid?.etaMinutes) &&
            <p className="text-muted">Arrival estimate at bid time: {booking.acceptedBid.etaMinutes} {booking.acceptedBid.etaMinutes === 1 ? 'minute' : 'minutes'}. This is not a live ETA or a guarantee.</p>}
        </div>
        <div className="col-start-3 row-start-1 flex items-center lg:col-start-4">
          <button type="button" className={`${iconButton} disabled:opacity-60`} onClick={onRefresh}
            disabled={refreshing} aria-busy={refreshing} title="Refresh tracking">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              className={`size-5 ${refreshing ? 'motion-safe:animate-spin' : ''}`}>
              <path d="M20 11a8 8 0 1 0-1.5 6M20 5v6h-6" />
            </svg>
            <span className="sr-only">{refreshing ? 'Refreshing…' : 'Refresh tracking'}</span>
          </button>
          <details className="relative" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={event => {
            if (event.key === 'Escape') {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary').focus();
            }
          }}>
            <summary aria-label="More booking actions" className={`${iconButton} list-none [&::-webkit-details-marker]:hidden`}>
              <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
            </summary>
            <div className="absolute right-0 z-10 w-56 max-w-[calc(100vw-5rem)] rounded-lg border border-line bg-white p-1 shadow-md [&_a]:flex [&_a]:min-h-11 [&_a]:rounded-md [&_a]:px-3 [&_a]:text-navy [&_a:hover]:bg-page">
              <ComplaintLink role={role} type="BOOKING" id={booking.id} />
            </div>
          </details>
        </div>
        <div className="col-span-full min-w-0 lg:col-span-1 lg:col-start-3 lg:row-start-1">{children}</div>
      </div>
      {refreshFailed && <p role="alert" className="text-sm text-danger">Unable to refresh tracking. Please try again.</p>}
      <TrackingProgress provider={role === 'provider'} steps={steps} booking={booking} />
    </section>
  );
}

export function ConfirmedStage({ booking }) {
  const enrolled = booking.journeyStage === 'CONFIRMED';
  return (
    <div className="space-y-1">
      <div role="status" className="space-y-1">
        <h2 id="tracking-stage" className="text-xl font-bold tracking-tight text-navy sm:text-2xl">Booking confirmed</h2>
        <p>{enrolled ? 'Waiting for your provider to start the journey.' : 'Travel tracking is unavailable for this booking.'}</p>
        <time dateTime={booking.confirmedAt} className="block text-muted">{dateFormat.format(new Date(booking.confirmedAt))}</time>
      </div>
      <p className="flex items-center gap-2 text-muted">Next
        <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 12h16m-7-7 7 7-7 7" /></svg>
        <strong className="font-semibold text-navy">{enrolled ? 'On the way' : 'Repair'}</strong>
      </p>
    </div>
  );
}

export function TrackingLocation({ request, mapVisible = false, addressOnly = false }) {
  const [expanded, setExpanded] = useState(false);
  const point = !addressOnly && !mapVisible && savedServicePoint(request);
  if (!request.detailedAddress && !request.landmark && !point && !(addressOnly && request.serviceArea)) return null;
  return (
    <section className={`${panel} space-y-2`}>
      <h2 className="flex items-center gap-2 text-lg font-bold text-navy">
        <svg aria-hidden="true" className="size-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.75" />
        </svg>
        Service location
      </h2>
      {request.detailedAddress && <p className="whitespace-pre-wrap text-base leading-relaxed text-ink">{request.detailedAddress}</p>}
      {addressOnly && request.serviceArea && <p>{request.serviceArea}</p>}
      {request.landmark && <p className="text-muted">Near {request.landmark}</p>}
      {point && (expanded ? <ServiceMap serviceArea={request.serviceArea} point={point} /> :
        <button type="button" className="min-h-11 font-semibold text-navy underline underline-offset-4" onClick={() => setExpanded(true)}>Show service location on map</button>)}
    </section>
  );
}
