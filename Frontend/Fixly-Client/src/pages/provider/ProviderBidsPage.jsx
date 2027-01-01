import { ProviderActions, ProviderTabs } from '../../components/common/ProviderListControls.jsx';
import CustomerBack from '../../components/common/CustomerBack.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { emergencyTypeLabel } from '../../utils/repairRequest.js';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import api from '../../api/axiosInstance.js';
import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useParams } from 'react-router-dom';
import { bidStatuses, getProviderBid, listProviderBids } from '../../api/providerBidApi.js';
import { isProviderRequestId, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs';
const button = 'rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50';

const detailDate = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});
const detailPanel = 'min-w-0 space-y-4 rounded-xl border border-line bg-white p-4 sm:p-5';

function BidSummary({ bid, onSaved }) {
  const { price, warrantyDays, etaMinutes, booking, request } = bid;
  const pending = bid.status === 'PENDING';
  const showJob = pending && bid.canViewRequest;
  return <aside aria-labelledby="bid-summary" className={detailPanel}>
    <h2 id="bid-summary" className="text-lg font-bold">Bid summary</h2>
    <dl className="grid gap-4 rounded-xl bg-page p-4 text-sm text-muted sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] lg:grid-cols-1 [&_dd]:mt-1 [&_dd]:text-navy">
      <div>
        <dt>Quoted price</dt>
        <dd className="text-2xl font-bold tracking-tight tabular-nums [overflow-wrap:anywhere]">PKR {formatDecimalPrice(price.replace(/\.0+$/, ''))}</dd>
      </div>
      {etaMinutes != null && <div>
        <dt>Estimated arrival</dt>
        <dd className="text-base font-semibold">{etaMinutes} {etaMinutes === 1 ? 'minute' : 'minutes'}
          <span className="block text-xs font-normal leading-5 text-muted">Arrival time may vary.</span>
        </dd>
      </div>}
      {warrantyDays != null && <div>
        <dt>Warranty</dt>
        <dd className="text-base font-semibold">{warrantyDays === 0 ? 'No warranty'
          : warrantyDays + (warrantyDays === 1 ? ' day' : ' days') + ' · Workmanship only'}</dd>
      </div>}
    </dl>
    {booking && <Link className={primary + ' w-full'} to={generatePath(ROUTES.providerBookingDetail, { bookingId: booking.id })}>View booking</Link>}
    {showJob && <div className="grid gap-2">
      {bid.canRevise === true && request.status === 'OPEN' && request.biddingDeadline && (
        <details className="group">
          <summary className={primary + ' w-full cursor-pointer list-none group-open:bg-navy [&::-webkit-details-marker]:hidden'}>
            <span className="group-open:hidden">Revise bid</span>
            <span className="hidden group-open:inline">Close revision</span>
          </summary>
          <WarrantyRevision bid={bid} onSaved={onSaved} />
        </details>
      )}
      <Link className={outlined} to={generatePath(ROUTES.providerJobDetail, { id: bid.requestId })}>View job details</Link>
    </div>}
  </aside>;
}

