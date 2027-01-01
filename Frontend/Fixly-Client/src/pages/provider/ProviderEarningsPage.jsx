import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { generatePath, Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { ProviderTabs } from '../../components/common/ProviderListControls.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { selectCurrentUser } from '../../store/authSlice.js';
import { formatPaymentDate } from '../../utils/paymentMoney.js';
import { ROUTES } from '../../utils/routes.js';
import { money, paymentPresentation, paymentTabs, settlementMonth, validateEarnings } from './earningsPresentation.js';

const defaults = { status: 'all', from: '', to: '', page: 1 };
const panel = 'min-w-0 rounded-xl border border-line bg-white';
const button = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-line bg-white px-4 text-sm font-semibold text-navy hover:bg-page disabled:opacity-50';
const tones = {
  green: 'bg-emerald-50 text-emerald-800', blue: 'bg-blue-50 text-blue-800',
  amber: 'bg-amber-50 text-amber-900', red: 'bg-red-50 text-red-800', neutral: 'bg-page text-muted',
};
const icons = {
  green: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6',
  blue: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M7 3v4m10-4v4M3 10h18M8 15h3',
  amber: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  receipt: 'M5 3l2 1.5L9.5 3l2.5 1.5L14.5 3 17 4.5 19 3v18l-2-1.5-2.5 1.5-2.5-1.5L9.5 21 7 19.5 5 21Z M9 9h6m-6 5h4',
};

function Icon({ name }) {
  return <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} />
  </svg>;
}

function EarningsOverview({ summary }) {
  return <div className="space-y-3">
    <dl className="grid gap-3 md:grid-cols-3 lg:gap-4">
      {[
        ['green', 'Total confirmed earnings', summary.total],
        ['blue', 'Earnings · ' + settlementMonth(summary.month), summary.monthly],
        ['amber', 'Pending cash payments', summary.pending],
      ].map(([tone, label, amount]) => <div key={tone} className={panel + ' flex flex-col justify-between gap-2 p-4 lg:p-5'}>
        <dt className="flex items-center gap-3 text-sm font-medium text-muted">
          <span className={'grid size-10 shrink-0 place-items-center rounded-xl ' + tones[tone]}><Icon name={tone} /></span>
          {label}
        </dt>
        <dd className="text-2xl font-bold tracking-tight tabular-nums [overflow-wrap:anywhere] lg:text-3xl">{money(amount)}</dd>
      </div>)}
    </dl>
    <p className="text-sm text-muted">Earnings are counted once both parties confirm payment and no payment disagreement remains.</p>
  </div>;
}

function PaymentRow({ row, detail }) {
  const confirmed = row.status === 'confirmed';
  const at = confirmed ? row.paidAt : row.outcomeAt;
  const { label, tone, action } = paymentPresentation(row, detail);
  const path = generatePath(ROUTES.providerBookingDetail, { bookingId: row.bookingId });
  return <li className="grid min-w-0 items-center gap-3 py-4 text-sm [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.85fr)_minmax(0,1.15fr)_11rem] lg:gap-5">
    <div className="flex min-w-0 items-center gap-3 sm:gap-4">
      <ServicePhoto name={row.service} />
      <div className="min-w-0 space-y-1">
        <h3 className="text-base font-bold leading-tight">{row.service}</h3>
        <p className="text-muted">{confirmed ? 'Settled' : 'Service outcome'} <time dateTime={at}>{formatPaymentDate(at)}</time></p>
      </div>
    </div>
    <div className="flex flex-wrap items-baseline justify-between gap-2 lg:justify-end lg:text-right">
      <span className="font-semibold lg:sr-only">Final amount</span>
      <strong className="text-lg font-bold tabular-nums">{money(row.amount)}</strong>
      {row.originalAmount !== row.amount && <span className="w-full text-xs text-muted max-lg:text-right">Originally {money(row.originalAmount)}</span>}
    </div>
    <span className={'w-fit rounded-md px-2 py-1 text-xs font-semibold leading-5 ' + tones[tone]}>{label}</span>
    <Link className={action === 'Review payment'
      ? 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-3 font-semibold text-white hover:bg-navy'
      : button + ' text-center lg:px-2'} to={path + (row.status === 'historical' ? '' : '#cash-payment')}>{action}</Link>
  </li>;
}

