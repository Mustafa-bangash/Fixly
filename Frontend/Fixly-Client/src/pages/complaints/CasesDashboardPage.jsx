import ProviderCasesList from './ProviderCasesList.jsx';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, useSearchParams } from 'react-router-dom';
import { selectCurrentUser } from '../../store/authSlice.js';
import { listCases } from '../../api/caseDashboardApi.js';
import { caseBase, caseDate, caseFilters, casePath, caseSourceLabels, caseStatusLabels, caseTitle } from '../../utils/caseDashboard.js';
import { ROUTES } from '../../utils/routes.js';
const button = 'min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-brand disabled:opacity-50';
export function CasesList({ role, userId }) {
  const [search, setSearch] = useSearchParams();
  const returnState = role === 'customer' ? { caseSearch: search.toString() } : undefined;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useCaseUpdates(userId, setAttempt);
  const filters = caseFilters(search), key = `${userId}:${search.toString()}:${attempt}`;
  const source = filters?.source, status = filters?.status, page = filters?.page;
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    listCases({ source, status, page, limit: 20 }, controller.signal).then(data => {
      if (!Array.isArray(data.cases) || !data.pagination) throw new Error('Invalid cases');
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(() => { if (!controller.signal.aborted) setResult({ key, error: true }); });
    return () => controller.abort();
  }, [key, source, status, page]);
  const current = result?.key === key ? result : null;
  const change = (field, value) => setSearch({ source: filters?.source ?? 'ALL', status: filters?.status ?? 'ALL', page: '1', [field]: String(value) });
  return <div className="mx-auto max-w-4xl space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div>
      <h1 className="text-2xl font-bold text-navy sm:text-3xl">Complaints &amp; Disputes</h1>
      <p className="mt-2 text-sm text-muted">Your private complaints and participant-visible booking and warranty disputes.</p>
    </div><Link state={returnState} className={button} to={role === 'provider' ? ROUTES.providerComplaintSubmission : ROUTES.customerComplaintSubmission}>Submit a complaint</Link></header>
    <p className="rounded-lg bg-white p-4 text-sm">Complaints are private to you and authorized Admin staff. Structured disputes retain their existing participant visibility and lifecycle rules.</p>
    {!filters ? <div role="alert"><p>Invalid case filters.</p><Link to={caseBase(role)}>Reset filters</Link></div> : <>
      <div className={`flex flex-wrap gap-3 rounded-xl border border-line bg-white p-4 ${role === 'customer' ? 'items-end [&_label]:min-w-0 [&_select]:min-h-11 [&_select]:max-w-full' : ''}`}>
        <label className="text-sm font-semibold">Case type<select className="mt-1 block rounded-lg border border-line p-2" value={filters.source} onChange={e => change('source', e.target.value)}>
          <option value="ALL">All case types</option>{Object.entries(caseSourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="text-sm font-semibold">Status<select className="mt-1 block rounded-lg border border-line p-2" value={filters.status} onChange={e => change('status', e.target.value)}>
          {Object.entries(caseStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <button type="button" className={button} onClick={() => setAttempt(v => v + 1)}>Refresh cases</button>
      </div>
      {!current ? <p role="status">Loading cases…</p> : current.error ? <div role="alert"><p>Unable to load your cases.</p><button type="button" className={button} onClick={() => setAttempt(v => v + 1)}>Retry loading cases</button></div> : <>
        {!current.data.cases.length && <p role="status" className="rounded-xl border border-line bg-white p-5">No cases match these filters. Complaints against you are not shown here.</p>}
        <ul className="space-y-3">{current.data.cases.map(item => <li key={`${item.source}:${item.id}`} className="min-w-0 space-y-2 rounded-xl border border-line bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-bold text-brand">{caseSourceLabels[item.source]}</span><span className="rounded bg-page px-2 py-1 text-sm">{caseStatusLabels[item.status] ?? item.status}</span></div>
          <h2 className="font-semibold text-navy"><Link state={returnState} to={casePath(role, item.source, item.id)} className="hover:underline">{caseTitle(item)}</Link></h2>
          <p className="text-xs text-muted">Submitted {caseDate(item.createdAt)} (Pakistan time)</p>
          {role === 'provider' && <p className="wrap-break-word text-xs text-muted">Reference: {item.id}</p>}
          <Link state={returnState} to={casePath(role, item.source, item.id)} className="inline-flex min-h-10 items-center text-sm font-semibold text-brand underline">View case details</Link>
        </li>)}</ul>
        <nav aria-label="Case pagination" className="flex flex-wrap items-center gap-3">
          <button type="button" className={button} disabled={filters.page === 1} onClick={() => change('page', filters.page - 1)}>Previous</button>
          <span className="text-sm">Page {filters.page} of {Math.max(1, current.data.pagination.totalPages)} · {current.data.pagination.total} cases</span>
          <button type="button" className={button} disabled={filters.page >= current.data.pagination.totalPages} onClick={() => change('page', filters.page + 1)}>Next</button>
        </nav>
      </>}
    </>}
  </div>;
}
export default function CasesDashboardPage({ role = 'customer' }) {
  const user = useSelector(selectCurrentUser);
  if (role === 'provider') return <ProviderCasesList key={user?.id} userId={user?.id} />;
  return <CasesList key={`${user?.id}:${role}`} userId={user?.id} role={role} />;
}
