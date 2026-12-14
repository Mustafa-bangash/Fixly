import { emergencyTypeLabel } from '../../utils/repairRequest.js';
import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link } from 'react-router-dom';
import { getProviderRequests, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

const primaryButton = 'inline-block rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1648a0]';
const secondaryButton = 'rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50';
const messagePanel = 'rounded-xl border border-line bg-white p-10 text-center text-sm text-muted shadow-2xs';

function RequestCard({ request }) {
  const category = request.category?.name || 'Repair request';
  return (
    <article className="flex flex-col gap-4 rounded-xl border border-line bg-white p-5 shadow-2xs sm:flex-row sm:items-center">
      <div aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-navy-light text-2xl">🔧</div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {request.status && <span className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand">{request.status}</span>}
          {request.isEmergency && <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-danger">Emergency · {emergencyTypeLabel(request.emergencyType)}</span>}
        </div>
        <h2 className="text-base font-bold text-navy">{category}</h2>
        <p className="line-clamp-3 wrap-break-word text-sm text-navy">{request.description?.trim() || 'No description provided'}</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span>Service area: {request.serviceArea?.trim() || 'Not provided'}</span>
          <span>Posted: {requestDate(request.submittedAt || request.createdAt)}</span>
          <span>Bidding deadline: {requestDate(request.biddingDeadline)}</span>
        </div>
      </div>
      <div className="shrink-0">
        <Link
          className={primaryButton}
          to={generatePath(ROUTES.providerJobDetail, { id: encodeURIComponent(request.id) })}
        >
          View Details
        </Link>
      </div>
    </article>
  );
}

function ProviderRequestFeed() {
  const dispatch = useDispatch();
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      // Let Strict Mode's initial cleanup cancel its discarded request before sending it.
      await Promise.resolve();
      if (signal.aborted) return;
      try {
        const data = await getProviderRequests({ page, signal });
        if (!signal.aborted) setResult({ page, attempt, data });
      } catch (error) {
        if (signal.aborted) return;
        const status = error?.response?.status;
        let message = 'Unable to load available jobs. Please try again.';
        if (status === 401) message = 'Your session could not be confirmed. Please sign in again.';
        if (status === 403) message = 'Available jobs are for provider accounts only.';
        setResult({ page, attempt, error: message });
        if (status === 401 || status === 404) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [page, attempt, dispatch]);

  const current = result?.page === page && result.attempt === attempt ? result : null;
  const requests = current?.data?.requests ?? [];
  const pagination = current?.data?.pagination;
  const query = search.trim().toLowerCase();
  const visibleRequests = query ? requests.filter(request =>
    [request.category?.name, request.description].some(value => value?.toLowerCase().includes(query)),
  ) : requests;

  function goToPage(nextPage) {
    setSearch('');
    setPage(nextPage);
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-navy">Available Jobs</h1>
        <p className="mt-1 text-muted">Browse open repair requests in your service categories.</p>
      </div>

      {requests.length > 0 && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-navy">
            Search this page
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Category or description"
              className="rounded-xl border border-line bg-white px-4 py-2.5 shadow-2xs focus:border-brand focus:outline-none"
            />
          </label>
          <p role="status" className="text-sm text-muted">{visibleRequests.length} of {requests.length} on this page</p>
        </div>
      )}

      {!current && <p role="status" className={messagePanel}>Loading available jobs…</p>}
      {current?.error && (
        <div role="alert" className={messagePanel}>
          <p>{current.error}</p>
          <button type="button" className="mt-3 font-semibold text-brand hover:underline" onClick={() => setAttempt(value => value + 1)}>Retry</button>
        </div>
      )}
      {pagination && requests.length === 0 && (
        <p role="status" className={messagePanel}>
          {pagination.total === 0 ? 'No matching repair requests are currently available.' : 'No repair requests are available on this page.'}
        </p>
      )}
      {requests.length > 0 && visibleRequests.length === 0 && (
        <div className={messagePanel}>
          <p>No repair requests match your search on this page.</p>
          <button type="button" className="mt-3 font-semibold text-brand hover:underline" onClick={() => setSearch('')}>Clear search</button>
        </div>
      )}
      {visibleRequests.length > 0 && (
        <div className="space-y-4">
          {visibleRequests.map(request => <RequestCard key={request.id} request={request} />)}
        </div>
      )}

      <nav aria-label="Available jobs pages" className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className={secondaryButton} disabled={page === 1 || !current} onClick={() => goToPage(page - 1)}>Previous</button>
        <span className="text-sm text-muted">
          Page {page}{pagination?.totalPages >= page ? ` of ${Math.min(pagination.totalPages, PROVIDER_REQUEST_MAX_PAGE)}` : ''}
        </span>
        <button
          type="button"
          className={secondaryButton}
          disabled={!pagination || page >= Math.min(pagination.totalPages, PROVIDER_REQUEST_MAX_PAGE)}
          onClick={() => goToPage(page + 1)}
        >
          Next
        </button>
        {pagination && page > 1 && page > pagination.totalPages && (
          <button type="button" className={secondaryButton} onClick={() => goToPage(1)}>First page</button>
        )}
      </nav>
    </div>
  );
}

export default function ProviderRequestsPage() {
  const providerId = useSelector(selectCurrentUser)?.id;
  return providerId ? <ProviderRequestFeed key={providerId} /> : null;
}
