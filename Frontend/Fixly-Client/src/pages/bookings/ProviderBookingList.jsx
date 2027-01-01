import { useEffect, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { generatePath, Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { bookingStatuses, getBooking, loadBookings } from '../../api/bookingApi.js';
import { ProviderActions, ProviderTabs } from '../../components/common/ProviderListControls.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import { restoreSession } from '../../store/authSlice.js';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { providerPaymentStatus } from './providerPaymentStatus.js';

const tabs = { all: 'All', active: 'Active', completed: 'Completed', cancelled: 'Cancelled' };
const date = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric',
});
const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs';
const button = 'rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50';
const outlined = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-navy/40 px-4 text-sm font-semibold text-navy hover:bg-page';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-navy';

function groupBookings(bookings) {
  const groups = { all: bookings, active: [], completed: [], cancelled: [] };
  for (const booking of bookings) {
    if (['CONFIRMED', 'IN_PROGRESS'].includes(booking.status)) groups.active.push(booking);
    if (booking.status === 'COMPLETED') groups.completed.push(booking);
    // The current JobStatus contract has no cancellation state. Disputes stay in All.
    if (booking.status === 'CANCELLED') groups.cancelled.push(booking);
  }
  return groups;
}

function useProviderContext(card, id) {
  const [context, setContext] = useState(null);
  const dispatch = useDispatch();
  useEffect(() => {
    if (!card.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    function load() {
      getBooking('provider', id, signal).then(({ customer, canStartJourney, completionConcernOpen }) => {
        if (!signal.aborted) setContext({ name: customer.fullName.trim(), canStartJourney, completionConcernOpen });
      }).catch(error => {
        if (!signal.aborted && error.response?.status === 401) dispatch(restoreSession());
      });
    }
    // Only request authorized details for cards approaching the viewport.
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: '160px' });
    observer.observe(card.current);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [card, dispatch, id]);
  return context;
}

function paymentInfo({ payment, paymentSettled, paymentConcernOpen }) {
  if (!Array.isArray(payment?.confirmations) || typeof payment.managed !== 'boolean' ||
      !['Paid', 'Not Paid'].includes(payment.status)) throw new Error('Invalid cash payment response');
  const { status, settled } = providerPaymentStatus({
    ...payment, settled: paymentSettled === true, concernOpen: paymentConcernOpen,
  });
  if (paymentConcernOpen) return { status, review: true };
  if (settled) return { status };
  if (!payment.managed || payment.status === 'Paid' || payment.confirmations.includes('PROVIDER')) return { status };
  if (payment.proposal) return { status, review: payment.proposal.role === 'CUSTOMER' };
  if (payment.amount === '0') return { status: 'Zero settlement confirmation required', review: true };
  return { status: payment.confirmations.includes('CUSTOMER') ? 'Cash confirmation required' : 'Review cash payment',
    review: true };
}

function usePayment(id, applicable) {
  const [result, setResult] = useState(null);
  const dispatch = useDispatch();
  useEffect(() => {
    if (!applicable) return;
    const controller = new AbortController();
    const { signal } = controller;
    api.get('/provider/bookings/' + id + '/payment', { signal }).then(({ data }) => {
      if (!signal.aborted) setResult(paymentInfo(data));
    }).catch(error => {
      if (signal.aborted) return;
      if (error.response?.status === 401) dispatch(restoreSession());
      setResult({ status: 'Payment status unavailable' });
    });
    return () => controller.abort();
  }, [applicable, dispatch, id]);
  return applicable ? result : null;
}

// The details route renders the payment section after two asynchronous reads.
function focusPayment(event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const destination = event.currentTarget.href;
  const observer = new MutationObserver(() => {
    if (location.href !== destination) return stop();
    const section = document.getElementById('payable-amount')?.closest('section');
    if (!section) return;
    stop();
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'center' });
  });
  const timer = setTimeout(stop, 15000);
  function stop() {
    clearTimeout(timer);
    observer.disconnect();
  }
  observer.observe(document.body, { childList: true, subtree: true });
}

