import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listCases } from '../../api/caseDashboardApi.js';
import { ProviderTabs } from '../../components/common/ProviderListControls.jsx';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import { caseFilters, casePath, caseSourceLabels, caseStatusLabels, caseTitle } from '../../utils/caseDashboard.js';
import { ROUTES } from '../../utils/routes.js';

const tabs = { ALL: 'All cases', COMPLAINT: 'Complaints', DISPUTES: 'Disputes' };
const disputes = ['BOOKING_DISPUTE', 'WARRANTY_DISPUTE'];
const statuses = {
  COMPLAINT: ['SUBMITTED', 'UNDER_REVIEW', 'ESCALATED', 'RESOLVED', 'CLOSED', 'WITHDRAWN'],
  DISPUTES: ['OPEN', 'UNDER_REVIEW', 'RESOLVED'],
};
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' });
const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-navy';
const button = 'min-h-11 rounded-lg border border-line bg-white px-4 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50';
const panel = 'rounded-xl border border-line bg-white p-5 text-sm text-muted';
const badges = {
  SUBMITTED: 'bg-blue-50 text-blue-800', OPEN: 'bg-blue-50 text-blue-800',
  UNDER_REVIEW: 'bg-amber-50 text-amber-800', ESCALATED: 'bg-orange-50 text-orange-900',
  RESOLVED: 'bg-emerald-50 text-emerald-800', CLOSED: 'bg-page text-muted', WITHDRAWN: 'bg-page text-muted',
};

function supports(tab, status) {
  return tab === 'ALL' || status === 'ALL' || status === 'ACTIVE' || statuses[tab].includes(status);
}

// The API accepts one source per query. Keep its cross-source order and only
// publish counts once every page of authorized summaries has been read.
async function loadCases(signal) {
  const rows = new Map();
  const limit = 100;
  let total;
  for (let page = 1; ; page++) {
    const { cases, pagination } = await listCases({ source: 'ALL', status: 'ALL', page, limit }, signal);
    signal.throwIfAborted();
    total ??= pagination?.total;
    if (!Number.isSafeInteger(total) || total < 0 || pagination.total !== total ||
        pagination.page !== page || pagination.limit !== limit || !Array.isArray(cases) ||
        cases.length !== Math.min(limit, total - rows.size)) throw new Error('Incomplete case list');
    for (const item of cases) {
      const key = item.source + ':' + item.id;
      if (!Object.hasOwn(caseSourceLabels, item.source) || !Object.hasOwn(badges, item.status) ||
          rows.has(key) || !Number.isFinite(Date.parse(item.createdAt))) throw new Error('Invalid case list');
      rows.set(key, item);
    }
    if (rows.size === total) return [...rows.values()];
  }
}

function CaseIcon({ source }) {
  const paths = {
    COMPLAINT: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5Z M9 11h6v5H9z M10 11V9a2 2 0 0 1 4 0v2',
    BOOKING_DISPUTE: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M7 3v4m10-4v4M3 10h18m-9 3v2m0 3h.01',
    WARRANTY_DISPUTE: 'M6 3h12v13H6z M9 16v6l3-2 3 2v-6 M9 9l2 2 4-4',
  };
  return <svg aria-hidden="true" className={source ? 'size-5' : 'size-8'} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[source] ?? 'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3 M9 3h6v4H9z M8 12h8M8 16h5'} />
  </svg>;
}

function CaseCard({ item }) {
  const title = caseTitle(item);
  const type = caseSourceLabels[item.source];
  return <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl border border-line bg-white p-4 focus-within:border-brand/50 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-4 sm:p-5">
    <span className="grid size-11 place-items-center self-start rounded-xl bg-navy-light text-navy"><CaseIcon source={item.source} /></span>
    <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-bold leading-tight sm:text-lg">{title}</h2>
        <span className={'rounded-md px-2 py-1 text-xs font-semibold ' + badges[item.status]}>{caseStatusLabels[item.status]}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        {type !== title && <span>{type}</span>}
        {item.serviceName && <span>{item.serviceName}</span>}
        <time dateTime={item.createdAt}>Submitted {date.format(new Date(item.createdAt))}</time>
      </div>
    </div>
    <Link className={primary + ' max-sm:col-span-full'} aria-label={'View case · ' + title}
      to={casePath('provider', item.source, item.id)}>View case</Link>
  </li>;
}