function PaymentHistory({ data, filters, setFilters, loading, invalid }) {
  const title = useRef(null);
  const filtered = filters.status !== 'all' || filters.from || filters.to;
  const pages = data && Math.ceil(data.total / data.pageSize);
  function update(values) {
    setFilters(old => ({ ...old, ...values, page: 1 }));
  }
  function move(page) {
    setFilters(old => ({ ...old, page }));
    title.current?.focus();
  }
  const clear = <button type="button" className="min-h-11 px-2 text-sm font-semibold text-brand hover:underline" onClick={() => setFilters(defaults)}>Clear filters</button>;
  return <section aria-labelledby="payments-title" className={panel + ' px-3 py-4 sm:p-5'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 ref={title} tabIndex={-1} id="payments-title" className="scroll-mt-24 text-xl font-bold">Payment history</h2>
      {filtered && clear}
    </div>
    {(filtered || data?.total > 0) && <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
      <div className="max-sm:w-full sm:[&_button]:px-4">
        <ProviderTabs label="Payment status" tabs={paymentTabs} tab={filters.status} setTab={status => update({ status })} />
      </div>
      <fieldset className="min-w-0 max-sm:w-full">
        <legend className="mb-1.5 text-sm font-semibold">Service outcome date <span className="font-normal text-muted">(PKT)</span></legend>
        <div className="flex flex-wrap gap-2">
          {['from', 'to'].map(name => <label key={name} className="flex min-h-11 min-w-0 grow items-center gap-2 rounded-lg border border-line px-3 text-sm text-muted focus-within:border-brand">
            {name === 'from' ? 'From' : 'To'}
            <input type="date" name={name} value={filters[name]} aria-invalid={invalid || undefined}
              className="min-w-0 grow bg-white text-navy" onChange={e => update({ [name]: e.target.value })} />
          </label>)}
        </div>
      </fieldset>
    </div>}
    {invalid ? <p role="alert" className="pt-4 text-sm text-danger">Choose an end date on or after the start date.</p>
      : loading ? <p role="status" className="py-6 text-sm text-muted">Loading payments…</p>
        : !data.payments.length ? <div role="status" className="space-y-2 py-8 text-center text-sm text-muted">
          <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-navy-light text-navy"><Icon name="receipt" /></span>
          {filters.page > 1 ? <button className={button} onClick={() => move(1)}>Return to first page</button>
            : filtered ? <p>No payments match these filters.</p> : <>
              <h3 className="text-lg font-bold text-navy">No payment records yet</h3>
              <p>Payments from your bookings will appear here.</p>
            </>}
        </div> : <>
          <ul className="divide-y divide-line [&>li:last-child]:pb-0">
            {data.payments.map(row => <PaymentRow key={row.bookingId} row={row} detail={data.details.get(row.bookingId)} />)}
          </ul>
          {pages > 1 && <nav aria-label="Payment history pages" className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-sm">
            <button className={button} disabled={filters.page === 1} onClick={() => move(filters.page - 1)}>Previous</button>
            <span className="text-muted">Page {filters.page} of {pages}</span>
            <button className={button} disabled={filters.page === pages} onClick={() => move(filters.page + 1)}>Next</button>
          </nav>}
        </>}
  </section>;
}

async function readEarnings(filters, signal, showHistory) {
  const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ''));
  const { data } = await api.get('/provider/bookings/earnings', { params, signal });
  validateEarnings(data, filters);
  const pending = data.payments.filter(row => row.status === 'pending');
  const details = new Map();
  if (pending.length && !signal.aborted) showHistory({ ...data, details: new Map() });
  // Keep confirmation reads bounded and retain the server's pending state if a read fails.
  async function readPending() {
    while (pending.length && !signal.aborted) {
      const row = pending.shift();
      try {
        const response = await api.get('/provider/bookings/' + encodeURIComponent(row.bookingId) + '/payment', { signal });
        const { payment, paymentConcernOpen } = response.data;
        const { managed, status, amount, confirmations, proposal } = payment;
        details.set(row.bookingId, { payment: { managed, status, amount, confirmations, proposal }, paymentConcernOpen });
      } catch (error) {
        if ([401, 403].includes(error.response?.status)) throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, readPending));
  return { ...data, details };
}

function Earnings() {
  const [filters, setFilters] = useState(defaults);
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const invalid = Boolean(filters.from && filters.to && filters.from > filters.to);
  const refresh = () => setAttempt(old => old + 1);
  useEffect(() => {
    if (invalid) return;
    let controller;
    async function load(background = false) {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const data = await readEarnings(filters, signal, history => {
          if (!background) setResult({ filters, attempt, data: history });
        });
        if (!signal.aborted) setResult({ filters, attempt, data });
      } catch {
        if (!signal.aborted) setResult({ filters, attempt, error: true });
      }
    }
    void load();
    const foreground = () => { if (document.visibilityState === 'visible') void load(true); };
    const timer = setInterval(foreground, 30000);
    window.addEventListener('focus', foreground);
    document.addEventListener('visibilitychange', foreground);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', foreground);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [filters, attempt, invalid]);
  const loading = !invalid && (result?.filters !== filters || result?.attempt !== attempt);
  const error = !loading && !invalid && result?.error;
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <header className="flex items-center justify-between gap-2">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Earnings &amp; payments</h1>
      <button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-navy-light hover:text-navy disabled:opacity-50"
        title="Refresh earnings and payments" aria-label="Refresh earnings and payments" onClick={refresh} disabled={loading || invalid}>
        <Icon name="refresh" />
      </button>
    </header>
    {error ? <div role="alert" className={panel + ' space-y-3 p-5'}>
      <p>Unable to load earnings.</p>
      <button type="button" className={button} onClick={refresh}>Retry</button>
      {(filters.status !== 'all' || filters.from || filters.to) && <button type="button" className={button + ' ml-2'} onClick={() => setFilters(defaults)}>Clear filters</button>}
    </div> : <>
      {result?.data && <EarningsOverview summary={result.data.summary} />}
      <PaymentHistory data={result?.data} filters={filters} setFilters={setFilters} loading={loading} invalid={invalid} />
    </>}
  </div>;
}

export default function ProviderEarningsPage() {
  const user = useSelector(selectCurrentUser);
  return user && <Earnings key={user.id} />;
}