function serviceProgress(booking, context) {
  if (booking.status === 'IN_PROGRESS') {
    if (booking.serviceOutcome) return { stage: context?.completionConcernOpen ? 'Completion concern reported' : 'Awaiting customer review' };
    return { action: booking.startedAt ? 'Record service outcome' : null };
  }
  if (booking.status !== 'CONFIRMED') return {};
  switch (booking.journeyStage) {
    case 'CONFIRMED': return { action: context?.canStartJourney ? 'Start journey' : null };
    case 'ON_THE_WAY': return { stage: 'On the way', action: 'Report arrival' };
    case 'ARRIVED': return { stage: 'Awaiting identity check' };
    case 'IDENTITY_CONFIRMED': return { stage: 'Identity confirmed', action: 'Record repair evidence' };
    case 'IDENTITY_MISMATCH': return { stage: 'Identity mismatch reported' };
    default: return {};
  }
}

function BookingCard({ booking }) {
  const { id, request, status, warranty, serviceOutcome } = booking;
  const card = useRef(null);
  const context = useProviderContext(card, id);
  const completed = status === 'COMPLETED';
  const payment = usePayment(id, Boolean(serviceOutcome && (completed || status === 'IN_PROGRESS')));
  const { stage, action } = serviceProgress(booking, context);
  const details = generatePath(ROUTES.providerBookingDetail, { bookingId: id });
  const tracking = generatePath(ROUTES.providerBookingTracking, { bookingId: id });
  const journey = status === 'IN_PROGRESS' || (status === 'CONFIRMED' && booking.journeyStage != null);
  const color = completed ? 'bg-emerald-50 text-emerald-800'
    : status === 'DISPUTED' ? 'bg-red-50 text-red-800' : 'bg-blue-50 text-blue-800';
  const [event, at] = completed && booking.completedAt ? ['Completed', booking.completedAt]
    : booking.outcomeReportedAt ? ['Outcome reported', booking.outcomeReportedAt]
      : booking.startedAt ? ['Started', booking.startedAt]
        : booking.arrivedAt ? ['Arrived', booking.arrivedAt]
          : booking.journeyStartedAt ? ['Departed', booking.journeyStartedAt] : ['Confirmed', booking.confirmedAt];
  const days = warranty?.durationDays;
  const coverage = { NOT_ELIGIBLE: 'Not eligible', EXPIRED: 'Expired', ACTIVE: 'Active' }[warranty?.status];
  return <li ref={card} className="space-y-3 rounded-xl border border-line bg-white p-3 text-navy focus-within:border-brand/50 sm:p-5">
    <header className="flex flex-wrap items-start gap-x-2 gap-y-2 sm:gap-x-4">
      <ServicePhoto name={request.category.name} />
      <div className="min-w-0 flex-1 self-center [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-bold leading-tight sm:text-lg">{request.category.name}</h2>
          <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + color}>{bookingStatuses[status]}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
          {request.serviceArea && <span>{request.serviceArea}</span>}
          {request.isEmergency && <span className="font-semibold text-danger">Emergency · {request.emergencyType?.replaceAll('_', ' ').toLowerCase() || 'Urgent repair'}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 self-center text-right max-sm:order-last max-sm:w-full sm:max-w-[38%] sm:flex-col sm:items-end">
        <span className="text-sm font-semibold">Agreed price</span>
        <strong className="text-xl tabular-nums [overflow-wrap:anywhere]">PKR {formatDecimalPrice(booking.agreedPrice.replace(/\.0+$/, ''))}</strong>
      </div>
      <ProviderActions name={request.category.name}>
        <ComplaintLink role="provider" type="BOOKING" id={id} />
      </ProviderActions>
    </header>
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted [&>div]:flex [&>div]:min-w-0 [&>div]:gap-x-2 [&_dt]:font-semibold [&_dt]:text-navy [&_dd]:[overflow-wrap:anywhere]">
      {stage && <div><dt>Stage</dt><dd>{stage}</dd></div>}
      {context?.name && <div><dt>Customer</dt><dd>{context.name}</dd></div>}
      <div><dt>{event}</dt><dd><time dateTime={at}>{date.format(new Date(at))}</time></dd></div>
      {days > 0 && warranty.status !== 'NOT_OFFERED' && <div><dt>Warranty</dt>
        <dd>{days} {days === 1 ? 'day' : 'days'}{coverage && ' · ' + coverage}</dd></div>}
      {payment && !payment.review && <div><dt>Payment</dt><dd>{payment.status}</dd></div>}
    </dl>
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
      {payment?.review && <p role="status" className="mr-auto rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 max-sm:w-full">
        {payment.status}
      </p>}
      <div className="flex gap-2 text-center max-sm:w-full max-sm:[&_a]:grow max-sm:[&_a]:px-2">
        {payment?.review
          ? <Link className={journey ? outlined : primary} to={details + '#payable-amount'} onClick={focusPayment}>Review payment</Link>
          : <Link className={journey ? outlined : primary} to={details}>View booking</Link>}
        {journey && <Link className={primary} to={tracking}>{action || 'Track service'}</Link>}
      </div>
    </div>
  </li>;
}

