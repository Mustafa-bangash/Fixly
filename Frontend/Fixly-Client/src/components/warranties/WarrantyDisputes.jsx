import { useEffect, useRef, useState } from 'react';
import api from '../../api/axiosInstance.js';
import { claimDate } from '../../utils/warrantyClaims.js';
import { disputeReasonLabels, disputeStatusLabel } from '../../utils/warrantyDisputes.js';
const button = 'rounded-lg border border-line bg-white px-3 py-2 text-sm disabled:opacity-50';
export default function WarrantyDisputes({ endpoint, bookingId, claimId, role, refresh, onChange, disabled = false, compact = false }) {
  const [data, setData] = useState(null), [page, setPage] = useState(1), [reason, setReason] = useState(''), [description, setDescription] = useState(''), [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const key = useRef(null), photoInput = useRef(null);
  const path = `${endpoint}/${bookingId}/claims/${claimId}/disputes`;
  useEffect(() => {
    const controller = new AbortController();
    api.get(path, { params: { page }, signal: controller.signal }).then(r => setData(r.data)).catch(e => {
      if (!controller.signal.aborted) {
        if ([401, 403, 404].includes(e.response?.status)) setData(null);
        setError(e.response?.data?.message || 'Unable to load warranty disputes.');
      }
    });
    return () => controller.abort();
  }, [path, page, refresh]);
  function selectPhotos(event) {
    const selected = Array.from(event.target.files);
    key.current = null;
    if (selected.length > 5 || selected.some(file => !file.size || file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
      setFiles([]); event.target.value = ''; setError('Select up to five JPEG, PNG or WebP photos, each 5 MB or smaller.'); return;
    }
    setFiles(selected); setError('');
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || disabled || !data?.eligibleReasons.includes(reason) || !description.trim()) return;
    setBusy(true); setError(''); key.current ??= crypto.randomUUID();
    try {
      const body = new FormData(); body.append('reason', reason); body.append('description', description.trim()); files.forEach(file => body.append('photos', file));
      const { data: saved } = await api.post(path, body, { headers: { 'Idempotency-Key': key.current, 'Content-Type': undefined } });
      setData(current => ({ ...current, claimStatus: saved.claimStatus, activeDispute: saved.dispute, eligibleReasons: [],
        disputes: [saved.dispute, ...current.disputes.filter(d => d.id !== saved.dispute.id)] }));
      key.current = null; setDescription(''); setReason(''); setFiles([]); if (photoInput.current) photoInput.current.value = '';
      onChange();
    } catch (e) { setError(e.response?.data?.message || 'Unable to verify escalation. Refresh before retrying with the same details.'); }
    finally { setBusy(false); }
  }
  const active = data?.activeDispute;
  const history = data?.disputes.filter(d => d.id !== active?.id) ?? [];
  if (compact && data && !error && !active && !history.length && !data.eligibleReasons.length && data.pagination.totalPages <= 1) return null;
  return <section className="space-y-3 rounded-xl border border-line bg-page p-4" aria-label="Warranty dispute escalation">
    <h3 className="font-bold">Warranty dispute</h3>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!data && !error && <p>Loading dispute details…</p>}
    {active && <><p className="font-semibold">Under Dispute — scheduling, repair actions and location sharing are paused.</p><DisputeDetails dispute={active} /></>}
    {data && !active && role === 'provider' && <p>No active warranty dispute.</p>}
    {role === 'customer' && !active && data?.eligibleReasons.length > 0 && <form className="space-y-3" onSubmit={submit}>
      <p>Escalation preserves the claim and pauses its lifecycle for review. It does not decide fault, suspend the provider or issue a refund.</p>
      <label className="block">Escalation reason<select className="mt-1 block w-full rounded border border-line bg-white p-2" required value={reason} disabled={busy || disabled} onChange={e => { setReason(e.target.value); key.current = null; }}><option value="">Select a reason</option>{data.eligibleReasons.map(r => <option key={r} value={r}>{disputeReasonLabels[r] ?? r}</option>)}</select></label>
      <label className="block">Supporting description<textarea className="mt-1 block w-full rounded border border-line bg-white p-2" required maxLength={1000} rows={4} value={description} disabled={busy || disabled} onChange={e => { setDescription(e.target.value); key.current = null; }} /></label>
      <label className="block">Supporting photos (optional, up to 5, 5 MB each)<input ref={photoInput} className="mt-1 block max-w-full" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || disabled} onChange={selectPhotos} /></label>
      {files.length > 0 && <p>{files.length} supporting photo{files.length === 1 ? '' : 's'} selected.</p>}
      <button className={button} disabled={busy || disabled || !data.eligibleReasons.includes(reason) || !description.trim()}>{busy ? 'Submitting escalation…' : 'Escalate warranty claim'}</button>
    </form>}
    {!compact && data && !active && role === 'customer' && data.eligibleReasons.length === 0 && <p>No escalation reason is currently eligible. Eligibility follows the saved claim, appointment and repair state.</p>}
    {history.length > 0 && <details><summary className="cursor-pointer font-medium">Dispute history</summary><div className="mt-3 space-y-4">{history.map(d => <DisputeDetails key={d.id} dispute={d} />)}</div></details>}
    {data && data.pagination.totalPages > 1 && <nav className="flex flex-wrap items-center gap-3" aria-label="Dispute history pages"><button className={button} disabled={page <= 1 || busy} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page} of {data.pagination.totalPages}</span><button className={button} disabled={page >= data.pagination.totalPages || busy} onClick={() => setPage(p => p + 1)}>Next</button></nav>}
  </section>;
}
function DisputeDetails({ dispute }) {
  return <div className="space-y-2 border-t border-line pt-3">
    <p><strong>{disputeStatusLabel(dispute.status)}</strong> · {disputeReasonLabels[dispute.reason] ?? dispute.reason}</p>
    <p className="whitespace-pre-wrap break-words">{dispute.description}</p><p>Submitted: {claimDate(dispute.createdAt)}</p>
    {dispute.reviewStartedAt && <p>Review started: {claimDate(dispute.reviewStartedAt)}</p>}{dispute.resolvedAt && <p>Resolved: {claimDate(dispute.resolvedAt)}</p>}
    {dispute.snapshot?.confirmedAppointment && <p>Recorded appointment: {claimDate(dispute.snapshot.confirmedAppointment.appointmentAt)}</p>}
    {dispute.snapshot?.journey?.serviceOutcome && <p>Recorded repair outcome: {dispute.snapshot.journey.serviceOutcome.replaceAll('_', ' ')}</p>}
    {dispute.evidence && <div className="flex flex-wrap gap-3">{dispute.evidence.photos.map(p => <a key={p.position} href={p.url} target="_blank" rel="noreferrer"><img className="h-28 w-28 rounded object-cover" src={p.url} alt={`Private dispute evidence ${p.position}`} /></a>)}</div>}
  </div>;
}
