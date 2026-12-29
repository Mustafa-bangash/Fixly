import WarrantyDisputes from '../../components/warranties/WarrantyDisputes.jsx';
import WarrantyRevisitSchedule from '../../components/warranties/WarrantyRevisitSchedule.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { useBookingJourneyUpdates } from '../../hooks/useBookingJourneyUpdates.js';
import { claimActions, claimDate as date } from '../../utils/warrantyClaims.js';
const button = 'rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50';
export default function WarrantiesPage({ role = 'customer' }) {
  const [page, setPage] = useState(1), [refresh, setRefresh] = useState(0);
  const [data, setData] = useState(null), [error, setError] = useState('');
  const endpoint = role === 'customer' ? '/customer/warranties' : '/provider/warranty-claims';
  useEffect(() => {
    const controller = new AbortController();
    api.get(endpoint, { params: { page }, signal: controller.signal }).then(r => { setData(r.data); setError(''); }).catch(e => { if (!controller.signal.aborted) setError(e.response?.data?.message || 'Unable to load warranties.'); });
    return () => controller.abort();
  }, [endpoint, page, refresh]);
  useEffect(() => {
    const origin = new URL(api.defaults.baseURL, window.location.origin).origin;
    const socket = io(`${origin}/booking-location`, { withCredentials: true, forceNew: true });
    const reconcile = () => setRefresh(v => v + 1);
    socket.on('warranty:changed', reconcile).on('connect', reconcile);
    return () => { socket.removeAllListeners(); socket.disconnect(); };
  }, []);
  useEffect(() => { const timer = setInterval(() => setRefresh(v => v + 1), 15000); return () => clearInterval(timer); }, []);
  return <section className="mx-auto max-w-3xl space-y-5"><h1 className="text-2xl font-bold">{role === 'customer' ? 'My Warranties' : 'Warranty Claims'}</h1>
    {error && <p role="alert">{error}</p>}{!data && !error && <p>Loading…</p>}
    {data?.warranties.map(w => <WarrantyCard key={w.bookingId} item={w} endpoint={endpoint} role={role} refresh={refresh} setRefresh={setRefresh} />)}
    {data?.warranties.length === 0 && <p>No warranties found.</p>}
    {data && <nav aria-label="Warranty pages" className="flex items-center gap-3"><button className={button} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page} of {Math.max(1, data.pagination.totalPages)}</span><button className={button} disabled={page >= data.pagination.totalPages} onClick={() => setPage(p => p + 1)}>Next</button></nav>}
  </section>;
}
function WarrantyCard({ item, endpoint, role, refresh, setRefresh }) {
  const [historyPage, setHistoryPage] = useState(1), [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [description, setDescription] = useState(''), [files, setFiles] = useState([]), [reasons, setReasons] = useState({});
  const key = useRef(null), photoInput = useRef(null);
  useBookingJourneyUpdates(item.bookingId, setRefresh);
  const reload = useCallback(() => setRefresh(v => v + 1), [setRefresh]);
  useEffect(() => {
    const controller = new AbortController();
    api.get(`${endpoint}/${item.bookingId}/claims`, { params: { page: historyPage }, signal: controller.signal }).then(r => setHistory(r.data)).catch(e => { if (!controller.signal.aborted) setError(e.response?.data?.message || 'Unable to load history.'); });
    return () => controller.abort();
  }, [endpoint, item.bookingId, historyPage, refresh]);
  async function send(claim, action) {
    setBusy(true); setError('');
    try {
      if (claim) await api.post(`${endpoint}/${item.bookingId}/claims/${claim.id}`, { action, ...(action === 'reject' && { reason: reasons[claim.id] || '' }) });
      else {
        if (!key.current) key.current = crypto.randomUUID();
        const body = new FormData(); body.append('description', description); files.forEach(f => body.append('photos', f));
        await api.post(`${endpoint}/${item.bookingId}/claims`, body, { headers: { 'Idempotency-Key': key.current } });
        key.current = null; setDescription(''); setFiles([]); if (photoInput.current) photoInput.current.value = '';
      }
      reload();
    } catch (e) { setError(e.response?.data?.message || 'Unable to verify the action. Refresh before retrying.'); }
    finally { setBusy(false); }
  }
  const statusText = value => role === 'provider' ? value : value?.replaceAll('_', ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());
  const active = item.claims.some(c => c.active), warranty = item.warranty;
  return <article className="space-y-4 rounded-xl border border-line bg-white p-5">
    <Link className="break-all text-blue-700 underline" to={`${role === 'customer' ? '/bookings' : '/provider/bookings'}/${item.bookingId}`}>{role === 'customer' ? 'View original booking' : `Original booking ${item.bookingId}`}</Link>
    <p><strong>{item.legacy ? `Historical warranty: ${statusText(item.legacyWarranty.status)}` : statusText(warranty.status.replaceAll('_', ' '))}</strong> · {item.legacy ? 'Historical coverage and duration not recorded' : `${warranty.durationDays} days · Workmanship only`}</p>
    <p>Activated: {date(item.legacy ? item.legacyWarranty.issuedAt : warranty.activatedAt)}<br />Expires: {date(item.legacy ? item.legacyWarranty.expiresAt : warranty.expiresAt)}</p>
    {item.legacy && <p>Historical terms are preserved. New claims require an activated booking warranty.</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {role === 'customer' && warranty.status === 'ACTIVE' && !active && <form className="space-y-3" onSubmit={e => { e.preventDefault(); void send(); }}>
      <label className="block">Problem description<textarea className="mt-2 block min-h-28 w-full rounded-xl border border-line p-3 focus-visible:outline-brand" required maxLength={1000} value={description} disabled={busy} onChange={e => { setDescription(e.target.value); key.current = null; }} /></label>
      <label className="block">Supporting photos (optional, up to 5, 5 MB each)<input ref={photoInput} className="block max-w-full" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => { setFiles(Array.from(e.target.files)); key.current = null; }} /></label>
      <button className={button} disabled={busy || !description.trim() || files.length > 5}>Submit claim</button>
    </form>}
    <h2 className="font-bold">Claim history</h2>
    {history?.claims.length === 0 && <p>No claims submitted.</p>}
    {history?.claims.map(c => <div key={c.id} className="space-y-2 border-t border-line pt-3">
      <p><strong>{c.statusLabel || statusText(c.status.replaceAll('_', ' '))}</strong>{c.overdue && ' · Overdue — provider response still permitted'}{c.historical && ' · Historical record'}</p>
      <p className="whitespace-pre-wrap break-words">{c.description}</p>
      <p>Submitted: {date(c.createdAt)}<br />Response due: {date(c.responseDueAt)}<br />{(role === 'provider' || c.respondedAt) && <>Responded: {date(c.respondedAt)}</>}</p>
      {c.rejectionReason && <p className="break-words">Rejection reason: {c.rejectionReason}</p>}
      {c.closedAt && <p>Closed: {date(c.closedAt)}</p>}{c.withdrawnAt && <p>Withdrawn: {date(c.withdrawnAt)}</p>}
      <div className="flex flex-wrap gap-2">{c.photos.map((p, i) => <a key={i} href={p.url} target="_blank" rel="noreferrer"><img loading={role === 'customer' ? 'lazy' : undefined} className="h-24 w-24 rounded object-cover" src={p.url} alt={`Claim evidence ${i + 1}`} /></a>)}</div>
      {claimActions(role, c).includes('accept') && <div className="space-y-2"><button className={button} disabled={busy} onClick={() => send(c, 'accept')}>Accept claim</button><label className="block">Rejection reason<textarea className="block w-full rounded border p-2" maxLength={1000} value={reasons[c.id] || ''} onChange={e => setReasons(r => ({ ...r, [c.id]: e.target.value }))} /></label><button className={button} disabled={busy || !reasons[c.id]?.trim()} onClick={() => send(c, 'reject')}>Reject claim</button></div>}
      {!c.historical && ['ACCEPTED', 'REPAIR_STARTED', 'CLOSED', 'WITHDRAWN', 'ESCALATED'].includes(c.status) && <Link className="block text-blue-700 underline" to={`${role === 'customer' ? '/warranties' : '/provider/warranty-claims'}/${item.bookingId}/claims/${c.id}/tracking`}>Track warranty repair</Link>}
      {!c.historical && ['ACCEPTED', 'WITHDRAWN', 'ESCALATED'].includes(c.status) && <WarrantyRevisitSchedule endpoint={endpoint} bookingId={item.bookingId} claim={c} refresh={refresh} onChange={reload} disabled={busy} />}
      {!c.historical && <WarrantyDisputes endpoint={endpoint} bookingId={item.bookingId} claimId={c.id} role={role} refresh={refresh} onChange={reload} disabled={busy} />}
      {claimActions(role, c).includes('withdraw') && <button className={button} disabled={busy} onClick={() => send(c, 'withdraw')}>Withdraw claim</button>}
      {claimActions(role, c).includes('acknowledge') && <button className={button} disabled={busy} onClick={() => send(c, 'acknowledge')}>Acknowledge rejection and close</button>}
    </div>)}
    {history && history.pagination.totalPages > 1 && <nav className="flex gap-3" aria-label="Claim history pages"><button className={button} disabled={historyPage <= 1} onClick={() => setHistoryPage(p => p - 1)}>Earlier page</button><span>{historyPage}</span><button className={button} disabled={historyPage >= history.pagination.totalPages} onClick={() => setHistoryPage(p => p + 1)}>Next history page</button></nav>}
  </article>;
}