export default function ProviderBookingList() {
  const dispatch = useDispatch();
  const [tab, setTab] = useState('all');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadBookings('provider', signal).then(({ bookings, limit }) => {
      if (signal.aborted) return;
      const groups = groupBookings(bookings);
      const counts = Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.length]));
      setResult({ groups, counts, limit });
    }).catch(error => {
      if (signal.aborted) return;
      const status = error.response?.status;
      if (status === 401) dispatch(restoreSession());
      setResult({ failed: true, denied: status === 401 || status === 403 });
    });
    return () => controller.abort();
  }, [attempt, dispatch]);

  function refresh() {
    setResult(null);
    setAttempt(value => value + 1);
    setPage(1);
  }
  function changePage(next) {
    setPage(next);
    globalThis.document?.getElementById?.('bookings-title')?.focus();
  }
  const rows = result?.groups?.[tab];
  const last = rows && Math.ceil(rows.length / result.limit);
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 id="bookings-title" tabIndex={-1} className="scroll-mt-24 text-2xl font-bold tracking-tight sm:text-3xl">My bookings</h1>
      {!result?.denied && <button type="button" className="grid size-11 place-items-center rounded-lg text-muted hover:bg-navy-light hover:text-navy disabled:opacity-50"
        aria-label="Refresh bookings" title="Refresh bookings" disabled={!result} onClick={refresh}>
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" />
        </svg>
      </button>}
    </header>
    {!result?.denied && <ProviderTabs label="Booking status" tabs={tabs} tab={tab} counts={result?.counts} setTab={setTab} setPage={setPage} />}
    {!result ? <p role="status" className={panel}>Loading your bookings…</p>
      : result.failed ? <div role="alert" className={panel + ' space-y-3'}>
        <p>{result.denied ? 'Your booking access could not be confirmed.' : 'Unable to load bookings. Please try again.'}</p>
        {!result.denied && <button type="button" className={button} onClick={refresh}>Retry</button>}
      </div>
        : !rows.length ? <p role="status" className={panel + ' text-center text-muted'}>
          {tab === 'all' ? 'No bookings yet.' : 'No ' + tabs[tab].toLowerCase() + ' bookings.'}
        </p> : <>
          <ul className="space-y-3">{rows.slice((page - 1) * result.limit, page * result.limit).map(booking =>
            <BookingCard key={booking.id} booking={booking} />)}</ul>
          {last > 1 && <nav aria-label="Booking pagination" className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={button} disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</button>
            <span className="text-sm text-muted">Page {page} of {last}</span>
            <button type="button" className={button} disabled={page >= last} onClick={() => changePage(page + 1)}>Next</button>
          </nav>}
        </>}
  </div>;
}
