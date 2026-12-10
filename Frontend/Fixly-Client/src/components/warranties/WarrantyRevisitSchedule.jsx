import { useEffect, useRef, useState } from 'react';
import api from '../../api/axiosInstance.js';
import { claimDate } from '../../utils/warrantyClaims.js';
import { revisitActionInput } from '../../utils/warrantyRevisit.js';
const button = 'rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-50';
const states = { PENDING: 'Awaiting agreement', CONFIRMED: 'Confirmed', REJECTED: 'Rejected', COUNTERED: 'Counter-proposed', REPLACED: 'Replaced by agreement', CANCELLED: 'Cancelled after withdrawal' };
export default function WarrantyRevisitSchedule({ endpoint, bookingId, claim, refresh, onChange, disabled = false }) {
  const [data, setData] = useState(null), [page, setPage] = useState(1), [localTime, setLocalTime] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const attempt = useRef(null);
  const path = `${endpoint}/${bookingId}/claims/${claim.id}/revisit`;
  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { params: { page }, signal: controller.signal }).then(r => { setData(r.data); }).catch(e => {
      if (!controller.signal.aborted) setError(e.response?.data?.message || 'Unable to load the revisit schedule.');
    });
    return () => controller.abort();
  }, [path, page, refresh, claim.status]);
  async function act(action) {
    if (busy || disabled) return;
    setBusy(true); setError('');
    try {
      const input = revisitActionInput(action, data.schedule.pending, localTime);
      const signature = JSON.stringify(input);
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      const response = await api.post(path, input, { headers: { 'Idempotency-Key': attempt.current.key } });
      setData(current => ({ ...current, schedule: response.data.schedule, serverNow: response.data.serverNow }));
      attempt.current = null; setLocalTime(''); onChange();
    } catch (e) { setError(e.response?.data?.message || e.message || 'Unable to verify the scheduling action. Refresh before retrying.'); }
    finally { setBusy(false); }
  }
  const schedule = data?.schedule;
  const actions = claim.status === 'ACCEPTED' && !claim.historical ? schedule?.actions ?? [] : [];
  return <section className="space-y-3 rounded-lg border border-line bg-page p-3" aria-label="Warranty revisit scheduling">
    <h3 className="font-semibold">Warranty revisit</h3>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!data && !error && <p>Loading schedule…</p>}
    {schedule?.confirmed ? <p><strong>Confirmed appointment:</strong> {claimDate(schedule.confirmed.appointmentAt)}</p> : data && <p>No confirmed appointment.</p>}
    {schedule?.pending && <div className="space-y-1"><p><strong>Pending proposal:</strong> {claimDate(schedule.pending.appointmentAt)}</p>
      <p>Proposed by the {schedule.pending.proposerRole.toLowerCase()}. Confirmation requires the other participant’s acceptance.</p>
      {schedule.confirmed && <p>The existing confirmed appointment remains in place until a replacement is accepted.</p>}
      {actions.length === 0 && claim.status === 'ACCEPTED' && <p>Waiting for the other participant to respond.</p>}
    </div>}
    {(actions.includes('propose') || actions.includes('counter')) && <form className="space-y-2" onSubmit={e => { e.preventDefault(); void act(actions.includes('counter') ? 'counter' : 'propose'); }}>
      <label className="block">{actions.includes('counter') ? 'Alternative revisit time' : schedule?.confirmed ? 'Propose a replacement appointment' : 'Propose a revisit'} (Asia/Karachi)
        <input className="mt-1 block w-full min-w-0 rounded border border-line bg-white p-2" type="datetime-local" required step="60" disabled={busy || disabled} value={localTime} onChange={e => setLocalTime(e.target.value)} />
      </label>
      <button className={button} disabled={busy || disabled || !localTime}>{actions.includes('counter') ? 'Counter-propose' : 'Send proposal'}</button>
    </form>}
    <div className="flex flex-wrap gap-2">
      {actions.includes('accept') && <button className={button} disabled={busy || disabled} onClick={() => act('accept')}>Accept proposed time</button>}
      {actions.includes('reject') && <button className={button} disabled={busy || disabled} onClick={() => act('reject')}>Reject proposed time</button>}
    </div>
    {data && !schedule.eligible && <p>{claim.status === 'ESCALATED' ? 'Scheduling is paused while this claim is Under Dispute.' : 'Scheduling is available only for accepted claims.'}</p>}
    {data?.history.length > 0 && <details><summary className="cursor-pointer font-medium">Scheduling history</summary>
      <ol className="mt-2 space-y-3">{data.history.map(p => <li key={p.id} className="border-t border-line pt-2">
        <p>{states[p.status] ?? p.status}: {claimDate(p.appointmentAt)}</p>
        <p>Proposed by {p.proposerRole.toLowerCase()} on {claimDate(p.createdAt)}</p>
        {p.respondedAt && <p>Response: {claimDate(p.respondedAt)}</p>}{p.finishedAt && <p>Ended: {claimDate(p.finishedAt)}</p>}
      </li>)}</ol>
      {data.pagination.totalPages > 1 && <nav className="mt-3 flex flex-wrap items-center gap-3" aria-label="Scheduling history pages">
        <button className={button} disabled={page <= 1 || busy} onClick={() => setPage(p => p - 1)}>Previous</button>
        <span>Page {page} of {data.pagination.totalPages}</span>
        <button className={button} disabled={page >= data.pagination.totalPages || busy} onClick={() => setPage(p => p + 1)}>Next</button>
      </nav>}
    </details>}
  </section>;
}
