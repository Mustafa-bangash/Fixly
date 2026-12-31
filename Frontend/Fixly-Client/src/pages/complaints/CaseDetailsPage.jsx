import CustomerBack from '../../components/common/CustomerBack.jsx';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, useLocation, useParams } from 'react-router-dom';
import { selectCurrentUser } from '../../store/authSlice.js';
import { getCase, withdrawCaseComplaint } from '../../api/caseDashboardApi.js';
import { caseBase, caseDate, caseEventLabels, caseSourceLabels, caseStatusLabels, caseTitle } from '../../utils/caseDashboard.js';
import { ROUTES } from '../../utils/routes.js';
const button = 'min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-brand disabled:opacity-50';
export function CaseDetails({ role, source, id, userId }) {
  const { state } = useLocation();
  const [result, setResult] = useState(null), [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const [expired, setExpired] = useState(false);
  const lifetime = useRef(null), inFlight = useRef(false), withdrawalKey = useRef(null);
  useCaseUpdates(userId, setAttempt);
  const key = `${source}:${id}:${attempt}`;
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    getCase(source, id, controller.signal).then(data => {
      if (data?.id !== id || data.source !== source) throw new Error('Invalid case');
      if (!controller.signal.aborted) { setResult({ key, data }); setExpired(false); }
    }).catch(error => { if (!controller.signal.aborted) setResult({ key, error: true, missing: error.response?.status === 404 }); });
    return () => controller.abort();
  }, [source, id, key]);
  async function withdraw() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setNotice('');
    const signal = lifetime.current.signal;
    try {
      withdrawalKey.current ??= globalThis.crypto.randomUUID();
      const response = await withdrawCaseComplaint(id, withdrawalKey.current, signal);
      if (response.complaint?.id !== id || response.complaint.status !== 'WITHDRAWN') throw new Error('Unconfirmed withdrawal');
      if (!signal.aborted) { setNotice('Complaint withdrawn. Your submission and evidence are retained.'); setConfirm(false); setAttempt(v => v + 1); }
    } catch (error) {
      if (signal.aborted) return;
      if (error.response?.status === 409) { setNotice('Withdrawal is no longer available. Review may have started.'); setConfirm(false); setAttempt(v => v + 1); }
      else setNotice('Unable to confirm withdrawal. Retry with the same request, or refresh the case to check its status.');
    } finally { inFlight.current = false; if (!signal.aborted) setBusy(false); }
  }
  const current = result?.key === key ? result : null, item = current?.data;
  const canWithdraw = item?.source === 'COMPLAINT' && item.canWithdraw === true && item.status === 'SUBMITTED' && !item.reviewStartedAt;
  const photos = item?.evidence?.photos?.filter(photo => typeof photo.url === 'string' && photo.url.startsWith('https://')) ?? [];
  return <div className="mx-auto max-w-3xl space-y-5">
    {role === 'provider' ? <Link to={caseBase(role)} className="text-sm font-semibold text-brand underline">Back to Complaints &amp; Disputes</Link>
      : state?.caseNotifications
        ? <CustomerBack to={ROUTES.customerNotifications} state={state}>Back to case notifications</CustomerBack>
        : <CustomerBack to={{ pathname: caseBase(role), search: state?.caseSearch }}>Back to Complaints &amp; Disputes</CustomerBack>}
    {notice && <p role="status" className="rounded-lg bg-page p-3 text-sm">{notice}</p>}
    {!current ? <p role="status">Loading case…</p> : current.error ? <div role="alert"><h1 className="text-xl font-bold">{current.missing ? 'Case unavailable' : 'Unable to load case'}</h1><p>This case may be unavailable or you may not have access.</p><button type="button" className={button} onClick={() => setAttempt(v => v + 1)}>Retry loading case</button></div> : <>
      <header className="space-y-2"><p className="text-sm font-bold text-brand">{caseSourceLabels[item.source]}</p><h1 className="text-2xl font-bold text-navy">{caseTitle(item)}</h1>
        <p>Status: {caseStatusLabels[item.status] ?? item.status}</p>{role === 'provider' && <p className="wrap-break-word text-xs text-muted">Reference: {item.id}</p>}</header>
      <section className="space-y-3 rounded-xl border border-line bg-white p-4 sm:p-6" aria-label="Case details">
        <p className="text-sm">{source === 'COMPLAINT' ? 'This complaint is private to you and authorized Admin staff. The reported user is not notified.' : role === 'customer' ? 'Both booking participants can see this dispute.' : 'This structured dispute is visible to the original booking participants. Its existing lifecycle is unchanged.'}</p>
        {item.reason && <p className="whitespace-pre-wrap wrap-break-word text-sm"><strong>Reported reason:</strong> {item.reason}</p>}
        <p className="whitespace-pre-wrap wrap-break-word">{item.description || 'No additional description recorded.'}</p>
        <div className="flex flex-wrap gap-3">
          {item.bookingId && <Link className="text-sm font-semibold text-brand underline" to={`${role === 'provider' ? ROUTES.providerBookings : ROUTES.customerBookings}/${encodeURIComponent(item.bookingId)}`}>Open original booking</Link>}
          {item.context?.type === 'BID' && <Link className="text-sm font-semibold text-brand underline" to={role === 'provider' ? `${ROUTES.providerBids}/${encodeURIComponent(item.context.id)}` : ROUTES.requests}>Open related offers</Link>}
          {item.context?.type === 'CONVERSATION' && <Link className="text-sm font-semibold text-brand underline" to={role === 'provider' ? `${ROUTES.providerMessages}?conversationId=${encodeURIComponent(item.context.id)}` : ROUTES.messages}>Open messages</Link>}
          {item.claimId && <Link className="text-sm font-semibold text-brand underline" to={role === 'provider' ? ROUTES.providerWarrantyClaims : ROUTES.customerWarranties}>Open warranty claims</Link>}
        </div>
        {role === 'provider' && item.claimId && <p className="wrap-break-word text-xs text-muted">Warranty claim reference: {item.claimId}</p>}
        <button type="button" className={button} disabled={busy} onClick={() => { setConfirm(false); setAttempt(v => v + 1); }}>Refresh case and evidence</button>
      </section>
      <section aria-label="Supporting evidence" className="space-y-3 rounded-xl border border-line bg-white p-4 sm:p-6"><h2 className="font-bold text-navy">Supporting evidence</h2>
        {!photos.length ? <p className="text-sm text-muted">No supporting photos are attached to this case. Other service evidence retains its existing access rules.</p> : <>
          <p className="text-xs text-muted">Private image links expire. Refresh this case if a photo is unavailable.</p>
          {item.evidence.description && <p className="whitespace-pre-wrap wrap-break-word text-sm">{item.evidence.description}</p>}
          {expired && <p role="status" className="text-sm">A photo is unavailable or its link expired. Refresh the case to try again.</p>}
          <ul className="grid gap-3 sm:grid-cols-2">{photos.map(photo => <li key={photo.position}><a href={photo.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><img src={photo.url} alt={`Supporting photo ${photo.position}`} loading="lazy" referrerPolicy="no-referrer" className="h-48 w-full rounded-lg border border-line object-contain" onError={() => setExpired(true)} /></a></li>)}</ul>
        </>}
      </section>
      <section aria-label="Case history" className="space-y-3 rounded-xl border border-line bg-white p-4 sm:p-6"><h2 className="font-bold text-navy">Case history</h2><p className="text-xs text-muted">Oldest first · Asia/Karachi (Pakistan time). Only recorded milestones are shown.</p>
        <ol className="space-y-3 border-l-2 border-line pl-4">{item.timeline?.map(event => <li key={event.id}><p className="text-sm font-semibold">{caseEventLabels[event.kind] ?? 'Case update'}</p><time className="text-xs text-muted" dateTime={event.at}>{caseDate(event.at)}</time></li>)}</ol>
      </section>
      <section aria-label="Case communication" className="rounded-xl border border-line bg-white p-4 text-sm sm:p-6"><h2 className="font-bold text-navy">Case communication</h2><p className="mt-2">Case messaging is not available yet.{role === 'provider' && ' This case reference keeps future communication separate from marketplace chat.'}</p></section>
      {canWithdraw && <section className="space-y-3 rounded-xl border border-line bg-white p-4 sm:p-6"><h2 className="font-bold">Withdraw complaint</h2><p className="text-sm">Withdrawal is available only before Admin review. Your submission and evidence will remain in history.</p>
        {!confirm ? <button type="button" className={button} disabled={busy} aria-expanded={confirm} onClick={() => setConfirm(true)}>Withdraw complaint</button> : <div role="group" aria-label="Confirm complaint withdrawal" className="space-y-3"><p>Withdraw this complaint?</p><div className="flex flex-wrap gap-3"><button type="button" className={button} disabled={busy} onClick={withdraw}>{busy ? 'Withdrawing…' : 'Confirm withdrawal'}</button><button type="button" className={button} disabled={busy} onClick={() => setConfirm(false)}>Keep complaint</button></div></div>}
      </section>}
    </>}
  </div>;
}
export default function CaseDetailsPage({ role = 'customer' }) {
  const user = useSelector(selectCurrentUser), { source, caseId } = useParams();
  return <CaseDetails key={`${user?.id}:${role}:${source}:${caseId}`} userId={user?.id} role={role} source={source} id={caseId} />;
}
