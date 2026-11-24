import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useParams } from 'react-router-dom';
import { bookingStatuses, getBooking, listBookings } from '../../api/bookingApi.js';
import { isProviderRequestId, PROVIDER_REQUEST_MAX_PAGE } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { formatDecimalPrice, requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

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

function BookingDetails({ booking, role }) {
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
        {isCustomer && request.detailedAddress && <div><dt className="font-semibold text-navy">Service address</dt><dd>{request.detailedAddress}</dd></div>}
        {booking.startedAt && <div><dt className="font-semibold text-navy">Started on</dt><dd>{requestDate(booking.startedAt)}</dd></div>}
        {booking.completedAt && <div><dt className="font-semibold text-navy">Completed on</dt><dd>{requestDate(booking.completedAt)}</dd></div>}
      </dl>
      <section className="border-t border-line pt-4 text-sm">
        <h3 className="font-semibold text-navy">Accepted offer</h3>
        <p className="mt-1">Submitted on {requestDate(acceptedBid.createdAt)}</p>
        {Number.isSafeInteger(acceptedBid.etaMinutes) && <p>Quoted ETA: {acceptedBid.etaMinutes} minutes</p>}
        {acceptedBid.note && <p className="mt-2 whitespace-pre-wrap wrap-break-word">{acceptedBid.note}</p>}
      </section>
    </article>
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
        setResult({ queryKey, failed: true, httpStatus });
        if (httpStatus === 401) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [bookingId, detail, dispatch, invalid, page, queryKey, role, status]);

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
      {loading ? <p role="status" className={panel}>Loading {detail ? 'booking details' : 'your bookings'}…</p>
        : unavailable ? <p role="alert" className={panel}>This booking could not be found or accessed.</p>
          : result.failed ? (
            <div role="alert" className={`${panel} space-y-3`}>
              <p>{denied ? 'Your booking access could not be confirmed.' : 'Unable to load bookings. Please try again.'}</p>
              {!denied && <button type="button" className={button} onClick={() => setAttempt(value => value + 1)}>Retry</button>}
            </div>
          ) : detail ? <BookingDetails booking={result.data} role={role} />
            : <BookingList data={result.data} status={status} detailRoute={detailRoute} setPage={setPage} />}
    </div>
  );
}

export default function BookingsPage({ role }) {
  const { bookingId } = useParams();
  const userId = useSelector(selectCurrentUser)?.id;
  return userId && <BookingContent key={`${role}:${userId}:${bookingId ?? ''}`} role={role} bookingId={bookingId} />;
}