function WarrantyRevision({ bid, onSaved }) {
  const [eta, setEta] = useState(bid.etaMinutes == null ? '' : String(bid.etaMinutes));
  const [days, setDays] = useState(bid.warrantyDays ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    setError('');
    if (bid.request.isEmergency && (!/^[1-9]\d*$/.test(eta) || Number(eta) > 2147483647)) {
      setError('Enter an estimated arrival time in whole minutes.'); return;
    }
    setBusy(true);
    try {
      await api.put(`/provider/requests/${bid.requestId}/bids/${bid.id}`, {
        price: bid.price, note: bid.note, warrantyDays: days,
        ...(bid.request.isEmergency ? { etaMinutes: Number(eta) } : bid.etaMinutes != null ? { etaMinutes: bid.etaMinutes } : {}),
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not verify revision. Refresh before retrying.');
    } finally { setBusy(false); }
  }
  return <form onSubmit={save} className="space-y-3 py-3 text-sm font-semibold">
    <label>Revise workmanship warranty <select className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-white px-3" value={days} onChange={e => setDays(Number(e.target.value))} disabled={busy}>
      {[0, 7, 15, 30, 60, 90].map(d => <option key={d} value={d}>{d ? `${d} days` : 'No Warranty'}</option>)}
    </select></label>
    {bid.request.isEmergency && <label className="block">Estimated arrival time in minutes (required)
      <input type="number" min="1" max="2147483647" step="1" required disabled={busy} value={eta} onChange={e => setEta(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-line px-3" />
    </label>}
    <button className={primary + ' w-full disabled:opacity-50'} disabled={busy}>{bid.request.isEmergency ? 'Save bid changes' : 'Save warranty'}</button>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </form>;
}

function BidDetails({ bid, onSaved }) {
  const { request, booking, status, note } = bid;
  const color = status === 'ACCEPTED' ? 'bg-emerald-50 text-emerald-800'
    : status === 'PENDING' ? 'bg-amber-50 text-amber-800' : 'bg-page text-muted';
  const context = booking ? bookingLabels[booking.status]
    : bid.statusLabel === 'Job Awarded to Another Provider' ? 'Awarded to another provider'
      : requestLabels[request.status];
  return <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <article className={detailPanel}>
      <header className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 sm:gap-x-4 sm:gap-y-1">
        <div className="empty:hidden sm:row-span-2"><ServicePhoto name={request.category.name} /></div>
        <div className="col-start-2 row-start-1 flex flex-wrap items-center gap-2 sm:self-end">
          <h2 className="text-lg font-bold leading-tight sm:text-xl">{request.category.name}</h2>
          <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + color}>{bidStatuses[status]}</span>
        </div>
        <div className="col-span-full row-start-2 text-sm text-muted sm:col-span-1 sm:col-start-2 sm:self-start">
          <p>Submitted <time dateTime={bid.createdAt}>{detailDate.format(new Date(bid.createdAt))} PKT</time></p>
          {request.isEmergency && <p className="mt-1 font-semibold text-danger">Emergency · {emergencyTypeLabel(request.emergencyType)}</p>}
        </div>
        <div className="col-start-3 row-start-1 self-start sm:row-span-2"><BidActions bid={bid} /></div>
      </header>
      {note?.trim() && <section className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">Your proposal</h3>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink [overflow-wrap:anywhere]">{note}</p>
      </section>}
      {context && <p className={'flex items-center gap-2 text-sm font-medium ' + (booking?.status === 'COMPLETED' ? 'text-emerald-800' : 'text-muted')}>
        {booking?.status === 'COMPLETED' && <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" />
        </svg>}
        {context}
      </p>}
      {status === 'PENDING' && request.isEmergency && request.status === 'OPEN' && request.biddingDeadline &&
        <p className="text-sm text-muted">Bidding deadline <time dateTime={request.biddingDeadline}>{detailDate.format(new Date(request.biddingDeadline))} PKT</time></p>}
    </article>
    <BidSummary bid={bid} onSaved={onSaved} />
  </div>;
}

const tabs = { all: 'All', pending: 'Pending', accepted: 'Accepted', closed: 'Closed' };
const submitted = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric',
});
const bookingLabels = {
  CONFIRMED: 'Booking confirmed', IN_PROGRESS: 'Service in progress',
  COMPLETED: 'Service completed', DISPUTED: 'Booking disputed',
};
const requestLabels = { CANCELLED: 'Request cancelled', EXPIRED: 'Request expired', BIDDING_CLOSED: 'Bidding closed' };
const outlined = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-navy/40 px-4 text-sm font-semibold text-navy hover:bg-page';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-navy';
const secondary = 'inline-flex min-h-11 items-center justify-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand';

function BidActions({ bid }) {
  return <ProviderActions name={bid.request.category.name}>
    <ComplaintLink role="provider" type="BID" id={bid.id} />
  </ProviderActions>;
}

function BidCard({ bid }) {
  const { request, booking, status, warrantyDays, etaMinutes } = bid;
  const name = request.category.name;
  const color = status === 'ACCEPTED' ? 'bg-emerald-50 text-emerald-800'
    : status === 'PENDING' ? 'bg-amber-50 text-amber-800' : 'bg-page text-muted';
  const context = booking ? bookingLabels[booking.status]
    : bid.statusLabel === 'Job Awarded to Another Provider' ? 'Awarded to another provider'
      : requestLabels[request.status];
  const amount = formatDecimalPrice(bid.price.replace(/\.0+$/, ''));
  const warranty = warrantyDays == null ? 'Not provided' : warrantyDays === 0 ? 'No warranty'
    : warrantyDays + (warrantyDays === 1 ? ' day' : ' days') + ' · Workmanship only';
  return <li className="space-y-3 rounded-xl border border-line bg-white p-3 text-navy focus-within:border-brand/50 sm:p-5">
    <div className="flex items-start gap-2 sm:gap-4">
      <ServicePhoto name={name} />
      <div className="min-w-0 flex-1 self-center [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-semibold leading-tight sm:text-lg">{name}</h2>
          <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + color}>{bidStatuses[status]}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted">
          <time dateTime={bid.createdAt}>Submitted <span className="inline-block">{submitted.format(new Date(bid.createdAt))}</span></time>
          {request.isEmergency && <span className="font-semibold text-danger">Emergency · {emergencyTypeLabel(request.emergencyType)}</span>}
        </div>
      </div>
      <BidActions bid={bid} />
    </div>
    <dl className="grid gap-2 rounded-xl bg-page p-3 text-sm text-muted sm:grid-cols-[1fr_1fr_1.2fr] sm:gap-4 sm:p-4 [&>div]:min-w-0 max-sm:[&>div]:flex max-sm:[&>div]:flex-wrap max-sm:[&>div]:items-baseline max-sm:[&>div]:justify-between max-sm:[&>div]:gap-x-2 [&_dd]:text-navy [&_dd]:[overflow-wrap:anywhere] sm:[&_dd]:mt-1 sm:[&_dd]:leading-7">
      <div>
        <dt>Bid amount</dt>
        <dd className="text-xl font-bold tabular-nums">PKR {amount}</dd>
      </div>
      <div>
        <dt>Estimated arrival</dt>
        <dd className="font-semibold sm:text-base">{etaMinutes == null ? 'Not provided' : etaMinutes + (etaMinutes === 1 ? ' minute' : ' minutes')}</dd>
      </div>
      <div>
        <dt>Warranty</dt>
        <dd className="font-semibold sm:text-base">{warranty}</dd>
      </div>
    </dl>
    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
      {context && <p className="mr-auto text-sm text-muted">{context}</p>}
      <div className="flex gap-2 max-sm:w-full max-sm:[&_a]:grow max-sm:[&_a]:px-2">
        <Link className={booking ? outlined : primary}
          to={generatePath(ROUTES.providerBidDetail, { bidId: bid.id })}>View bid</Link>
        {booking && <Link className={primary} to={generatePath(ROUTES.providerBookingDetail, { bookingId: booking.id })}>View booking</Link>}
      </div>
    </div>
  </li>;
}

