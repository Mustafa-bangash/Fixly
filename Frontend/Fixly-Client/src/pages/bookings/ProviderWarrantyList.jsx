import { useEffect, useRef, useState } from 'react';
import { generatePath, Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { ROUTES } from '../../utils/routes.js';
import { attention, claimLabel, orderWarranties, warrantyFilters, warrantyLabels, warrantyStatus } from '../../utils/providerWarranties.js';

const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi', hour12: false });
const surface = 'rounded-xl border border-line bg-white p-4 text-sm sm:p-5';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 font-semibold text-white hover:bg-navy';
const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-navy/40 bg-white px-4 font-semibold text-navy hover:bg-page disabled:opacity-50';
const pageSize = 20;

async function loadWarranties(endpoint, signal) {
  const items = new Map();
  const limit = 100;
  let total;
  for (let page = 1; ; page++) {
    const { data } = await api.get(endpoint, { params: { view: 'summary', page, limit }, signal });
    signal.throwIfAborted();
    const { warranties, pagination } = data;
    total ??= pagination.total;
    if (!Number.isSafeInteger(total) || total < 0 || pagination.total !== total || pagination.page !== page ||
        pagination.limit !== limit || !Array.isArray(warranties) || warranties.length !== Math.min(limit, total - items.size)) {
      throw new Error('Incomplete warranties');
    }
    for (const item of warranties) {
      if (!item.bookingId || items.has(item.bookingId) || !item.warranty || !Array.isArray(item.claims) ||
          !Object.hasOwn(warrantyLabels, warrantyStatus(item))) throw new Error('Invalid warranty');
      items.set(item.bookingId, item);
    }
    if (items.size === total) return orderWarranties([...items.values()]);
  }
}

function EmptyWarranties() {
  return <section role="status" className={surface + ' text-center'}>
    <div className="mx-auto max-w-md space-y-2 py-5">
      <svg className="mx-auto mb-4 size-14 rounded-full bg-navy-light p-3 text-navy" aria-hidden="true"
        viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5Z M8.5 11.5l2.5 2.5 4.5-5" />
      </svg>
      <h2 className="text-xl font-bold">No warranties yet</h2>
      <p className="leading-relaxed text-muted">Warranties you provide with your bookings and any related customer claims will appear here.</p>
    </div>
  </section>;
}

function WarrantyRow({ item, children }) {
  const [open, setOpen] = useState(false);
  const { warranty, legacy, legacyWarranty, bookingId, serviceName, customerName, claims: [claim] } = item;
  const status = warrantyStatus(item);
  const activated = legacy ? legacyWarranty.issuedAt : warranty.activatedAt;
  const remaining = !legacy && status === 'ACTIVE' && warranty.remainingMilliseconds > 0
    ? Math.floor(warranty.remainingMilliseconds / 86400000) : null;
  const expiry = legacy ? legacyWarranty.expiresAt : warranty.expiresAt;
  const days = warranty.durationDays;
  const action = attention(claim);
  const color = status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-800'
    : status.startsWith('AWAITING_') ? 'bg-blue-50 text-blue-800' : 'bg-page text-muted';
  return <article className={surface + ' grid items-center gap-x-4 gap-y-3 focus-within:border-brand/50 [overflow-wrap:anywhere] md:grid-cols-[minmax(0,1fr)_auto] [&>article]:col-span-full'}>
    <div className="col-start-1 flex flex-wrap items-center gap-3 sm:gap-4">
      <ServicePhoto name={serviceName} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-bold leading-tight sm:text-lg">{serviceName || 'Service warranty'}</h2>
          <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + color}>{warrantyLabels[status]}</span>
        </div>
        {customerName && <p className="text-muted"><span className="font-semibold text-navy">Customer</span> {customerName}</p>}
      </div>
    </div>
    <div className="col-start-1 flex flex-wrap gap-x-5 gap-y-1 text-muted max-[360px]:[&_time]:text-[13px] [&_strong]:font-semibold [&_strong]:text-navy">
      {legacy ? <span>Historical warranty</span> : <>
        {days > 0 && <span><strong>Duration</strong> {days} {days === 1 ? 'day' : 'days'}</span>}
        {warranty.coverage === 'WORKMANSHIP_ONLY' && <span><strong>Coverage</strong> Workmanship only</span>}
      </>}
      {activated && <span><strong>{legacy ? 'Issued' : 'Activated'}</strong> <time dateTime={activated}>{date.format(new Date(activated))} PKT</time></span>}
      {expiry && <span><strong>{status === 'EXPIRED' ? 'Expired' : 'Expires'}</strong> <time dateTime={expiry}>{date.format(new Date(expiry))} PKT</time></span>}
      {remaining !== null && <span>{remaining === 0 ? 'Less than a day left' : remaining === 1 ? '1 day left' : remaining + ' days left'}</span>}
      {!claim && <span>No claims submitted</span>}
    </div>
    {claim && <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
      <p className={claim.resolved ? 'text-emerald-800' : 'text-muted'}>
        <span className="font-semibold text-navy">{claim.historical ? 'Historical claim' : 'Claim'}</span> {claimLabel(claim)}
      </p>
      {action && <p className="rounded-lg bg-amber-50 px-3 py-1.5 font-semibold text-amber-900">
        {action}{claim.status === 'SUBMITTED' && claim.responseDueAt && !claim.overdue &&
          <time dateTime={claim.responseDueAt}> by {date.format(new Date(claim.responseDueAt))} PKT</time>}
      </p>}
    </div>}
    <div className="flex gap-2 text-center max-[360px]:text-[13px] max-md:[&>*]:grow max-md:[&>*]:px-2 md:col-start-2 md:row-span-2 md:row-start-1">
      <Link className={secondary} to={generatePath(ROUTES.providerBookingDetail, { bookingId })}>View booking</Link>
      {claim && <button className={primary} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close review' : 'Review claim'}</button>}
    </div>
    {claim && open && children}
  </article>;
}

export default function ProviderWarrantyList({ endpoint, refresh, setRefresh, renderHistory }) {
  const [result, setResult] = useState(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const heading = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadWarranties(endpoint, signal).then(rows => {
      if (signal.aborted) return;
      const groups = warrantyFilters(rows);
      setFilter(key => groups.has(key) ? key : 'all');
      setResult({ rows, groups });
    }).catch(() => {
      if (!signal.aborted) setResult({ error: true });
    });
    return () => controller.abort();
  }, [endpoint, refresh]);
  const groups = result?.groups;
  const selected = groups?.has(filter) ? filter : 'all';
  const rows = groups?.get(selected)?.items ?? result?.rows;
  const pages = rows && Math.ceil(rows.length / pageSize);
  const current = Math.min(page, pages);
  function changePage(value) {
    setPage(value);
    heading.current?.focus();
  }
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 ref={heading} tabIndex={-1} className="scroll-mt-24 text-2xl font-bold tracking-tight sm:text-3xl">Warranty claims</h1>
      {groups?.size > 0 && <select aria-label="Filter warranties" value={selected}
        className={secondary + ' text-sm max-sm:w-full'} onChange={event => { setFilter(event.target.value); setPage(1); }}>
        <option value="all">All warranties</option>
        {[...groups].map(([key, group]) => <option key={key} value={key}>{group.label}</option>)}
      </select>}
    </header>
    {!result ? <p role="status" className={surface + ' text-muted'}>Loading warranties…</p>
      : result.error ? <div role="alert" className={surface + ' space-y-3'}>
        <p>Unable to load warranties.</p>
        <button className={secondary} onClick={() => { setResult(null); setRefresh(v => v + 1); }}>Retry</button>
      </div>
        : !rows.length ? <EmptyWarranties /> : <>
          {rows.slice((current - 1) * pageSize, current * pageSize).map(item =>
            <WarrantyRow key={item.bookingId} item={item}>{renderHistory(item)}</WarrantyRow>)}
          {pages > 1 && <nav aria-label="Warranty pages" className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <button className={secondary} disabled={current === 1} onClick={() => changePage(current - 1)}>Previous</button>
            <span>Page {current} of {pages}</span>
            <button className={secondary} disabled={current === pages} onClick={() => changePage(current + 1)}>Next</button>
          </nav>}
        </>}
  </div>;
}
