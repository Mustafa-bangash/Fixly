import { emergencyTypeLabel } from '../../utils/repairRequest.js';
import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link } from 'react-router-dom';
import { getProviderRequests, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { ROUTES } from '../../utils/routes.js';

const control = 'min-h-11 rounded-lg border border-line bg-white px-3 text-sm font-semibold text-navy hover:border-brand disabled:opacity-50';
const panel = 'rounded-xl border border-line bg-white px-5 py-7 text-center text-sm text-muted';
const deadlineFormat = new Intl.DateTimeFormat('en-PK', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Karachi',
});

function Briefcase() {
  return <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="7" width="20" height="14" rx="2" />
    <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 12q10 5 20 0M12 13v3" />
  </svg>;
}

const paths = {
  location: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  photo: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 4-5 5 6M11 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
  video: 'M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM16 10l6-4v12l-6-4',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
};

function Icon({ name }) {
  return <svg aria-hidden="true" width="17" height="17" className="shrink-0" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

function Deadline({ deadline, now }) {
  const closes = Date.parse(deadline);
  const soon = closes > now && closes - now <= 60 * 60 * 1000;
  return <div className={'flex flex-wrap items-center gap-x-2 gap-y-1 text-sm md:flex-col md:items-start ' +
    (soon ? 'text-amber-800' : 'text-muted')}>
    <span className="inline-flex items-center gap-1.5"><Icon name="clock" />
      {!deadline ? 'No bidding deadline' : Number.isFinite(closes) ? 'Bid closes' : 'Deadline unavailable'}
    </span>
    {Number.isFinite(closes) && <time dateTime={deadline} className={'font-semibold tabular-nums ' + (soon ? '' : 'text-navy')}>
      {deadlineFormat.format(closes)} PKT
    </time>}
  </div>;
}

function RequestCard({ request, now }) {
  const category = request.category?.name || 'Repair request';
  const pending = request.myBid?.status === 'PENDING';
  const media = [[request.photoCount, 'photo'], [request.videoCount, 'video']].filter(([count]) => count > 0);
  return <article className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 rounded-xl border border-line bg-white p-4 hover:border-brand/35 hover:shadow-sm focus-within:border-brand/50 motion-safe:transition md:grid-cols-[auto_minmax(0,1fr)_13rem] md:gap-x-5 md:gap-y-2 md:p-5">
    <div className="row-start-1 empty:hidden md:row-span-2 [&_img]:h-16 [&_img]:w-20 md:[&_img]:h-32 md:[&_img]:w-40">
      <ServicePhoto name={category} />
    </div>
    <div className="col-start-2 row-start-1 min-w-0 [overflow-wrap:anywhere] md:self-end">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-lg font-bold leading-tight tracking-tight text-navy sm:text-xl">{category}</h2>
        {request.isEmergency && <span className="text-sm font-semibold text-danger">Emergency · {emergencyTypeLabel(request.emergencyType)}</span>}
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
        <Icon name="location" />{request.serviceArea?.trim() || 'Area not provided'}
      </p>
    </div>
    <div className="col-span-full min-w-0 space-y-2 empty:hidden md:col-span-1 md:col-start-2 md:row-start-2 md:self-start">
      {request.description?.trim() && <p className="line-clamp-2 text-sm leading-5 text-ink [overflow-wrap:anywhere]">{request.description}</p>}
      {(media.length > 0 || pending) && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
        {media.map(([count, type]) => <span key={type} className="inline-flex items-center gap-1.5">
          <Icon name={type} />{count} {type}{count === 1 ? '' : 's'}
        </span>)}
        {pending && <span className="inline-flex flex-wrap items-center gap-x-3">
          Bid submitted
          {request.myBid.id && <Link className="rounded-sm font-semibold text-navy underline underline-offset-4 hover:text-brand"
            to={generatePath(ROUTES.providerBidDetail, { bidId: encodeURIComponent(request.myBid.id) })}>View my bid</Link>}
        </span>}
      </div>}
    </div>
    <div className="col-span-full flex flex-col gap-3 border-line sm:flex-row sm:items-center sm:justify-between md:col-span-1 md:col-start-3 md:row-span-2 md:row-start-1 md:flex-col md:items-stretch md:border-l md:pl-5">
      <Deadline deadline={request.biddingDeadline} now={now} />
      <Link className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand px-5 text-sm font-semibold text-white hover:bg-navy motion-safe:transition-colors"
        to={generatePath(ROUTES.providerJobDetail, { id: encodeURIComponent(request.id) })}>View job<Icon name="arrow" /></Link>
    </div>
  </article>;
}

function ProviderRequestFeed() {
  const dispatch = useDispatch();
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [service, setService] = useState('');
  const [sort, setSort] = useState('newest');
  const [result, setResult] = useState(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      // Let Strict Mode's initial cleanup cancel its discarded request before sending it.
      await Promise.resolve();
      if (signal.aborted) return;
      try {
        const data = await getProviderRequests({ page, service, sort, signal });
        if (!signal.aborted) setResult({ page, service, sort, attempt, data });
      } catch (error) {
        if (signal.aborted) return;
        const status = error?.response?.status;
        let message = 'Unable to load available jobs. Please try again.';
        if (status === 401) message = 'Your session could not be confirmed. Please sign in again.';
        if (status === 403) message = 'Available jobs are for provider accounts only.';
        setResult({ page, service, sort, attempt, error: message });
        if (status === 401 || status === 404) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [page, service, sort, attempt, dispatch]);

  const current = result?.page === page && result.service === service && result.sort === sort && result.attempt === attempt ? result : null;
  const requests = current?.data?.requests ?? [];
  const pagination = current?.data?.pagination;
  const categories = current?.data?.categories ?? [];
  const total = pagination?.total;
  // Sorting only changes the order within each emergency priority group.
  const sortable = total > 1 && (total > requests.length || requests.some(job =>
    requests.some(other => Boolean(job.isEmergency) === Boolean(other.isEmergency) &&
      job.biddingDeadline !== other.biddingDeadline)));
  const filterable = categories.length > 1 || Boolean(service);
  const last = Math.min(pagination?.totalPages ?? 0, PROVIDER_REQUEST_MAX_PAGE);
  function changePage(next) {
    setPage(next);
    globalThis.document?.getElementById('jobs-heading')?.focus();
  }

  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-baseline gap-3">
        <h1 id="jobs-heading" tabIndex={-1} className="scroll-mt-24 text-2xl font-bold tracking-tight outline-none sm:text-3xl">Available jobs</h1>
        {total > 0 && <span role="status" className="text-lg font-semibold tabular-nums text-muted">({total})</span>}
      </div>
      {requests.length > 0 && (sortable || filterable) && <div className="flex flex-wrap gap-2 max-sm:w-full">
        {filterable && <select className={control + ' min-w-0 max-w-full max-sm:grow'} aria-label="Service category"
          value={service} onChange={event => { setService(event.target.value); setPage(1); }}>
          <option value="">All categories</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>}
        {sortable && <select className={control + ' max-w-full max-sm:grow'} aria-label="Sort jobs" value={sort}
          onChange={event => { setSort(event.target.value); setPage(1); }}>
          <option value="newest">Newest first</option>
          <option value="deadline">Deadline approaching</option>
        </select>}
      </div>}
    </div>
    {!current && <p role="status" className={panel}>Loading available jobs…</p>}
    {current?.error && <div role="alert" className={panel}>
      <p>{current.error}</p>
      <button className="mt-3 font-semibold text-brand hover:underline" onClick={() => setAttempt(value => value + 1)}>Retry</button>
      {page > 1 && <button className="ml-4 font-semibold text-brand hover:underline" onClick={() => setPage(page - 1)}>Previous</button>}
    </div>}
    {pagination && !requests.length && <section role="status" className={panel}>
      <div className="mx-auto mb-3 grid size-12 place-items-center rounded-xl bg-brand-light text-brand"><Briefcase /></div>
      {total > 0 ? <button className={control} onClick={() => setPage(1)}>First page</button>
        : service ? <>
          <h2 className="text-lg font-bold text-navy">No jobs in this category</h2>
          <button className="mt-2 font-semibold text-brand hover:underline" onClick={() => { setService(''); setPage(1); }}>Show all categories</button>
        </> : <>
          <h2 className="text-lg font-bold text-navy">No available jobs yet</h2>
          <p className="mt-1">New repair requests matching your service categories will appear here.</p>
        </>}
    </section>}
    {requests.length > 0 && <div className="space-y-3">
      {requests.map(request => <RequestCard key={request.id} request={request} now={now} />)}
    </div>}
    {requests.length > 0 && last > 1 && <nav aria-label="Available jobs pages" className="flex flex-wrap items-center justify-between gap-2">
      <button className={control} disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</button>
      <span className="text-sm text-muted">Page {page} of {last}</span>
      <button className={control} disabled={page >= last} onClick={() => changePage(page + 1)}>Next</button>
    </nav>}
  </div>;
}

export default function ProviderRequestsPage() {
  const providerId = useSelector(selectCurrentUser)?.id;
  return providerId ? <ProviderRequestFeed key={providerId} /> : null;
}