function BidList({ data, tab, setPage }) {
  const { bids, pagination, counts } = data;
  const { page, totalPages, total } = pagination;
  const last = Math.min(totalPages, PROVIDER_REQUEST_MAX_PAGE);
  if (!counts.all) {
    return <div className={panel + ' space-y-2 text-center'}><p>You haven't submitted any bids yet.</p>
      <Link className={secondary} to={ROUTES.providerRequests}>Browse available jobs</Link></div>;
  }
  if (!total) return <p role="status" className={panel + ' text-center text-muted'}>No {tabs[tab].toLowerCase()} bids.</p>;
  if (page > last) return <div role="status" className={panel}>
    This page is no longer available. <button className={secondary} onClick={() => setPage(1)}>First page</button>
  </div>;
  return <>
    <ul className="space-y-3">{bids.map(bid => <BidCard key={bid.id} bid={bid} />)}</ul>
    {last > 1 && <nav aria-label="Bid pagination" className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className={button} disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="text-sm text-muted">Page {page} of {last}</span>
      <button type="button" className={button} disabled={page >= last} onClick={() => setPage(page + 1)}>Next</button>
    </nav>}
  </>;
}

function BidContent({ bidId }) {
  const dispatch = useDispatch();
  const [tab, setTab] = useState('all');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const invalid = bidId !== undefined && !isProviderRequestId(bidId);
  const refresh = () => setAttempt(value => value + 1);

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    async function load() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      try {
        const data = bidId
          ? await getProviderBid(bidId, controller.signal)
          : await listProviderBids(page, controller.signal, tab);
        if (!controller.signal.aborted) setResult({ tab, page, attempt, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        const status = error?.response?.status;
        setResult({ tab, page, attempt, error: true, status });
        if (status === 401) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [attempt, bidId, dispatch, invalid, page, tab]);

  const loading = !invalid && (result?.tab !== tab || result.page !== page || result.attempt !== attempt);
  const notFound = invalid || (bidId && result?.status === 404);
  const authError = [401, 403].includes(result?.status);
  const counts = !loading && result?.data?.counts;
  const deadline = bidId && !loading && result?.data?.canViewRequest && result.data.status === 'PENDING'
    ? result.data.request.biddingDeadline : null;
  useEffect(() => {
    if (!deadline) return;
    const remaining = Date.parse(deadline) - Date.now();
    if (remaining <= 0 || remaining > 2147483647) return;
    const timer = setTimeout(() => setAttempt(value => value + 1), remaining + 1);
    return () => clearTimeout(timer);
  }, [deadline]);
  function changePage(next) {
    setPage(next);
    globalThis.document?.getElementById('bids-title')?.focus();
  }
  return (
    <div className={bidId ? 'mx-auto max-w-[1080px] space-y-4 text-navy [overflow-wrap:anywhere] [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand' : 'mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand'}>
      {bidId && <CustomerBack to={ROUTES.providerBids}>Back to My bids</CustomerBack>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        {bidId ? <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Bid details</h1>
          : <h1 id="bids-title" tabIndex={-1} className="scroll-mt-24 text-2xl font-bold tracking-tight sm:text-3xl">My bids</h1>}
        {!invalid && !notFound && !authError && <button type="button" className="grid size-11 place-items-center rounded-lg text-muted hover:bg-navy-light hover:text-navy disabled:opacity-50"
            aria-label={bidId ? 'Refresh bid' : 'Refresh bids'} title={bidId ? 'Refresh bid' : 'Refresh bids'} disabled={loading} onClick={refresh}>
            <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" />
            </svg>
          </button>}
      </header>
      {!bidId && !authError && <ProviderTabs label="Bid status" tabs={tabs} tab={tab} counts={counts} setTab={setTab} setPage={setPage} />}
      {loading ? <p role="status" className={panel}>Loading {bidId ? 'bid details' : 'your bids'}…</p>
        : notFound ? <p role="alert" className={panel}>This bid could not be found or accessed.</p>
          : result.error ? (
            <div role="alert" className={`${panel} space-y-3`}>
              <p>{authError ? 'Your provider session could not be confirmed.' : 'Unable to load bids. Please try again.'}</p>
              {!authError && <button type="button" className={button} onClick={refresh}>Retry</button>}
            </div>
          ) : bidId ? <BidDetails bid={result.data} onSaved={refresh} /> : <BidList data={result.data} tab={tab} setPage={changePage} />}
    </div>
  );
}

export default function ProviderBidsPage() {
  const { bidId } = useParams();
  const providerId = useSelector(selectCurrentUser)?.id;
  return providerId && <BidContent key={`${providerId}:${bidId ?? ''}`} bidId={bidId} />;
}
