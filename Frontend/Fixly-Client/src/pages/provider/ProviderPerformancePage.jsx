import { Link } from 'react-router-dom';
import CustomerBack from '../../components/common/CustomerBack.jsx';
import ProviderPerformancePanel from '../../components/performance/ProviderPerformancePanel.jsx';
import { ROUTES } from '../../utils/routes.js';
import { performanceNumber } from '../../utils/providerPerformance.js';

const card = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';
const heading = 'text-lg font-bold tracking-tight';
const icons = {
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  jobs: 'M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2ZM8 5V3h8v2M8 13l3 3 5-6',
  star: 'M12 2.3l3 6.2 6.9 1-5 4.9 1.2 6.9-6.1-3.2-6.1 3.2 1.2-6.9-5-4.9 6.9-1Z',
  down: 'M6 9l6 6 6-6',
};

function Icon({ name, className = 'size-5' }) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function Requirement({ title, progress, unit }) {
  const { current, required } = progress;
  const remaining = required - current;
  return <div className="space-y-2 text-sm">
    <div className="flex justify-between gap-2 font-semibold">
      <span>{title}</span><span className="shrink-0 tabular-nums">{current} / {required}</span>
    </div>
    <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={required}
      aria-valuenow={Math.min(current, required)} className="h-2.5 overflow-hidden rounded-full bg-navy-light">
      <div className={'h-full rounded-full ' + (remaining > 0 ? 'bg-brand' : 'bg-emerald-600')}
        style={{ width: Math.min(100, current / required * 100) + '%' }} />
    </div>
    {remaining > 0 ? <p className="text-muted">{remaining} more {remaining === 1 ? unit : unit + 's'} needed</p>
      : <p className="font-medium text-emerald-800">Requirement met</p>}
  </div>;
}

function Overview({ data }) {
  const { eligibility, rating, completedJobCount } = data;
  const { completedJobsWithOutcomes: jobs, validRatings } = eligibility;
  return <>
    <section className="rounded-xl bg-navy p-5 text-white sm:px-6">
      <h2 className="text-sm font-medium text-blue-100">Overall performance score</h2>
      <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">
        {eligibility.eligible ? performanceNumber(data.score) + '/100' : 'New provider'}
      </p>
      {!eligibility.eligible && <p className="mt-2 text-sm text-blue-100">Complete {jobs.required} qualifying jobs and receive {validRatings.required} valid customer ratings to unlock your score.</p>}
    </section>
    <div className="grid gap-4 sm:grid-cols-2">
      <section className={card}>
        <h2 className="flex items-center gap-2 text-sm font-medium text-muted"><Icon name="star" className="size-5 text-brand" />Customer rating</h2>
        {rating.count ? <>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <strong className="text-2xl tabular-nums">{performanceNumber(rating.average) + '/5'}</strong>
            <span aria-hidden="true" className="flex gap-0.5 text-[#996610]">
              {[0, 1, 2, 3, 4].map(i => <svg key={i} className="size-5" viewBox="0 0 24 24" stroke="currentColor" strokeLinejoin="round">
                <path d={icons.star} fill="none" />
                <path d={icons.star} fill="currentColor" style={{ clipPath: 'inset(0 ' + Math.max(0, Math.min(100, (i + 1 - rating.average) * 100)) + '% 0 0)' }} />
              </svg>)}
            </span>
          </div>
          <Link to={ROUTES.providerReviews} className="-mb-2 inline-flex min-h-11 items-center text-sm font-semibold text-brand hover:underline">
            View {rating.count} {rating.count === 1 ? 'review' : 'reviews'}
          </Link>
        </> : <p className="mt-2 text-xl font-bold">No ratings yet</p>}
      </section>
      <section className={card}>
        <h2 className="flex items-center gap-2 text-sm font-medium text-muted"><Icon name="jobs" className="size-5 text-brand" />Completed jobs</h2>
        <p className="mt-2 text-2xl font-bold tabular-nums">{performanceNumber(completedJobCount)}</p>
        <p className="mt-2 text-sm text-muted">All completed jobs, including those without recorded outcomes.</p>
      </section>
    </div>
    {!eligibility.eligible && <section className={card}>
      <h2 className={heading}>Progress toward your score</h2>
      <div className="mt-4 grid gap-5 sm:grid-cols-2 sm:gap-8">
        <Requirement title="Qualifying completed jobs" progress={jobs} unit="qualifying job" />
        <Requirement title="Valid customer ratings" progress={validRatings} unit="rating" />
      </div>
    </section>}
  </>;
}

