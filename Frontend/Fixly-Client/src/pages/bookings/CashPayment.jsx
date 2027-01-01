import { providerPaymentStatus } from './providerPaymentStatus.js';
import WarrantyDetails from '../../components/WarrantyDetails.jsx';
import { generatePath, Link } from 'react-router-dom';
import { formatDecimalPrice } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { useEffect, useRef, useState } from 'react';
import api from '../../api/axiosInstance.js';

const button = 'rounded-lg border border-line bg-white px-3 py-2 font-semibold text-navy disabled:opacity-50';
const disclosure = 'flex list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden after:mr-1 after:size-2 after:shrink-0 after:rotate-45 after:border-r-2 after:border-b-2 group-open:after:rotate-225';
const field = 'block w-full rounded-lg border border-line bg-white px-3 py-2';
const name = role => role === 'CUSTOMER' ? 'Customer' : 'Provider';

function customerPaymentStatus(payment) {
  if (payment.status === 'Not Paid' && payment.confirmations.includes('CUSTOMER') && !payment.confirmations.includes('PROVIDER')) {
    return 'Awaiting provider confirmation';
  }
  return payment.status;
}

const money = value => 'PKR ' + value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace(/^(\d+)/, digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ','));

function ConfirmReceipt({ payment, submit }) {
  const [confirming, setConfirming] = useState(false);
  const action = 'min-h-11 w-full rounded-lg bg-brand px-4 py-2 font-semibold text-white hover:bg-navy disabled:opacity-50';
  if (payment.amount === '0') return <button className={action} onClick={() => submit('confirm', { amount: payment.amount })}>Confirm zero settlement</button>;
  if (!confirming) return <button className={action} onClick={() => setConfirming(true)}>Confirm cash received</button>;
  return <div className="space-y-3 rounded-xl bg-page p-4">
    <p>Have you received <strong>{money(payment.amount)}</strong> in full from the customer?</p>
    <div className="flex flex-wrap gap-2">
      <button className={action} onClick={() => submit('confirm', { amount: payment.amount })}>Yes, I received the cash</button>
      <button className={button} onClick={() => setConfirming(false)}>Cancel</button>
    </div>
  </div>;
}

function Confirmation({ role, confirmed }) {
  return <p className="flex items-center gap-1.5">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className={confirmed ? 'size-4 shrink-0 text-emerald-700' : 'size-4 shrink-0 text-amber-700'}>
      <circle cx="12" cy="12" r="9" />
      <path d={confirmed ? 'm8 12 3 3 5-6' : 'M12 7v5l3 2'} />
    </svg>
    {name(role)} · {confirmed ? 'Confirmed' : 'Pending'}
  </p>;
}

function ProviderPaymentHeader({ payment }) {
  const { status, settled } = providerPaymentStatus(payment);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">Cash payment</h2>
      {status && <strong role="status" className={payment.concernOpen ? 'text-danger' : settled ? 'text-emerald-800' : 'text-amber-800'}>{status}</strong>}
    </div>
    {payment && <div className="rounded-xl bg-page p-4">
      <p className="font-semibold">Final payable amount</p>
      <p id="payable-amount" className="mt-1 text-2xl font-bold tabular-nums">{money(payment.amount)}</p>
      {payment.originalAmount && money(payment.originalAmount) !== money(payment.amount) &&
        <p className="mt-1 text-muted"><span className="font-semibold text-navy">Agreed price</span> {money(payment.originalAmount)}</p>}
      {payment.managed && <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-muted">
        {['CUSTOMER', 'PROVIDER'].map(role => <Confirmation key={role} role={role} confirmed={payment.confirmations.includes(role)} />)}
      </div>}
    </div>}
  </>;
}

function paymentSnapshot(data, providerDetails) {
  if (!providerDetails) return data.payment;
  if (!data.payment) throw new Error('Missing payment');
  return { ...data.payment, concernOpen: data.paymentConcernOpen, settled: data.paymentSettled };
}

