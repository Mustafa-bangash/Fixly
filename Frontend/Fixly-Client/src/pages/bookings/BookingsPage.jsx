import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useParams } from 'react-router-dom';
import { bookingStatuses, getBooking, listBookings, startBooking } from '../../api/bookingApi.js';
import { isProviderRequestId, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { formatDecimalPrice, requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';
import { savedServicePoint } from '../../utils/serviceLocation.js';
import ServiceMap from '../../components/location/ServiceMap.jsx';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs';
const link = 'text-sm font-semibold text-brand hover:underline';
const button = 'min-h-10 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50';

function BookingFacts({ booking }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="font-semibold text-navy">Agreed price</dt><dd className="wrap-break-word">PKR {formatDecimalPrice(booking.agreedPrice)}</dd></div>
      <div><dt className="font-semibold text-navy">Booking status</dt><dd>{bookingStatuses[booking.status]}</dd></div>
      <div><dt className="font-semibold text-navy">Confirmed on</dt><dd>{requestDate(booking.confirmedAt)}</dd></div>
      {booking.request.serviceArea && <div><dt className="font-semibold text-navy">Service area</dt><dd>{booking.request.serviceArea}</dd></div>}
    </dl>
  );
}

function StartJobAction({ booking, onStart, onFailure }) {
  const dialog = useRef(null);
  const inFlight = useRef(null);
  const [pending, setPending] = useState(false);

  useEffect(() => () => inFlight.current?.abort(), []);

  async function confirmStart() {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setPending(true);
    try {
      const started = await startBooking(booking.id, booking.requestId, controller.signal);
      if (!controller.signal.aborted) {
        dialog.current?.close();
        onStart(started);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      dialog.current?.close();
      onFailure(error.response?.status);
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <section className="border-t border-line pt-4">
      <button type="button" className="min-h-10 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white"
        onClick={() => dialog.current?.showModal()}>Start Job</button>
      <dialog ref={dialog} aria-labelledby="start-job-title"
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-white p-5 text-ink backdrop:bg-black/50"
        onCancel={event => { if (inFlight.current) event.preventDefault(); }}>
        <h3 id="start-job-title" className="text-lg font-bold text-navy">Start this job?</h3>
        <p className="mt-2 text-sm">The booking will move to In progress and record the start time.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2" aria-busy={pending}>
          <button type="button" className={button} disabled={pending} onClick={() => dialog.current?.close()}>Go Back</button>
          <button type="button" className={button} disabled={pending} onClick={confirmStart}>
            {pending ? 'Starting…' : 'Confirm Start'}
          </button>
        </div>
      </dialog>
    </section>
  );
}

function BookingDetails({ booking, role, onStart, onFailure }) {
  const { request, acceptedBid } = booking;
  const isCustomer = role === 'customer';
  return (
    <article className={`${panel} space-y-5`}>
      <div>
        <h2 className="wrap-break-word text-xl font-bold text-navy">{request.category.name}</h2>
        <p className="mt-2 whitespace-pre-wrap wrap-break-word text-sm">{request.description}</p>
      </div>
      <BookingFacts booking={booking} />
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold text-navy">{isCustomer ? 'Selected provider' : 'Customer'}</dt><dd>{isCustomer ? booking.provider.fullName : booking.customer.fullName}</dd></div>
        {booking.startedAt && <div><dt className="font-semibold text-navy">Started on</dt><dd>{requestDate(booking.startedAt)}</dd></div>}
        {booking.completedAt && <div><dt className="font-semibold text-navy">Completed on</dt><dd>{requestDate(booking.completedAt)}</dd></div>}
      </dl>
      <ServiceDestination request={request} />
      <section className="border-t border-line pt-4 text-sm">
        <h3 className="font-semibold text-navy">Accepted offer</h3>
        <p className="mt-1">Submitted on {requestDate(acceptedBid.createdAt)}</p>
        {Number.isSafeInteger(acceptedBid.etaMinutes) && <p>Quoted ETA: {acceptedBid.etaMinutes} minutes</p>}
        {acceptedBid.note && <p className="mt-2 whitespace-pre-wrap wrap-break-word">{acceptedBid.note}</p>}
      </section>
      {!isCustomer && booking.status === 'CONFIRMED' && request.status === 'CONFIRMED' &&
        booking.startedAt === null && booking.completedAt === null && (
          <StartJobAction booking={booking} onStart={onStart} onFailure={onFailure} />
      )}
    </article>
  );
}

function ServiceDestination({ request }) {
  const [showMap, setShowMap] = useState(false);
  const point = savedServicePoint(request);
  if (!request.detailedAddress && !request.landmark && !point) return null;
  return (
    <section className="space-y-2 border-t border-line pt-4 text-sm">
      <h3 className="font-semibold text-navy">Service destination</h3>
      {request.detailedAddress && <p className="whitespace-pre-wrap wrap-break-word">{request.detailedAddress}</p>}
      {request.landmark && <p className="wrap-break-word">Landmark: {request.landmark}</p>}
      {point && !showMap && <button type="button" className={button} onClick={() => setShowMap(true)}>Show service location on map</button>}
      {point && showMap && <ServiceMap serviceArea={request.serviceArea} point={point} />}
    </section>
  );
}

function BookingList({ data, status, detailRoute, setPage }) {
  const { bookings, pagination } = data;
  const { page, totalPages, total } = pagination;
  const lastPage = Math.min(totalPages, PROVIDER_REQUEST_MAX_PAGE);
  if (!total) return <p role="status" className={panel}>{status ? 'No bookings match this status.' : 'You have no confirmed bookings yet.'}</p>;
  return (
    <>
      <ul className="space-y-4">
        {bookings.map(booking => (
          <li key={booking.id} className={`${panel} space-y-3`}>
            <h2 className="wrap-break-word text-lg font-bold text-navy">{booking.request.category.name}</h2>
            <BookingFacts booking={booking} />
            <Link className={link} to={generatePath(detailRoute, { bookingId: booking.id })}>View Booking</Link>
          </li>
        ))}
      </ul>
      {!bookings.length && <p role="status">This page is unavailable. Use Previous to return to your bookings.</p>}
      <nav className="flex flex-wrap items-center gap-3" aria-label="Booking pagination">
        <button type="button" className={button} disabled={page === 1} onClick={() => setPage(Math.min(page - 1, lastPage))}>Previous</button>
        <span className="text-sm text-muted">Page {page} of {lastPage}</span>
        <button type="button" className={button} disabled={page >= lastPage} onClick={() => setPage(page + 1)}>Next</button>
      </nav>
    </>
  );
}

function BookingContent({ role, bookingId }) {
  const dispatch = useDispatch();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [startNotice, setStartNotice] = useState(null);
  const detail = bookingId !== undefined;
  const invalid = detail && !isProviderRequestId(bookingId);
  const queryKey = `${page}:${status}:${attempt}`;
  const listRoute = role === 'customer' ? ROUTES.customerBookings : ROUTES.providerBookings;
  const detailRoute = role === 'customer' ? ROUTES.customerBookingDetail : ROUTES.providerBookingDetail;

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    async function load() {
      await Promise.resolve();
      if (controller.signal.aborted) return;
      try {
        const data = detail
          ? await getBooking(role, bookingId, controller.signal)
          : await listBookings(role, { page, status, signal: controller.signal });
        if (!controller.signal.aborted) setResult({ queryKey, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        const httpStatus = error.response?.status;
        setResult(current => refresh > 0 && current?.queryKey === queryKey && current?.data &&
          ![401, 403, 404].includes(httpStatus)
          ? current : { queryKey, failed: true, httpStatus });
        if (httpStatus === 401) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [bookingId, detail, dispatch, invalid, page, queryKey, refresh, role, status]);

  function handleStarted(started) {
    setResult(current => ({ queryKey, data: {
      ...current.data, status: started.status, startedAt: started.startedAt,
      request: { ...current.data.request, status: started.request.status },
    } }));
    setStartNotice({ message: 'Job started.' });
    setRefresh(value => value + 1);
  }

  function handleStartFailure(httpStatus) {
    if ([401, 403, 404].includes(httpStatus)) {
      setStartNotice(null);
      setResult({ queryKey, failed: true, httpStatus });
      if (httpStatus === 401) dispatch(restoreSession());
      return;
    }
    if (httpStatus === 409) {
      setStartNotice({ error: true, message: 'The job could not be started. Check the refreshed booking status.' });
      setAttempt(value => value + 1);
      return;
    }
    setStartNotice({ error: true, message: 'Unable to confirm that the job started. Please try again.' });
  }

  const loading = !invalid && result?.queryKey !== queryKey;
  const unavailable = invalid || (detail && result?.httpStatus === 404);
  const denied = [401, 403].includes(result?.httpStatus);

  return (
    <div className="mx-auto max-w-[960px] space-y-5">
      {detail && <Link className={link} to={listRoute}>← Back to My Bookings</Link>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-navy">{detail ? 'Booking Details' : 'My Bookings'}</h1>
        {!detail && (
          <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-navy">
            Booking status
            <select className={button} value={status} onChange={event => { setPage(1); setStatus(event.target.value); }}>
              <option value="">All statuses</option>
              {Object.entries(bookingStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
      </header>
      {startNotice && !unavailable && !denied && (
        <p role={startNotice.error ? 'alert' : 'status'} className={panel}>{startNotice.message}</p>
      )}
      {loading ? <p role="status" className={panel}>Loading {detail ? 'booking details' : 'your bookings'}…</p>
        : unavailable ? <p role="alert" className={panel}>This booking could not be found or accessed.</p>
          : result.failed ? (
            <div role="alert" className={`${panel} space-y-3`}>
              <p>{denied ? 'Your booking access could not be confirmed.' : 'Unable to load bookings. Please try again.'}</p>
              {!denied && <button type="button" className={button} onClick={() => setAttempt(value => value + 1)}>Retry</button>}
            </div>
          ) : detail ? <BookingDetails booking={result.data} role={role} onStart={handleStarted} onFailure={handleStartFailure} />
            : <BookingList data={result.data} status={status} detailRoute={detailRoute} setPage={setPage} />}
    </div>
  );
}

export default function BookingsPage({ role }) {
  const { bookingId } = useParams();
  const userId = useSelector(selectCurrentUser)?.id;
  return userId && <BookingContent key={`${role}:${userId}:${bookingId ?? ''}`} role={role} bookingId={bookingId} />;
}
