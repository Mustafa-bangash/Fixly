import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';
import { performanceError, performanceNumber, validProviderPerformance } from '../../utils/providerPerformance.js';

function DashboardMetrics({ data }) {
  const { eligibility, rating } = data;
  return <>
    <dl className="grid grid-cols-2 gap-3 text-sm">
      {[
        ['Performance score', eligibility.eligible ? performanceNumber(data.score) + '/100' : 'Not available yet',
          !eligibility.eligible && 'New provider'],
        ['Customer star rating', rating.count ? performanceNumber(rating.average) + '/5' : 'Not rated yet'],
      ].map(([name, value, note]) => <div key={name} className="rounded-xl bg-page p-3">
        <dt className="text-muted">{name}</dt>
        <dd className="mt-1 font-bold tabular-nums sm:text-lg">{value}
          {note && <span className="mt-1 block text-sm font-normal text-muted">{note}</span>}
        </dd>
      </div>)}
    </dl>
    {!eligibility.eligible && <div className="space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">Unlock your performance score</h3>
      <p className="text-sm text-muted">Complete {eligibility.completedJobsWithOutcomes.required} qualifying jobs and receive {eligibility.validRatings.required} valid customer ratings.</p>
      {[['Qualifying jobs', eligibility.completedJobsWithOutcomes], ['Valid customer ratings', eligibility.validRatings]].map(([label, progress]) =>
        <div key={label}>
          <div className="flex justify-between gap-2 text-sm text-muted"><span>{label}</span><span className="shrink-0 font-semibold tabular-nums text-navy">{progress.current} / {progress.required}</span></div>
          <progress aria-label={label} value={Math.min(progress.current, progress.required)} max={progress.required}
            className="mt-2 block h-2.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-navy-light accent-brand [&::-webkit-progress-bar]:bg-navy-light [&::-webkit-progress-value]:bg-brand [&::-moz-progress-bar]:bg-brand" />
        </div>)}
    </div>}
  </>;
}

export default function ProviderPerformancePanel({ details: Details }) {
  const user = useSelector(selectCurrentUser);
  const ownerId = user?.role === 'PROVIDER' ? user.id : null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    if (!ownerId) return () => controller.abort();
    api.get('/provider/score', { signal: controller.signal }).then(({ data }) => {
      if (!validProviderPerformance(data)) throw new Error('Invalid performance response');
      if (!controller.signal.aborted) setState({ ownerId, attempt, data });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ ownerId, attempt, error: performanceError(error) });
    });
    return () => controller.abort();
  }, [ownerId, attempt]);
  const current = ownerId && state?.ownerId === ownerId && state.attempt === attempt;
  const loading = Boolean(ownerId && !current);
  const data = current ? state.data : null;
  const error = current ? state.error : null;
  if (Details) return <Details data={data} loading={loading} error={error} signedIn={Boolean(ownerId)}
    refresh={() => setAttempt(value => value + 1)} />;
  return <section aria-label="Your provider performance" aria-busy={loading}
    className="min-w-0 space-y-4 rounded-xl border border-line bg-white p-4 text-navy sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-bold text-navy">Your performance</h2>
      <button type="button" disabled={!ownerId || loading} onClick={() => setAttempt(value => value + 1)}
        aria-label="Refresh performance" title="Refresh performance"
        className="grid size-10 place-items-center rounded-lg text-brand hover:bg-page disabled:opacity-50">
        <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6" /></svg>
      </button>
    </div>
    {!ownerId && <p role="status" className="text-sm text-muted">Sign in with your provider account to view performance.</p>}
    {loading && <p role="status" className="text-sm text-muted">Loading provider performance…</p>}
    {error && <div role="alert" className="space-y-2 text-sm text-muted">
      <p>{error}</p>
      <button type="button" className="font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-brand"
        onClick={() => setAttempt(value => value + 1)}>Retry performance</button>
    </div>}
    {data && <DashboardMetrics data={data} />}
    <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand"
      to={ROUTES.providerPerformance}>View performance details</Link>
  </section>;
}
