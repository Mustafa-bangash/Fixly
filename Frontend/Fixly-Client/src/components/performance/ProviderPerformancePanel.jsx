import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';
import { providerScoreText } from '../../utils/customerRequests.js';
import { ratingText } from '../../utils/reviews.js';
import { performanceError, performanceNumber, validProviderPerformance } from '../../utils/providerPerformance.js';

function EligibilityProgress({ title, progress }) {
  return <div className="space-y-2">
    <p className="text-sm font-semibold text-navy">{title}: {progress.current} / {progress.required}</p>
    <progress aria-label={title} value={Math.min(progress.current, progress.required)} max={progress.required}
      className="h-3 w-full accent-brand">{progress.current} of {progress.required}</progress>
  </div>;
}

export default function ProviderPerformancePanel({ detailed = false }) {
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
  return <section aria-label="Your provider performance" aria-busy={loading}
    className="space-y-5 rounded-xl border border-line bg-white p-5 shadow-2xs sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-bold text-navy">{detailed ? 'Lifetime performance' : 'Your Performance'}</h2>
      <button type="button" disabled={!ownerId || loading} onClick={() => setAttempt(value => value + 1)}
        className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-brand hover:bg-navy-light focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50">
        Refresh performance
      </button>
    </div>
    {!ownerId && <p role="status" className="text-sm text-muted">Sign in with your provider account to view performance.</p>}
    {loading && <p role="status" className="text-sm text-muted">Loading provider performance…</p>}
    {error && <div role="alert" className="space-y-2 text-sm text-muted">
      <p>{error}</p>
      <button type="button" className="font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-brand"
        onClick={() => setAttempt(value => value + 1)}>Retry performance</button>
    </div>}
    {data && <>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl bg-page p-4">
          <h3 className="text-sm text-muted">Overall score</h3>
          <p className="mt-1 text-xl font-bold text-navy">{providerScoreText(data)}</p>
        </div>
        <div className="rounded-xl bg-page p-4">
          <h3 className="text-sm text-muted">Customer ratings</h3>
          <p className="mt-1 font-semibold text-navy">{ratingText(data.rating)}</p>
          {data.rating.count > 0 && <p className="text-xs text-muted">Average out of 5 stars</p>}
        </div>
        <div className="rounded-xl bg-page p-4">
          <h3 className="text-sm text-muted">Completed jobs</h3>
          <p className="mt-1 text-xl font-bold text-navy">{data.completedJobCount}</p>
        </div>
      </div>
      {data.completedJobCount === 0 && data.rating.count === 0 &&
        <p className="text-sm text-muted">No completed jobs or customer ratings yet. Your performance will appear here as you complete jobs and receive valid reviews.</p>}
      {!data.eligibility.eligible && <p className="text-sm text-muted">New Provider: your score becomes available after five customer-confirmed completed jobs with recorded outcomes and three valid customer ratings.</p>}
      <div className="space-y-3 border-t border-line pt-4">
        <h3 className="font-semibold text-navy">{data.eligibility.eligible ? 'Score eligibility met' : 'Progress toward your score'}</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <EligibilityProgress title="Completed jobs with recorded outcomes" progress={data.eligibility.completedJobsWithOutcomes} />
          <EligibilityProgress title="Valid customer ratings" progress={data.eligibility.validRatings} />
        </div>
      </div>
      {detailed && <>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-line p-4">
            <h3 className="font-semibold text-navy">Repair outcomes</h3>
            <p className="mt-2 text-lg font-bold text-navy">{data.metrics.outcomePercent === null ? 'No confirmed outcomes yet' : `${performanceNumber(data.metrics.outcomePercent)}% outcome credit`}</p>
            <p className="mt-1 text-sm text-muted">{data.metrics.outcomeJobCount} customer-confirmed completed jobs with recorded outcomes.</p>
            <p className="mt-2 text-sm text-muted">Resolved earns 100% credit, partially resolved 50%, and unresolved 0%. Warranty revisits, unconfirmed outcomes and historical jobs without recorded outcomes are excluded.</p>
          </div>
          <div className="rounded-xl border border-line p-4">
            <h3 className="font-semibold text-navy">Completion rate: unavailable</h3>
            <p className="mt-2 text-sm text-muted">Reliable provider-attributable closure data is unavailable. Completion rate has no weight in the current formula. Cancellations, platform faults, unresolved disputes and unverified complaints are not used to infer provider fault.</p>
          </div>
        </div>
        <div className="space-y-3 rounded-xl bg-page p-4">
          <h3 className="font-semibold text-navy">How your score works</h3>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div><dt>Customer ratings weight</dt><dd className="font-bold">{performanceNumber(data.weights.ratings * 100)}%</dd></div>
            <div><dt>Repair outcomes weight</dt><dd className="font-bold">{performanceNumber(data.weights.outcomes * 100)}%</dd></div>
            <div><dt>Completion rate weight</dt><dd className="font-bold">{performanceNumber(data.weights.completionRate * 100)}% · unavailable</dd></div>
          </dl>
          <p className="text-sm text-muted">Your lifetime average rating is normalized against five stars, then combined with average repair outcome credit. The current formula is 62.5% ratings + 37.5% outcomes for every provider.</p>
          <p className="text-sm text-muted">Normalized customer rating: {data.metrics.ratingPercent === null ? 'No valid ratings yet' : `${performanceNumber(data.metrics.ratingPercent)}%`}. The backend calculates your score; the customer score display and optional bid sorting use the same score. Customers choose their provider.</p>
          <p className="text-sm text-muted">Completed job count includes historical completed jobs, but only completed jobs with recorded outcomes advance outcome eligibility. Refresh to see new completions and ratings.</p>
        </div>
      </>}
    </>}
    {!detailed && <Link className="inline-block text-sm font-semibold text-brand underline focus-visible:outline-2 focus-visible:outline-brand"
      to={ROUTES.providerPerformance}>View performance details →</Link>}
  </section>;
}
