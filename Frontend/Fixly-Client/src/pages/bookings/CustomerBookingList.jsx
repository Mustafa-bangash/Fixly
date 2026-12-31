import { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { generatePath, Link, useLocation } from 'react-router-dom';
import { bookingStatuses, listBookings } from '../../api/bookingApi.js';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { restoreSession } from '../../store/authSlice.js';
import { complaintLink } from '../../utils/complaints.js';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { warrantyPresentation } from '../../utils/warranty.js';

const groups = [
  { label: 'All', statuses: Object.keys(bookingStatuses), empty: 'No bookings yet.' },
  { label: 'Active', statuses: ['CONFIRMED', 'IN_PROGRESS'], empty: 'No active bookings.' },
  { label: 'Completed', statuses: ['COMPLETED'], empty: 'No completed bookings yet.' },
  { label: 'Disputed', statuses: ['DISPUTED'], empty: 'No disputed bookings.' },
];
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const surface = 'rounded-xl border border-line bg-white p-5 text-sm text-muted';
const secondary = 'inline-flex min-h-11 items-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand';
const paging = 'min-h-11 rounded-lg border border-line bg-white px-3 text-sm font-semibold text-navy enabled:hover:bg-navy-light disabled:cursor-not-allowed disabled:opacity-50';

// Search and counts require the complete, consistently paginated customer list.
async function loadBookings(signal) {
  const rows = new Map();
  const first = await listBookings('customer', { page: 1, signal });
  const { total, totalPages, limit } = first.pagination;
  for (let page = 1; page <= totalPages; page++) {
    signal.throwIfAborted();
    const result = page === 1 ? first : await listBookings('customer', { page, signal });
    if (result.pagination.total !== total) throw new Error('Booking list changed');
    for (const booking of result.bookings) {
      if (rows.has(booking.id)) throw new Error('Duplicate booking');
      rows.set(booking.id, booking);
    }
  }
  if (rows.size !== total) throw new Error('Incomplete booking list');
  return { bookings: [...rows.values()], limit };
}

function WarrantySummary({ warranty }) {
  const [now, setNow] = useState(() => Date.now());
  const expires = Date.parse(warranty.expiresAt);
  useEffect(() => {
    if (!Number.isFinite(expires) || expires <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(expires - now, 2147483647));
    return () => clearTimeout(timer);
  }, [expires, now]);
  const days = warranty.durationDays;
  const description = {
    NOT_OFFERED: 'No warranty offered',
    AWAITING_COMPLETION: `${days}-day workmanship warranty · Pending completion`,
    AWAITING_PAYMENT: `${days}-day workmanship warranty · Pending payment`,
    NOT_ELIGIBLE: 'Warranty not eligible',
    ACTIVE: `${days}-day workmanship warranty · Active`,
    EXPIRED: 'Workmanship warranty expired',
  };
  const activated = Number.isFinite(Date.parse(warranty.activatedAt)) && Number.isFinite(expires);
  if (!activated && warranty.status === 'ACTIVE') return null;
  const status = activated ? warrantyPresentation(warranty, now).status.toUpperCase() : warranty.status;
  if (!description[status] || (status !== 'NOT_OFFERED' && !(days > 0))) return null;
  return <p className="mt-1 text-sm text-muted">{description[status]}</p>;
}

function bookingAction(booking) {
  if (booking.status === 'COMPLETED' || booking.status === 'DISPUTED') {
    return { label: 'View details', historical: true };
  }
  if (booking.status === 'IN_PROGRESS') {
    return { label: booking.serviceOutcome ? 'Review repair' : 'Track booking', tracking: true };
  }
  if (booking.journeyStage === 'ARRIVED') return { label: 'Verify provider', tracking: true };
  if (booking.journeyStage && booking.journeyStage !== 'CONFIRMED') return { label: 'Track booking', tracking: true };
  return { label: 'View booking' };
}

function BookingActions({ booking, state }) {
  const action = bookingAction(booking);
  const params = { bookingId: booking.id };
  const detail = generatePath(ROUTES.customerBookingDetail, params);
  const destination = action.tracking ? generatePath(ROUTES.customerBookingTracking, params) : detail;
  const style = action.historical ? 'border border-navy/40 text-navy hover:bg-page' : 'bg-brand text-white hover:bg-navy';
  return (
    <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 sm:col-start-2 sm:col-end-4 lg:col-auto lg:grid lg:grid-cols-[9.5rem_4.5rem_2.75rem] lg:justify-items-center">
      <Link state={state} to={destination} className={`inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold sm:px-4 lg:w-full ${style}`}>{action.label}</Link>
      <Link to={ROUTES.messages} className={secondary}>{action.historical ? 'Messages' : 'Chat'}</Link>
      <details className="relative ml-auto sm:ml-0" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }} onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary').focus();
        }
      }}>
        <summary aria-label={'More actions for ' + booking.request.category.name}
          className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
          <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
        </summary>
        <div className="absolute right-0 z-10 w-52 rounded-lg border border-line bg-white p-1 text-sm font-semibold text-navy shadow-md [&_a]:flex [&_a]:min-h-11 [&_a]:items-center [&_a]:rounded-md [&_a]:px-3 [&_a:hover]:bg-page">
          {action.tracking && <Link state={state} to={detail}>Booking details</Link>}
          {booking.warranty?.durationDays > 0 && <Link to={ROUTES.customerWarranties}>My warranties</Link>}
          <Link state={{ ...state, fromBookingList: true }} to={complaintLink('customer', 'BOOKING', booking.id)}>Submit a complaint</Link>
        </div>
      </details>
    </div>
  );
}