export default function CashPayment({ bookingId, role, refresh, renderSummary, checkout = false, providerView, journeySummary = false }) {
  const endpoint = `/${role}/bookings/${bookingId}/payment`;
  const [warranty, setWarranty] = useState(null);
  const providerDetails = Boolean(providerView || journeySummary);
  const paymentSection = useRef(null);
  const focusedPayment = useRef(false);
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [concern, setConcern] = useState('');
  const [concernTouched, setConcernTouched] = useState(false);
  const concernError = !concern.trim() ? 'Describe the payment disagreement.'
    : concern.trim().length > 500 ? 'Use up to 500 characters.'
      : concern.includes('\0') ? 'Remove invalid characters.' : '';
  const showConcernError = checkout && concernTouched && Boolean(concernError);
  useEffect(() => {
    const controller = new AbortController();
    api.get(endpoint, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setReadError('');
      const next = paymentSnapshot(data, providerDetails);
      setWarranty(data.warranty);
      setPayment(old => old && old.version > next?.version ? old : next);
    }).catch(err => {
      if (!controller.signal.aborted) {
        setPayment(null);
        setReadError(err.response?.data?.message || 'Could not load payment details.');
      }
    });
    return () => controller.abort();
  }, [endpoint, refresh, attempt, providerDetails]);

  useEffect(() => {
    if (!providerView || focusedPayment.current || window.location.hash !== '#cash-payment' || (!payment && !readError)) return;
    const section = paymentSection.current;
    if (section && !section.matches(':focus-within')) {
      focusedPayment.current = true;
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'center' });
    }
  }, [providerView, payment, readError]);

  async function submit(action, fields = {}) {
    if (checkout && action === 'dispute' && concernError) {
      setConcernTouched(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post(endpoint, { action, version: payment.version, ...fields });
      const next = paymentSnapshot(data, providerDetails);
      setWarranty(data.warranty);
      setPayment(old => old && old.version > next?.version ? old : next);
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
  const primary = checkout
    ? 'min-h-12 w-full rounded-lg bg-brand px-4 py-2 font-semibold text-white hover:bg-navy disabled:opacity-50'
    : button;
  if (journeySummary) {
    const { status, settled } = providerPaymentStatus(payment);
    const review = payment?.concernOpen || (editable && (proposal
      ? proposal.role === 'CUSTOMER' : !payment.confirmations.includes('PROVIDER')));
    const color = payment?.concernOpen ? 'text-danger' : settled ? 'text-emerald-800' : review ? 'text-amber-800' : 'text-muted';
    return <section className="space-y-3 rounded-xl border border-line bg-white p-4 text-navy sm:p-5">
      <h2 className="text-lg font-bold">Cash payment</h2>
      {readError ? <div role="alert" className="space-y-2">
        <p className="text-danger">Could not load payment details.</p>
        <button type="button" className={button} onClick={() => setAttempt(v => v + 1)}>Retry</button>
      </div> : !payment ? <p role="status" className="text-muted">Loading payment…</p> : <>
        <div>
          <p className="font-semibold">Final payable amount</p>
          <p className="text-2xl font-bold tabular-nums">PKR {formatDecimalPrice(payment.amount.replace(/\.0+$/, ''))}</p>
        </div>
        <p role="status" className={'font-semibold ' + color}>
          {review && !proposal && !payment.concernOpen
            ? zero ? 'Confirm zero settlement' : 'Cash confirmation required' : status}
        </p>
        {review && <Link className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-brand px-4 font-semibold text-white hover:bg-navy"
          to={generatePath(ROUTES.providerBookingDetail, { bookingId }) + '#cash-payment'}>Review payment</Link>}
      </>}
    </section>;
  }
  const card = <section aria-label="Cash payment" ref={paymentSection}
    id={providerView ? 'cash-payment' : undefined} tabIndex={providerView ? -1 : undefined} className={providerView
    ? 'min-w-0 rounded-xl border border-line bg-white p-4 text-sm text-navy sm:p-5 [&>div+div]:mt-3 [&>p]:mt-2 [&>fieldset]:mt-2 [&_summary]:min-h-11 [&_summary]:cursor-pointer [&_summary]:py-3 [&_summary]:font-semibold [&_button]:min-h-11 [&_input]:min-h-11'
    : checkout
    ? 'min-w-0 space-y-3 [&_summary]:min-h-11 [&_summary]:cursor-pointer [&_summary]:py-3 [&_summary]:font-semibold [&_button]:min-h-11'
    : 'min-w-0 space-y-3 rounded-xl border border-line bg-white p-4 text-sm'}>
    {providerView ? <ProviderPaymentHeader payment={payment} /> : renderSummary ? renderSummary(payment, warranty, payment && customerPaymentStatus(payment)) : <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-navy">Cash payment</h2>
        {payment && <strong role="status">{payment.status}</strong>}
      </div>
      {warranty && <WarrantyDetails warranty={warranty} />}
    </>}
    {error && <p role="alert" className={checkout ? 'text-danger' : undefined}>{error}</p>}
    {readError && <p role="alert">{readError} <button className={button} onClick={() => setAttempt(v => v + 1)}>Retry</button></p>}
    {!payment && !readError && <p>Loading payment…</p>}
    {payment && <>
      {!providerView && !renderSummary && <dl className="grid gap-2 sm:grid-cols-2"><div><dt>Original accepted bid</dt><dd>PKR {payment.originalAmount}</dd></div>
        <div><dt>Final payable amount</dt><dd className="font-bold">PKR {payment.amount}</dd></div></dl>}
      {zero && <p>Zero settlement. No cash transfer is due.</p>}
      {!providerView && (!payment.managed ? <p>Historical payment record</p> : <ul className={checkout ? 'grid gap-1 sm:grid-cols-2' : undefined}>{['CUSTOMER', 'PROVIDER'].map(r =>
        <li key={r}>{name(r)} · <span className={checkout
          ? payment.confirmations.includes(r) ? 'font-medium text-emerald-800' : 'font-medium text-amber-800'
          : undefined}>{payment.confirmations.includes(r) ? 'Confirmed' : 'Awaiting confirmation'}</span></li>)}</ul>)}
      <fieldset disabled={busy} className={providerView ? 'min-w-0 empty:hidden [&>div]:mb-1 [&>button]:mb-1' : checkout ? 'min-w-0 empty:hidden [&>div]:mb-3' : 'min-w-0 space-y-3'}>
        {proposal && <div className="space-y-2"><p className="wrap-break-word">{name(proposal.role)} proposed {providerView ? money(proposal.amount) : 'PKR ' + proposal.amount} · {proposal.reason}</p>
          {proposal.role !== actor && (!providerView || editable) && <div className={renderSummary ? 'flex flex-wrap gap-2' : 'flex gap-2'}><button className={button} onClick={() => submit('accept')}>Accept amount</button>
            <button className={button} onClick={() => submit('reject')}>Reject amount</button></div>}</div>}
        {editable && !proposal && !payment.confirmations.includes(actor) && (providerView
          ? <ConfirmReceipt key={payment.version + ':' + payment.amount} payment={payment} submit={submit} />
          : <button className={primary}
          onClick={() => submit('confirm', { amount: payment.amount })}>{zero ? 'Confirm zero settlement' : checkout ? 'Confirm I paid in full' :
            `Confirm I ${role === 'customer' ? 'paid' : 'received'} PKR ${payment.amount} in full`}</button>)}
        {editable && !proposal && !payment.confirmations.length && <details className={providerView ? 'group' : undefined}><summary className={providerView ? disclosure : undefined}>Propose a revised amount</summary>
          <form className="mt-2 space-y-2" onSubmit={e => { e.preventDefault(); submit('propose', { amount, reason }); }}>
            <label>Revised amount (PKR)<input className={field} inputMode="decimal" required pattern="(0|[1-9][0-9]{0,34})(\.[0-9]{1,2})?" value={amount} onChange={e => setAmount(e.target.value)} /></label>
            <label>Reason<input className={field} required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button className={button}>Send proposal</button></form></details>}
        {!payment.history.some(e => e.action === 'dispute' && e.role === actor) && <details className={checkout || providerView ? 'group' : undefined}>
          <summary className={checkout || providerView ? disclosure : undefined}>Report a payment disagreement</summary>
          <form className={checkout ? 'space-y-3 pb-3' : 'mt-2 space-y-2'} noValidate={checkout}
            onSubmit={e => { e.preventDefault(); submit('dispute', { reason: concern }); }}>
            <label className={checkout ? 'block font-medium' : undefined}>Describe the disagreement
              <textarea className={checkout ? `${field} mt-2 resize-y text-base font-normal focus:outline-2 focus:outline-brand aria-invalid:border-danger` : field}
                required rows={checkout ? 3 : undefined} maxLength={500} value={concern}
                aria-invalid={showConcernError || undefined} aria-describedby={showConcernError ? 'disagreement-error' : undefined}
                onBlur={() => { if (checkout) setConcernTouched(true); }} onChange={e => setConcern(e.target.value)} />
            </label>
            {showConcernError && <p role="alert" id="disagreement-error" className="text-danger">{concernError}</p>}
            <button type="submit" className={checkout
              ? 'min-h-11 rounded-lg border border-danger px-4 py-2 font-semibold text-danger hover:bg-page disabled:opacity-50'
              : button}>Record disagreement</button>
          </form>
        </details>}
      </fieldset>
      {!!payment.history.length && <details className={checkout || providerView ? 'group mt-0' : undefined}>
        <summary className={checkout || providerView ? disclosure : undefined}>Payment history</summary><ol className="mt-2 space-y-1">{payment.history.map(e =>
        <li key={e.version} className="wrap-break-word">{name(e.role)} · {({ propose: 'Proposed', accept: 'Accepted proposal', reject: 'Rejected proposal', confirm: providerView ? 'Confirmed amount' : 'Confirmed settlement', dispute: 'Reported disagreement' })[e.action]}
          {e.amount != null && (providerView ? ' · ' + money(e.amount) : ` · PKR ${e.amount}`)}{e.reason && ` · ${e.reason}`}</li>)}</ol></details>}
    </>}
  </section>;
  return providerView ? providerView(payment, warranty, card) : card;
}
