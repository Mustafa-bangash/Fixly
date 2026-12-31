import CustomerBack from '../../components/common/CustomerBack.jsx';
import { caseBase, casePath } from '../../utils/caseDashboard.js';
import { useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { complaintUuid } from '../../utils/complaints.js';
import { ROUTES } from '../../utils/routes.js';
import ComplaintForm from '../../components/complaints/ComplaintForm.jsx';
import { selectCurrentUser } from '../../store/authSlice.js';
export default function ComplaintSubmissionPage() {
  const user = useSelector(selectCurrentUser);
  const navigate = useNavigate();
  const { state } = useLocation();
  const dirty = useRef(false);
  const role = user?.role === 'PROVIDER' ? 'provider' : 'customer';
  const [search, setSearch] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const id = search.get('id');
  const type = search.get('type');
  let destination = { pathname: caseBase(role), search: state?.caseSearch };
  let label = 'Complaints & Disputes';
  if (type === 'BOOKING' && complaintUuid(id)) {
    destination = `${ROUTES.customerBookings}/${id}${state?.tracking ? '/tracking' : ''}`;
    label = state?.tracking ? 'service tracking' : 'booking details';
    if (state?.fromBookingList) {
      destination = ROUTES.customerBookings;
      label = 'My Bookings';
    }
  } else if (type === 'BID') {
    destination = state?.requestId ? `${ROUTES.requests}?request=${encodeURIComponent(state.requestId)}` : ROUTES.requests;
    label = state?.requestId ? 'offers' : 'My Requests';
  } else if (type === 'CONVERSATION') {
    destination = ROUTES.messages;
    label = 'messages';
  }
  return <div className="mx-auto max-w-3xl space-y-5 px-1 py-4">
    {role === 'customer'
      ? <CustomerBack to={destination} state={state} onClick={event => {
        if (dirty.current && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
            !window.confirm('Leave this complaint? Unsaved changes will be lost.')) event.preventDefault();
      }}>Back to {label}</CustomerBack>
      : <Link to={caseBase(role)} className="text-sm font-semibold text-brand underline">Complaints &amp; Disputes</Link>}
    <header><h1 className="text-2xl font-bold text-navy sm:text-3xl">Submit a complaint</h1>
      <p className="mt-2 text-sm text-muted">Report a concern about a marketplace interaction or the Fixly platform.</p></header>
    <section className="min-w-0 rounded-xl border border-line bg-white p-4 shadow-2xs sm:p-6">
      <ComplaintForm dirtyRef={dirty} role={role} key={`${user?.id}:${search.toString()}:${attempt}`} userId={user?.id} initialType={search.get('type') ?? 'PLATFORM'} initialId={search.get('id') ?? ''}
        onView={id => navigate(casePath(role, 'COMPLAINT', id), { state: role === 'customer' ? { caseSearch: state?.caseSearch } : undefined })}
        onNew={() => { setSearch({}, { replace: true }); setAttempt(v => v + 1); }} />
    </section>
  </div>;
}