function BookingCard({ booking, state }) {
  const { request, status, journeyStage, acceptedBid } = booking;
  const completed = status === 'COMPLETED' && Number.isFinite(Date.parse(booking.completedAt));
  const when = completed ? 'Completed ' + date.format(new Date(booking.completedAt)) : 'Confirmed ' + date.format(new Date(booking.confirmedAt));
  const stage = {
    ON_THE_WAY: 'On the way', ARRIVED: 'Provider arrived', IDENTITY_CONFIRMED: 'Identity confirmed',
    IDENTITY_MISMATCH: 'Identity mismatch reported',
  };
  const label = status === 'CONFIRMED' ? stage[journeyStage] || bookingStatuses[status]
    : status === 'IN_PROGRESS' && booking.serviceOutcome ? 'Outcome reported' : bookingStatuses[status];
  const tone = status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-900'
    : status === 'DISPUTED' || journeyStage === 'IDENTITY_MISMATCH' ? 'bg-amber-50 text-amber-900' : 'bg-brand-light text-brand';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-xl border border-line bg-white p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:p-5 lg:grid-cols-[auto_minmax(0,1fr)_auto_auto] lg:items-center lg:gap-x-7 [&_img]:size-16 sm:[&_img]:size-20">
      <ServicePhoto name={request.category.name} />
      <div className="col-start-2 row-start-1 min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-semibold text-navy sm:text-lg">{request.category.name}</h2>
          <span className={`rounded-md px-2 py-1 text-xs font-semibold ${tone}`}>{label}</span>
        </div>
        {request.isEmergency && <p className="text-sm font-semibold text-danger">
          Emergency · {request.emergencyType?.replaceAll('_', ' ').toLowerCase() || 'Urgent repair'}
          {Number.isSafeInteger(acceptedBid?.etaMinutes) && <> · Estimate at bid time: {acceptedBid.etaMinutes} minutes (not a live ETA)</>}
        </p>}
        <p className="mt-1 text-sm text-muted">{[request.serviceArea, when].filter(Boolean).join(' · ')}</p>
        {booking.warranty && <WarrantySummary warranty={booking.warranty} />}
      </div>
      <div className="col-span-full flex flex-wrap items-baseline gap-x-2 text-sm text-muted sm:col-span-1 sm:block sm:w-36 sm:text-right lg:w-40">
        Agreed price <span className="text-base font-semibold text-navy sm:block">PKR {formatDecimalPrice(booking.agreedPrice)}</span>
      </div>
      <BookingActions state={state} booking={booking} />
    </li>
  );
}

