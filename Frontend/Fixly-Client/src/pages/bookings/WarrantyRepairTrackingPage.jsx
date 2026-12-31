import CustomerBack from '../../components/common/CustomerBack.jsx';
import WarrantyDisputes from '../../components/warranties/WarrantyDisputes.jsx';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { useBookingJourneyUpdates } from '../../hooks/useBookingJourneyUpdates.js';
import { readWarrantyRepair, uploadWarrantyEvidence, warrantyLocationTransport, writeWarrantyRepair } from '../../api/warrantyRepairApi.js';
import api from '../../api/axiosInstance.js';
import { claimDate } from '../../utils/warrantyClaims.js';
import { warrantyTrackingActions } from '../../utils/warrantyRepair.js';
import LiveServiceTracking from './LiveServiceTracking.jsx';
import { RepairEvidenceForm } from './BeforeRepairEvidence.jsx';
const button = 'rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50';
export default function WarrantyRepairTrackingPage({ role = 'customer' }) {
  const { state } = useLocation();
  const { bookingId, claimId } = useParams();
  const user = useSelector(selectCurrentUser);
  const [data, setData] = useState(null), [refresh, setRefresh] = useState(0), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [reason, setReason] = useState(''), [description, setDescription] = useState(''), [parts, setParts] = useState(''), [amount, setAmount] = useState('');
  const attempt = useRef(null);
  useBookingJourneyUpdates(bookingId, setRefresh);
  useBookingJourneyUpdates(data?.journey?.id, setRefresh, 'warranty-journey');
  useEffect(() => {
    const controller = new AbortController();
    readWarrantyRepair(role, bookingId, claimId, controller.signal).then(setData).catch(e => {
      if (!controller.signal.aborted) { setError(e.response?.data?.message || 'Unable to load warranty tracking.'); if ([401, 403, 404].includes(e.response?.status)) setData(null); }
    });
    return () => controller.abort();
  }, [role, bookingId, claimId, refresh]);
  async function act(input) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const signature = JSON.stringify(input);
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      const next = await writeWarrantyRepair(role, bookingId, claimId, input, attempt.current.key);
      setData(current => ({ ...current, ...next })); attempt.current = null; setReason(''); setDescription(''); setParts(''); setAmount(''); setRefresh(v => v + 1);
    } catch (e) { setError(e.response?.data?.message || 'Unable to verify this action. Refresh before retrying.'); setRefresh(v => v + 1); }
    finally { setBusy(false); }
  }
  async function withdraw() {
    setBusy(true); setError('');
    try { await api.post(`/customer/warranties/${bookingId}/claims/${claimId}`, { action: 'withdraw' }); setRefresh(v => v + 1); }
    catch (e) { setError(e.response?.data?.message || 'Unable to withdraw this claim.'); }
    finally { setBusy(false); }
  }
  const statusText = value => role === 'provider' ? value : value?.replaceAll('_', ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());
  const j = data?.journey, actions = warrantyTrackingActions(role, data);
  return <section className="mx-auto max-w-4xl space-y-5">
    {role === 'customer' ? <CustomerBack to="/warranties" state={state}>Back to warranties</CustomerBack>
      : <Link className="text-blue-700 underline" to="/provider/warranty-claims">Back to warranties</Link>}
    <h1 className="text-2xl font-bold">Warranty repair tracking</h1>
    {error && <p role="alert" className="text-red-700">{error}</p>}{!data && !error && <p>Loading…</p>}
    {data && <>
      <div className="space-y-2 rounded-xl border border-line bg-white p-4"><p>{data.coverage}</p><p>Claim: {data.claimStatus === 'ESCALATED' ? 'Under Dispute' : statusText(data.claimStatus?.replaceAll('_', ' '))}</p>
        <p className="whitespace-pre-wrap break-words">{data.claim.description}</p>
        {data.appointment && <p>Appointment: {claimDate(data.appointment.appointmentAt)}</p>}
        <p>Provider: <strong>{data.provider.fullName}</strong> {data.provider.administrativelyVerified && '· Administratively verified'}</p>
        {data.provider.profilePhotoUrl && <img className="h-24 w-24 rounded-full object-cover" src={data.provider.profilePhotoUrl} alt="Assigned provider"
          key={data.provider.profilePhotoUrl} onError={role === 'customer' ? event => { event.currentTarget.style.display = 'none'; } : undefined} />}
        {j ? <p className="font-bold">Journey: {statusText(j.stage.replaceAll('_', ' '))}</p> : <p>The provider can begin travel after a confirmed appointment and all pending rescheduling is settled.</p>}
      </div>
      {!data.claim.historical && <WarrantyDisputes endpoint={role === 'customer' ? '/customer/warranties' : '/provider/warranty-claims'} bookingId={bookingId} claimId={claimId} role={role} refresh={refresh} onChange={() => setRefresh(v => v + 1)} disabled={busy} />}
      {actions.includes('start-journey') && <button className={button} disabled={busy} onClick={() => act({ action: 'start-journey', appointmentId: data.appointment.id })}>On the Way</button>}
      {!j && actions.includes('withdraw') && <button className={button} disabled={busy} onClick={withdraw}>Withdraw claim and cancel revisit</button>}
      {j && <>
        {j.stage === 'ON_THE_WAY' && data.claimStatus !== 'ESCALATED' && <LiveServiceTracking key={j.id} booking={{ id: j.id, request: data.request }} role={role} refreshing={refresh} userId={user?.id} transport={warrantyLocationTransport} />}
        {actions.includes('arrival') && <button className={button} disabled={busy} onClick={() => act({ action: 'arrival' })}>Mark arrival</button>}
        {actions.includes('identity') && <div className="space-y-3 rounded-xl border border-line bg-white p-4"><h2 className="font-bold">Confirm provider identity</h2><p>Check that the person present matches the assigned provider before repair starts.</p>
          <button className={button} disabled={busy} onClick={() => act({ action: 'identity', decision: 'CONFIRMED' })}>Confirm provider identity</button>
          <ReportFields reason={reason} setReason={setReason} description={description} setDescription={setDescription} />
          <button className={button} disabled={busy || !reason.trim()} onClick={() => act({ action: 'identity', decision: 'MISMATCH', reason, description })}>Report identity mismatch</button>
        </div>}
        {j.identityMismatchReason && <p role="status" className="rounded border border-red-200 p-4">Identity mismatch: {statusText(j.identityMismatchReason)}. {j.identityMismatchDescription} Repair cannot start. The report is preserved for escalation.</p>}
        {actions.includes('before') && <RepairEvidenceForm booking={{ id: j.id }} button={button} startLabel="Start warranty repair" onSubmitEvidence={(signal, evidence) => uploadWarrantyEvidence(bookingId, claimId, false, signal, evidence)} onSaved={() => setRefresh(v => v + 1)} onRefresh={() => setRefresh(v => v + 1)} onAccessFailure={() => { setData(null); setError('Warranty tracking access is unavailable.'); }} />}
        {actions.includes('after') && <RepairEvidenceForm booking={{ id: j.id }} button={button} after onSubmitEvidence={(signal, evidence) => uploadWarrantyEvidence(bookingId, claimId, true, signal, evidence)} onSaved={() => setRefresh(v => v + 1)} onRefresh={() => setRefresh(v => v + 1)} onAccessFailure={() => { setData(null); setError('Warranty tracking access is unavailable.'); }} />}
        <section className="space-y-3 rounded-xl border border-line bg-white p-4" aria-label="Separate parts agreements"><h2 className="font-bold">Additional parts only</h2><p>Workmanship, travel, inspection and labour are free. Do not supply chargeable parts before the customer accepts a separate quote. This agreement does not record a payment.</p>
          {j.parts.map(p => <div key={p.id} className="space-y-2 border-t border-line pt-2"><p className="break-words">{p.description} · PKR {p.amount} · {statusText(p.status)}</p>
            {actions.includes('respond-parts') && p.status === 'PENDING' && <div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => act({ action: 'accept-parts', agreementId: p.id })}>Agree to parts cost</button><button className={button} disabled={busy} onClick={() => act({ action: 'reject-parts', agreementId: p.id })}>Reject parts quote</button></div>}
          </div>)}
          {actions.includes('propose-parts') && <form className="space-y-2" onSubmit={e => { e.preventDefault(); void act({ action: 'propose-parts', description: parts, amount }); }}><label className="block">Parts description<textarea className="block w-full rounded border p-2" required maxLength={1000} value={parts} onChange={e => setParts(e.target.value)} /></label><label className="block">Parts cost (PKR)<input className="block w-full rounded border p-2" type="number" required min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} /></label><button className={button} disabled={busy}>Propose separate parts cost</button></form>}
        </section>
        {j.serviceOutcome && <div className="space-y-3 rounded-xl border border-line bg-white p-4"><h2 className="font-bold">Service outcome: {statusText(j.serviceOutcome.replaceAll('_', ' '))}</h2>
          {data.claimStatus === 'ESCALATED' ? <p>Under Dispute. The recorded outcome is preserved pending review.</p> : j.successfullyResolved ? <p>Successfully resolved and confirmed by the customer. Claim closed.</p> : j.serviceOutcome === 'RESOLVED' && !j.concernAt ? <p>Waiting for customer completion confirmation. The claim remains open.</p> : <p>The claim remains open for Increment 5 escalation.</p>}
          {actions.includes('confirm-completion') && <button className={button} disabled={busy} onClick={() => act({ action: 'confirm-completion' })}>Confirm successful repair and close claim</button>}
          {actions.includes('concern') && <><ReportFields reason={reason} setReason={setReason} description={description} setDescription={setDescription} /><button className={button} disabled={busy || !reason.trim()} onClick={() => act({ action: 'concern', reason, description })}>Report completion concern</button></>}
          {j.concernAt && <p className="break-words">Customer concern: {j.concernReason}. {j.concernDescription}</p>}
        </div>}
        {j.evidence.map(e => <section key={e.stage} className="space-y-2 rounded-xl border border-line bg-white p-4"><h2 className="font-bold">{e.stage === 'BEFORE' ? 'Before' : 'After'} repair evidence</h2><p className="whitespace-pre-wrap break-words">{e.description}</p><p>Saved: {claimDate(e.savedAt)}</p><div className="flex flex-wrap gap-3">{e.photos.map(p => <a key={p.position} href={p.url} target="_blank" rel="noreferrer"><img loading={role === 'customer' ? 'lazy' : undefined} className="h-28 w-28 rounded object-cover" src={p.url} alt={`${e.stage} repair photo ${p.position}`} /></a>)}</div></section>)}
        <dl className="grid gap-2 text-sm sm:grid-cols-2">{[['Travel started', j.journeyStartedAt], ['Arrived', j.arrivedAt], ['Identity decided', j.identityDecidedAt], ['Repair started', j.startedAt], ['Outcome reported', j.outcomeReportedAt], ['Customer confirmed', j.completedAt], ['Withdrawn', j.withdrawnAt]].filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{claimDate(value)}</dd></div>)}</dl>
        {actions.includes('withdraw') && <button className={button} disabled={busy} onClick={withdraw}>Withdraw claim and cancel revisit</button>}
      </>}
    </>}
  </section>;
}
function ReportFields({ reason, setReason, description, setDescription }) {
  return <div className="space-y-2"><label className="block">Reason<input className="block w-full rounded border p-2" maxLength={120} value={reason} onChange={e => setReason(e.target.value)} /></label><label className="block">Additional details (optional)<textarea className="block w-full rounded border p-2" maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} /></label></div>;
}
