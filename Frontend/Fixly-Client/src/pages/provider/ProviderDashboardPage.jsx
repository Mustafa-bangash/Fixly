import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';
import { useProviderWork } from '../../hooks/useProviderWork.js';
import ProviderPerformancePanel from '../../components/performance/ProviderPerformancePanel.jsx';

const paths = {
  done: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM7 12l3 3 7-7',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8 12l3 3 5-6',
  booking: 'M4 5h16v16H4ZM4 10h16M8 3v4m8-4v4m-8 8 3 3 5-5',
  bid: 'M5 3h10l4 4v14H5ZM9 10h6m-6 4h6m-6 4h3',
  payment: 'M2 5h20v14H2ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  emergency: 'M5 18v-5a7 7 0 0 1 14 0v5M3 18h18v3H3zM12 1v2M3 4l2 2m16-2-2 2',
};
function Icon({ name }) {
  return <svg width="19" height="19" aria-hidden="true" className="shrink-0" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

const detail = id => ROUTES.providerBookingDetail.replace(':bookingId', id);
const card = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';
const action = 'inline-flex min-h-11 items-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand';

function nextStep(job) {
  const track = ROUTES.providerBookingTracking.replace(':bookingId', job.id);
  const view = detail(job.id);
  if (job.serviceOutcome) return [6, 'Outcome reported', 'View details', view];
  if (job.status === 'IN_PROGRESS') return job.startedAt
    ? [2, 'Repair in progress', 'Record outcome', track] : [5, 'In progress', 'View details', view];
  if (job.journeyStage === 'ON_THE_WAY') return [0, 'On the way', 'Mark arrival', track];
  if (job.journeyStage === 'ARRIVED') return [5, 'Awaiting identity check', 'Track booking', track];
  if (job.identityDecision === 'CONFIRMED' && !job.startedAt && job.request.status === 'CONFIRMED')
    return [1, 'Identity confirmed', 'Start repair', track];
  if (job.identityDecision === 'MISMATCH') return [4, 'Identity mismatch', 'View details', view];
  return [3, 'Confirmed', 'View booking', view];
}

function Bookings({ jobs }) {
  return <section className={card}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">Active bookings</h2>
      <Link to={ROUTES.providerBookings} className={action}>My bookings</Link>
    </div>
    {jobs == null ? <p role="status" className="py-3 text-sm text-muted">{jobs === null ? 'Bookings unavailable.' : 'Loading bookings…'}</p>
      : !jobs.length ? <p className="mt-2 rounded-lg bg-page p-4 text-sm text-muted">No active bookings right now.</p>
      : <div className="divide-y divide-line">{jobs.slice(0, 4).map(({ job, step: [, status, label, to] }) =>
        <Link key={job.id} to={to} className="group flex items-center gap-3 py-3 last:pb-0 max-sm:[&_img]:w-16">
          <ServicePhoto name={job.request.category.name} />
          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h3 className="font-semibold">{job.request.category.name}</h3>
              <p className="text-sm text-muted">{status}{job.request.serviceArea && ' · ' + job.request.serviceArea}</p>
            </div>
            <span className="shrink-0 text-sm font-semibold text-navy underline underline-offset-4 group-hover:text-brand">{label}</span>
          </div>
        </Link>)}</div>}
  </section>;
}

function Attention({ work, jobs }) {
  const items = [];
  for (const row of work?.payments || []) items.push(['payment', row.label, 'View payment', detail(row.bookingId), row.service]);
  if (work?.warranty) items.push(['shield', 'Warranty response due',
    work.warranty > 1 ? 'Review claims on page ' + work.warranty : 'Review claims', ROUTES.providerWarrantyClaims]);
  if (work?.verification) {
    const { label, section } = work.verification;
    items.push(['shield', label, 'Profile & settings', ROUTES.providerOnboarding + '#' + section]);
  }
  // Urgent bookings already have a direct action in the preview.
  if (jobs?.slice(4).some(({ step }) => step[0] <= 2))
    items.push(['booking', 'More bookings need an update', 'My bookings', ROUTES.providerBookings]);
  if (!items.length) return null;
  return <section className={card}>
    <h2 className="text-lg font-bold">Needs your attention</h2>
    <div className="mt-2 divide-y divide-line">{items.map(([icon, title, label, to, context]) =>
      <Link key={to} to={to} className="group flex items-center gap-3 py-2 text-sm last:pb-0">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-800"><Icon name={icon} /></span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 font-semibold [overflow-wrap:anywhere]">
          <span>{title}{context && <span className="block font-normal text-muted">{context}</span>}</span>
          <span className="text-navy underline underline-offset-4 group-hover:text-brand">{label}</span>
        </span>
      </Link>)}</div>
  </section>;
}

export default function ProviderDashboardPage() {
  const user = useSelector(selectCurrentUser);
  const work = useProviderWork(user?.role === 'PROVIDER' ? user.id : null);
  const profile = work?.profile;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const browse = !work?.blocked && user?.isVerified !== false && (!profile?.skills ||
    profile.skills.some(status => ['PENDING', 'APPROVED'].includes(status)));
  const jobs = work?.jobs && work.jobs.map(job => ({ job, step: nextStep(job) }))
    .sort((a, b) => a.step[0] - b.step[0] || Number(Boolean(b.job.request.isEmergency)) - Number(Boolean(a.job.request.isEmergency)));
  const metrics = [
    ['booking', 'Active bookings', jobs && jobs.length, ROUTES.providerBookings, 'bg-brand-light text-brand'],
    ['bid', 'Pending bids', work?.bids, ROUTES.providerBids, 'bg-amber-50 text-amber-800'],
    ['done', 'Completed jobs', work?.completed, ROUTES.providerBookings, 'bg-teal-50 text-teal-800'],
    ['payment', 'Confirmed earnings (all time)', work?.revenue, ROUTES.providerEarnings, 'bg-emerald-50 text-emerald-800'],
  ];
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5">
    <div className="flex flex-col gap-3 rounded-2xl bg-navy p-5 text-white sm:flex-row sm:items-center sm:justify-between sm:px-6">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">{greeting}, {user?.fullName?.trim().split(/\s+/)[0] || 'Provider'}</h1>
        {typeof profile?.emergency === 'boolean' && <Link to={ROUTES.providerOnboarding + '#emergency'}
          className="mt-1 inline-flex min-h-8 items-center gap-2 text-sm text-blue-100 hover:underline">
          <Icon name="emergency" />Emergency availability · {profile.emergency ? 'On' : 'Off'}
        </Link>}
      </div>
      {browse && <Link to={ROUTES.providerRequests} className="flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-4 py-3 text-sm font-semibold hover:bg-blue-700">
        Browse available jobs <Icon name="arrow" />
      </Link>}
    </div>
    {work?.blocked ? <p className={card} role="alert">Provider access unavailable. <Link className={action} to={ROUTES.providerOnboarding}>View account</Link></p> : <>
      <section aria-label="Work overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metrics.map(([icon, label, value, to, color]) => <Link key={label} to={to}
          className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-white p-3 hover:border-brand hover:shadow-sm sm:p-4">
          <span className="flex flex-col items-start gap-2 text-sm font-medium text-muted sm:flex-row sm:items-center">
            <span className={'grid size-8 shrink-0 place-items-center rounded-lg ' + color}><Icon name={icon} /></span>{label}
          </span>
          <strong aria-busy={value === undefined} className={'mt-auto tabular-nums tracking-tight [overflow-wrap:anywhere] ' +
            (value == null ? 'text-sm text-muted' : icon === 'payment' ? 'text-base sm:text-2xl' : 'text-xl sm:text-2xl')}>{value === undefined ? 'Loading…' : value ?? 'Unavailable'}</strong>
        </Link>)}
      </section>
      {work?.failed && <div role="alert" className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-4 py-1 text-sm">Some work updates are unavailable.
        <button className={action} onClick={work.retry}>Retry</button></div>}
      <div className="grid items-start gap-4 lg:grid-cols-[3fr_2fr] lg:gap-5">
        <div className="min-w-0 space-y-4"><Attention work={work} jobs={jobs} /><Bookings jobs={jobs} /></div>
        <ProviderPerformancePanel />
      </div>
    </>}
  </div>;
}