export default function ProviderCasesList({ userId }) {
  const [search, setSearch] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useCaseUpdates(userId, setAttempt);
  const params = new URLSearchParams(search);
  const source = params.get('source') ?? 'ALL';
  const tab = disputes.includes(source) ? 'DISPUTES' : source;
  if (source === 'DISPUTES') params.set('source', 'ALL');
  const filters = caseFilters(params);
  const valid = Boolean(filters);
  const refresh = () => setAttempt(value => value + 1);
  useEffect(() => {
    if (!valid || !userId) return;
    const controller = new AbortController();
    const { signal } = controller;
    loadCases(signal).then(rows => {
      if (!signal.aborted) setResult({ userId, attempt, rows });
    }).catch(() => {
      if (!signal.aborted) setResult({ userId, attempt, error: true });
    });
    return () => controller.abort();
  }, [userId, valid, attempt]);

  const current = result?.userId === userId ? result : null;
  const rows = current?.rows;
  const { status, page, limit } = filters ?? {};
  const change = (next, value = status, number = 1) => setSearch({ source: next, status: value, page: String(number) });
  const reset = () => change('ALL', 'ALL');
  const paging = number => {
    change(source, status, number);
    globalThis.document?.getElementById('cases-title')?.focus();
  };
  const matching = rows?.filter(item => status === 'ALL' || item.status === status ||
    (status === 'ACTIVE' && ['SUBMITTED', 'OPEN', 'ESCALATED', 'UNDER_REVIEW'].includes(item.status)));
  const complaints = matching?.filter(item => item.source === 'COMPLAINT');
  const shared = matching?.filter(item => disputes.includes(item.source));
  const counts = matching && { ALL: matching.length, COMPLAINT: complaints.length, DISPUTES: shared.length };
  const filtered = tab === 'DISPUTES' ? shared?.filter(item => source === 'DISPUTES' || source === item.source)
    : tab === 'COMPLAINT' ? complaints : matching;
  const pages = filtered && Math.ceil(filtered.length / limit);
  const empty = rows?.length === 0;
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 id="cases-title" tabIndex={-1} className="scroll-mt-24 text-2xl font-bold tracking-tight sm:text-3xl">Complaints &amp; disputes</h1>
      <Link className={primary + ' max-sm:w-full'} to={ROUTES.providerComplaintSubmission}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        Submit a complaint
      </Link>
    </header>
    {valid && rows && !empty && <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="max-sm:w-full">
        <ProviderTabs label="Case type" tabs={tabs} tab={tab} counts={counts}
          setTab={next => change(next, supports(next, status) ? status : 'ALL')} />
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        {tab === 'DISPUTES' && <select aria-label="Dispute type" className={button + ' max-sm:w-full'} value={source} onChange={e => change(e.target.value)}>
          <option value="DISPUTES">All disputes</option>
          {disputes.map(key => <option key={key} value={key}>{caseSourceLabels[key]}</option>)}
        </select>}
        <select aria-label="Case status" className={button + ' max-sm:grow'} value={status} onChange={e => change(source, e.target.value)}>
          {Object.entries(caseStatusLabels).filter(([key]) => supports(tab, key) || key === status)
            .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" aria-label="Refresh cases" title="Refresh cases" onClick={refresh} disabled={current.attempt !== attempt}
          className="grid size-11 place-items-center rounded-lg text-muted hover:bg-navy-light hover:text-navy disabled:opacity-50">
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" />
          </svg>
        </button>
      </div>
    </div>}
    {!valid ? <div role="alert" className={panel}>Invalid case filters. <button className={button} onClick={reset}>Reset filters</button></div>
      : !current || (current.error && current.attempt !== attempt) ? <p role="status" className={panel}>Loading cases…</p>
        : current.error ? <div role="alert" className={panel + ' space-y-3'}>
          <p>Unable to load your cases.</p><button className={button} onClick={refresh}>Retry loading cases</button>
        </div>
          : empty || !filtered.length || page > pages ? <section role="status" className={panel + ' space-y-2 py-10 text-center'}>
            <div className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-navy-light text-navy"><CaseIcon /></div>
            <h2 className="text-xl font-bold text-navy">{empty ? 'No cases yet' : !filtered.length ? 'No matching cases' : 'Page unavailable'}</h2>
            {empty ? <p>Your submitted complaints and disputes will appear here.</p>
              : !filtered.length ? <button className={button} onClick={reset}>Clear filters</button>
                : <button className={button} onClick={() => paging(1)}>First page</button>}
          </section> : <>
            <ul className="space-y-3">{filtered.slice((page - 1) * limit, page * limit).map(item =>
              <CaseCard key={item.source + ':' + item.id} item={item} />)}</ul>
            {pages > 1 && <nav aria-label="Case pagination" className="flex flex-wrap items-center justify-between gap-2">
              <button className={button} disabled={page === 1} onClick={() => paging(page - 1)}>Previous</button>
              <span className="text-sm text-muted">Page {page} of {pages}</span>
              <button className={button} disabled={page === pages} onClick={() => paging(page + 1)}>Next</button>
            </nav>}
          </>}
    <p className="text-sm text-muted">Private complaints are visible only to you and authorized Fixly staff.</p>
  </div>;
}
