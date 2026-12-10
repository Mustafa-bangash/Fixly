import WarrantyDetails from '../../components/WarrantyDetails.jsx';
import { useEffect, useState } from 'react';
import api from '../../api/axiosInstance.js';

const button = 'rounded-lg border border-line bg-white px-3 py-2 font-semibold text-navy disabled:opacity-50';
const field = 'block w-full rounded-lg border border-line bg-white px-3 py-2';
const name = role => role === 'CUSTOMER' ? 'Customer' : 'Provider';

export default function CashPayment({ bookingId, role, refresh }) {
  const endpoint = `/${role}/bookings/${bookingId}/payment`;
  const [warranty, setWarranty] = useState(null);
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [concern, setConcern] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api.get(endpoint, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setReadError('');
      setWarranty(data.warranty);
      setPayment(old => old && old.version > data.payment.version ? old : data.payment);
    }).catch(err => {
      if (!controller.signal.aborted) {
        setPayment(null);
        setReadError(err.response?.data?.message || 'Could not load payment details.');
      }
    });
    return () => controller.abort();
  }, [endpoint, refresh, attempt]);

  async function submit(action, fields = {}) {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post(endpoint, { action, version: payment.version, ...fields });
      setWarranty(data.warranty);
      setPayment(old => old && old.version > data.payment.version ? old : data.payment);
      if (action === 'propose') { setAmount(''); setReason(''); }
      if (action === 'dispute') setConcern('');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not verify the payment update. Check the latest details.');
      setAttempt(value => value + 1);
    } finally {
      setBusy(false);
    }
  }
  const actor = role.toUpperCase();
  const editable = payment?.managed && payment.status === 'Not Paid';
  const proposal = payment?.proposal;
  const zero = payment?.amount === '0';
  return <section aria-label="Cash payment" className="min-w-0 space-y-3 rounded-xl border border-line bg-white p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold text-navy">Cash payment</h2>
      {payment && <strong role="status">{payment.status}</strong>}</div>
    {warranty && <WarrantyDetails warranty={warranty} />}
    {error && <p role="alert">{error}</p>}
    {readError && <p role="alert">{readError} <button className={button} onClick={() => setAttempt(v => v + 1)}>Retry</button></p>}
    {!payment && !readError && <p>Loading payment…</p>}
    {payment && <>
      <dl className="grid gap-2 sm:grid-cols-2"><div><dt>Original accepted bid</dt><dd>PKR {payment.originalAmount}</dd></div>
        <div><dt>Final payable amount</dt><dd className="font-bold">PKR {payment.amount}</dd></div></dl>
      {zero && <p>Zero settlement. No cash transfer is due.</p>}
      {!payment.managed ? <p>Historical payment record</p> : <ul>{['CUSTOMER', 'PROVIDER'].map(r =>
        <li key={r}>{name(r)} · {payment.confirmations.includes(r) ? 'Confirmed' : 'Awaiting confirmation'}</li>)}</ul>}
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {proposal && <div className="space-y-2"><p className="wrap-break-word">{name(proposal.role)} proposed PKR {proposal.amount} · {proposal.reason}</p>
          {proposal.role !== actor && <div className="flex gap-2"><button className={button} onClick={() => submit('accept')}>Accept amount</button>
            <button className={button} onClick={() => submit('reject')}>Reject amount</button></div>}</div>}
        {editable && !proposal && !payment.confirmations.includes(actor) && <button className={button}
          onClick={() => submit('confirm', { amount: payment.amount })}>{zero ? 'Confirm zero settlement' :
            `Confirm I ${role === 'customer' ? 'paid' : 'received'} PKR ${payment.amount} in full`}</button>}
        {editable && !proposal && !payment.confirmations.length && <details><summary>Propose a revised amount</summary>
          <form className="mt-2 space-y-2" onSubmit={e => { e.preventDefault(); submit('propose', { amount, reason }); }}>
            <label>Revised amount (PKR)<input className={field} inputMode="decimal" required pattern="(0|[1-9][0-9]{0,34})(\.[0-9]{1,2})?" value={amount} onChange={e => setAmount(e.target.value)} /></label>
            <label>Reason<input className={field} required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button className={button}>Send proposal</button></form></details>}
        {!payment.history.some(e => e.action === 'dispute' && e.role === actor) && <details><summary>Report a payment disagreement</summary>
          <form className="mt-2 space-y-2" onSubmit={e => { e.preventDefault(); submit('dispute', { reason: concern }); }}>
            <label>Describe the disagreement<textarea className={field} required maxLength={500} value={concern} onChange={e => setConcern(e.target.value)} /></label>
            <button className={button}>Record disagreement</button></form></details>}
      </fieldset>
      {!!payment.history.length && <details><summary>Payment history</summary><ol className="mt-2 space-y-1">{payment.history.map(e =>
        <li key={e.version} className="wrap-break-word">{name(e.role)} · {({ propose: 'Proposed', accept: 'Accepted proposal', reject: 'Rejected proposal', confirm: 'Confirmed settlement', dispute: 'Reported disagreement' })[e.action]}
          {e.amount != null && ` · PKR ${e.amount}`}{e.reason && ` · ${e.reason}`}</li>)}</ol></details>}
    </>}
  </section>;
}
