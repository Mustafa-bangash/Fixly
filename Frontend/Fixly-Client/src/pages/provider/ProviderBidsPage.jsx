import { emergencyTypeLabel } from '../../utils/repairRequest.js';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import api from '../../api/axiosInstance.js';
import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useParams } from 'react-router-dom';
import { bidRequestStatus, bidStatuses, getProviderBid, listProviderBids } from '../../api/providerBidApi.js';
import { isProviderRequestId, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { formatDecimalPrice, requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs';
const link = 'text-sm font-semibold text-brand hover:underline';
const button = 'rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50';

function BidSummary({ bid }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {bid.request.isEmergency && <div><dt className="font-semibold text-danger">Emergency · {emergencyTypeLabel(bid.request.emergencyType)}</dt><dd>Bidding deadline: {requestDate(bid.request.biddingDeadline)}</dd></div>}
      <div><dt className="font-semibold text-navy">Warranty</dt><dd>{bid.warrantyDays ? `${bid.warrantyDays} days · Workmanship only` : 'No Warranty'}</dd></div>
      <div><dt className="font-semibold text-navy">Bid Amount</dt><dd className="wrap-break-word">PKR {formatDecimalPrice(bid.price)}</dd></div>
      <div>
        <dt className="font-semibold text-navy">Bid Status</dt>
        <dd>
          {bid.statusLabel || bidStatuses[bid.status]}
          {bid.statusMessage && <p className="mt-1 text-muted">{bid.statusMessage}</p>}
        </dd>
      </div>
      <div><dt className="font-semibold text-navy">Request Status</dt><dd>{bidRequestStatus(bid.request)}</dd></div>
      {bid.etaMinutes != null && <div><dt className="font-semibold text-navy">Quoted ETA</dt><dd> {bid.etaMinutes} minutes · Estimate, not a guarantee.</dd></div>}
      <div><dt className="font-semibold text-navy">Submitted</dt><dd>{requestDate(bid.createdAt)}</dd></div>
    </dl>
  );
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
  return <form onSubmit={save} className="space-y-2">
    <label>Revise workmanship warranty <select value={days} onChange={e => setDays(Number(e.target.value))} disabled={busy}>
      {[0, 7, 15, 30, 60, 90].map(d => <option key={d} value={d}>{d ? `${d} days` : 'No Warranty'}</option>)}
    </select></label>
    {bid.request.isEmergency && <label className="block">Estimated arrival time in minutes (required)
      <input type="number" min="1" max="2147483647" step="1" required disabled={busy} value={eta} onChange={e => setEta(e.target.value)} className="ml-2 rounded border border-line p-2" />
      <span className="block text-sm text-muted">This is an estimate, not a guarantee.</span>
    </label>}
    <button className={button} disabled={busy}>{bid.request.isEmergency ? 'Save bid changes' : 'Save warranty'}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function BidDetails({ bid, onSaved }) {
  return (
    <article className={`${panel} space-y-4`}>
      <h2 className="wrap-break-word text-xl font-bold text-navy">{bid.request.category.name}</h2>
      <BidSummary bid={bid} />
      <ComplaintLink role="provider" type="BID" id={bid.id} />
      {bid.status === 'PENDING' && bid.canViewRequest && <WarrantyRevision key={`${bid.id}:${bid.warrantyDays}`} bid={bid} onSaved={onSaved} />}
      <section>
        <h3 className="text-sm font-semibold text-navy">Your Proposal</h3>
        <p className="mt-1 whitespace-pre-wrap wrap-break-word text-sm">{bid.note || 'No proposal recorded.'}</p>
      </section>
      {bid.status === 'ACCEPTED' && bid.statusLabel === 'Job Won' && (
        <Link className={link} to={ROUTES.providerBookings}>Go to My Bookings</Link>
      )}
      {bid.canViewRequest && (
        <Link className={link} to={generatePath(ROUTES.providerJobDetail, { id: bid.requestId })}>View Job Details</Link>
      )}
    </article>
  );
}

function BidList({ data, setPage }) {
  const { bids, pagination } = data;
  const { page, totalPages, total } = pagination;
  if (!total) {
    return <div className={`${panel} space-y-2`}><p>You haven't submitted any bids yet.</p><Link className={link} to={ROUTES.providerRequests}>Browse Available Jobs</Link></div>;
  }
  return (
    <>
      <ul className="space-y-4">
        {bids.map(bid => (
          <li key={bid.id} className={`${panel} space-y-3`}>
            <h2 className="wrap-break-word text-lg font-bold text-navy">{bid.request.category.name}</h2>
            <BidSummary bid={bid} />
      <ComplaintLink role="provider" type="BID" id={bid.id} />
            <Link className={link} to={generatePath(ROUTES.providerBidDetail, { bidId: bid.id })}>View Details</Link>
          </li>
        ))}
      </ul>
      {page > totalPages && <p role="status">This page is unavailable. Use Previous to return to an available page.</p>}
      <nav aria-label="Bid pagination" className="flex flex-wrap items-center gap-3">
        <button type="button" className={button} disabled={page === 1} onClick={() => setPage(Math.min(page - 1, totalPages))}>Previous</button>
        <span className="text-sm text-muted">Page {page} of {Math.min(totalPages, PROVIDER_REQUEST_MAX_PAGE)}</span>
        <button type="button" className={button} disabled={page >= Math.min(totalPages, PROVIDER_REQUEST_MAX_PAGE)} onClick={() => setPage(page + 1)}>Next</button>
      </nav>
    </>
  );
}

function BidContent({ bidId }) {
  const dispatch = useDispatch();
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
          : await listProviderBids(page, controller.signal);
        if (!controller.signal.aborted) setResult({ page, attempt, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        const status = error?.response?.status;
        setResult({ page, attempt, error: true, status });
        if (status === 401) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [attempt, bidId, dispatch, invalid, page]);

  const loading = !invalid && (result?.page !== page || result.attempt !== attempt);
  const notFound = invalid || (bidId && result?.status === 404);
  const authError = [401, 403].includes(result?.status);
  return (
    <div className="space-y-5">
      {bidId && <Link className={link} to={ROUTES.providerBids}>← Back to My Bids</Link>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-navy">{bidId ? 'Bid Details' : 'My Bids'}</h1>
        {!invalid && !notFound && !authError && <button type="button" className={button} disabled={loading} onClick={refresh}>Refresh</button>}
      </header>
      {loading ? <p role="status" className={panel}>Loading {bidId ? 'bid details' : 'your bids'}…</p>
        : notFound ? <p role="alert" className={panel}>This bid could not be found or accessed.</p>
          : result.error ? (
            <div role="alert" className={`${panel} space-y-3`}>
              <p>{authError ? 'Your provider session could not be confirmed.' : 'Unable to load bids. Please try again.'}</p>
              {!authError && <button type="button" className={button} onClick={refresh}>Retry</button>}
            </div>
          ) : bidId ? <BidDetails bid={result.data} onSaved={refresh} /> : <BidList data={result.data} setPage={setPage} />}
    </div>
  );
}

export default function ProviderBidsPage() {
  const { bidId } = useParams();
  const providerId = useSelector(selectCurrentUser)?.id;
  return providerId && <BidContent key={`${providerId}:${bidId ?? ''}`} bidId={bidId} />;
}