function Outcomes({ metrics: { outcomeJobCount, outcomePercent } }) {
  return <section className={card}>
    <h2 className={heading}>Repair outcomes</h2>
    {outcomePercent === null ? <p className="my-4 text-sm text-muted">No confirmed outcomes yet</p> : <div className="my-3 text-sm text-muted">
      <p><strong className="mr-1 text-2xl text-navy">{performanceNumber(outcomePercent)}%</strong> average outcome credit</p>
      <p>Based on {outcomeJobCount} qualifying {outcomeJobCount === 1 ? 'job' : 'jobs'}</p>
    </div>}
    <dl className="space-y-2 border-t border-line pt-3 text-sm text-muted">
      {['Resolved', 'Partially resolved', 'Unresolved'].map((label, i) => <div key={label} className="flex flex-wrap justify-between gap-1">
        <dt>{label}</dt><dd className={'font-semibold ' + (i === 0 ? 'text-emerald-800' : 'text-navy')}>{[100, 50, 0][i]}% credit</dd>
      </div>)}
    </dl>
  </section>;
}

function Composition({ weights, eligibility }) {
  return <section className={card}>
    <h2 className={heading}>How your score works</h2>
    <p className="mt-2 text-sm text-muted">Your score combines customer satisfaction and repair outcomes.</p>
    <div aria-hidden="true" className="mt-4 flex h-3 overflow-hidden rounded-full">
      <div className="bg-brand" style={{ width: weights.ratings * 100 + '%' }} />
      <div className="bg-emerald-600" style={{ width: weights.outcomes * 100 + '%' }} />
    </div>
    <dl className="my-4 space-y-2 text-sm">
      {[['Customer ratings', weights.ratings, 'bg-brand'], ['Repair outcomes', weights.outcomes, 'bg-emerald-600']].map(([title, weight, color]) =>
        <div key={title} className="flex justify-between gap-2">
          <dt className="flex items-center gap-2 text-muted"><span className={'size-2.5 rounded-full ' + color} />{title}</dt>
          <dd className="font-bold">{performanceNumber(weight * 100)}%</dd>
        </div>)}
    </dl>
    <details className="group border-t border-line pt-1 text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-semibold hover:text-brand [&::-webkit-details-marker]:hidden">
        Scoring rules and exclusions<Icon name="down" className="size-5 shrink-0 group-open:rotate-180" />
      </summary>
      <ul className="list-disc space-y-2 pl-5 leading-relaxed text-muted">
        <li>Your average rating is converted to a percentage of five stars.</li>
        <li>You need {eligibility.completedJobsWithOutcomes.required} customer-confirmed completed jobs with recorded outcomes and {eligibility.validRatings.required} valid customer ratings.</li>
        <li>Warranty revisits, unconfirmed outcomes and historical jobs without recorded outcomes are excluded from the outcome average.</li>
        <li>Historical jobs without recorded outcomes count toward completed jobs but do not count toward eligibility.</li>
        <li>Completion rate is currently unavailable and carries no weight.</li>
        <li>Fixly does not infer provider fault from cancellations, platform faults, unresolved disputes or unverified complaints.</li>
        <li>Customers see this same score and can use it to sort bids. They choose their provider.</li>
      </ul>
    </details>
  </section>;
}

function PerformanceDetails({ data, signedIn, loading, error, refresh }) {
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <CustomerBack to={ROUTES.providerDashboard}>Back to dashboard</CustomerBack>
    <header className="flex items-center justify-between gap-2">
      <h1 className="text-xl font-bold tracking-tight min-[360px]:text-2xl sm:text-3xl">Your performance</h1>
      <button type="button" onClick={refresh} disabled={!signedIn || loading} aria-label="Refresh performance" title="Refresh performance"
        className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-navy-light hover:text-navy disabled:opacity-50">
        <Icon name="refresh" className={loading ? 'size-5 motion-safe:animate-spin' : 'size-5'} />
      </button>
    </header>
    {!signedIn && <p role="status">Sign in with your provider account to view performance.</p>}
    {loading && <p role="status" className={card + ' text-sm text-muted'}>Loading provider performance…</p>}
    {error && <div role="alert" className={card + ' text-sm text-muted'}>
      <p>{error}</p>
      <button type="button" className="mt-2 min-h-11 font-semibold text-brand hover:underline" onClick={refresh}>Retry performance</button>
    </div>}
    {data && <>
      <Overview data={data} />
      <div className="grid gap-4 has-[details[open]]:items-start lg:grid-cols-2">
        <Outcomes metrics={data.metrics} />
        <Composition weights={data.weights} eligibility={data.eligibility} />
      </div>
    </>}
  </div>;
}

export default function ProviderPerformancePage() {
  return <ProviderPerformancePanel details={PerformanceDetails} />;
}