function BookingResults({ bookings, limit }) {
  const saved = useLocation().state?.bookings;
  const [group, setGroup] = useState(groups.find(item => item.label === saved?.group) ?? groups[0]);
  const [search, setSearch] = useState(saved?.search ?? '');
  const [status, setStatus] = useState(group.statuses.includes(saved?.status) ? saved.status : '');
  const [requestedPage, setPage] = useState(saved?.page ?? 1);
  const results = useRef(null);
  const query = search.trim().toLowerCase();
  const matches = bookings.filter(({ request }) =>
    [request.category.name, request.serviceArea].some(value => value?.toLowerCase().includes(query)));
  const filtered = matches.filter(row => group.statuses.includes(row.status) && (!status || row.status === status));
  const pages = Math.ceil(filtered.length / limit);
  const page = Math.max(1, Math.min(requestedPage, pages));
  const state = { bookings: { group: group.label, search, status, page } };
  const rows = filtered.slice((page - 1) * limit, page * limit);
  function changePage(next) {
    setPage(next);
    results.current?.focus();
    results.current?.scrollIntoView();
  }
  return (
    <>
      <div className="space-y-4">
        <div role="group" aria-label="Booking groups" className="grid grid-cols-[0.65fr_0.9fr_1.4fr_1.15fr] gap-1 rounded-xl bg-navy-light p-1 sm:w-fit sm:grid-cols-[auto_auto_auto_auto]">
          {groups.map(item => (
            <button key={item.label} type="button" aria-pressed={item === group}
              onClick={() => { setGroup(item); setStatus(''); setPage(1); }}
              className="group flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-xs font-bold text-muted hover:text-navy aria-pressed:bg-white aria-pressed:text-navy min-[375px]:text-sm sm:flex-row sm:gap-2 sm:px-5 lg:px-6">
              {item.label}
              <span className="min-w-5 rounded-full bg-navy/[0.06] px-1.5 text-xs font-semibold leading-5 group-aria-pressed:bg-navy group-aria-pressed:text-white">
                {matches.filter(row => item.statuses.includes(row.status)).length}
              </span>
            </button>
          ))}
        </div>
        {bookings.length > 0 && <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border border-line bg-white px-3 text-muted focus-within:ring-2 focus-within:ring-brand sm:w-96">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
            <input type="search" aria-label="Search bookings by service or area" placeholder="Search bookings"
              className="min-w-0 flex-1 text-ink outline-none placeholder:text-muted" value={search}
              onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </label>
          {group.statuses.length > 1 && <select aria-label="Booking status" value={status}
            className="min-h-11 rounded-lg border border-line bg-white px-3 text-navy max-sm:flex-auto"
            onChange={event => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {group.statuses.map(value => <option key={value} value={value}>{bookingStatuses[value]}</option>)}
          </select>}
          {(search || status) && <button type="button" className={secondary} onClick={() => { setSearch(''); setStatus(''); setPage(1); }}>Clear filters</button>}
        </div>}
      </div>
      <div ref={results} tabIndex={-1} className="scroll-mt-24 space-y-4 [overflow-wrap:anywhere]">
        <p role="status" className={rows.length ? 'sr-only' : surface}>
          {rows.length ? `${filtered.length} ${filtered.length === 1 ? 'booking' : 'bookings'} · Page ${page} of ${pages}` : query || status ? 'No matching bookings.' : group.empty}
        </p>
        {rows.length > 0 && <ul className="space-y-3">{rows.map(booking => <BookingCard state={state} key={booking.id} booking={booking} />)}</ul>}
        {pages > 1 && <nav aria-label="Booking pagination" className="flex flex-wrap items-center justify-center gap-3">
          <button type="button" className={paging} disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</button>
          <span className="text-sm text-muted">Page {page} of {pages}</span>
          <button type="button" className={paging} disabled={page === pages} onClick={() => changePage(page + 1)}>Next</button>
        </nav>}
      </div>
    </>
  );
}

export default function CustomerBookingList() {
  const dispatch = useDispatch();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    loadBookings(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ data });
    }).catch(error => {
      if (controller.signal.aborted) return;
      const status = error.response?.status;
      setResult({ denied: [401, 403].includes(status) });
      if (status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [attempt, dispatch]);

  return (
    <div className="-mx-1 space-y-6 pt-1 sm:mx-0">
      <h1 className="text-2xl font-semibold tracking-tight text-navy sm:text-4xl">My Bookings</h1>
      {!result ? <p role="status" className={surface}>Loading your bookings…</p>
        : result.data ? <BookingResults {...result.data} />
          : <div role="alert" className={surface}>
            <p>{result.denied ? 'Your booking access could not be confirmed.' : 'Unable to load bookings. Please try again.'}</p>
            {!result.denied && <button className={secondary} type="button" onClick={() => { setResult(null); setAttempt(value => value + 1); }}>Retry</button>}
          </div>}
    </div>
  );
}
