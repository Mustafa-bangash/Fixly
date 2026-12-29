import { caseBase, casePath } from '../../utils/caseDashboard.js';
import { useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import ComplaintForm from '../../components/complaints/ComplaintForm.jsx';
import { selectCurrentUser } from '../../store/authSlice.js';
export default function ComplaintSubmissionPage() {
  const user = useSelector(selectCurrentUser);
  const navigate = useNavigate();
  const role = user?.role === 'PROVIDER' ? 'provider' : 'customer';
  const [search, setSearch] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  return <div className="mx-auto max-w-3xl space-y-5 px-1 py-4">
    <Link to={caseBase(role)} className="text-sm font-semibold text-brand underline">Complaints &amp; Disputes</Link>
    <header><h1 className="text-2xl font-bold text-navy sm:text-3xl">Submit a complaint</h1>
      <p className="mt-2 text-sm text-muted">Report a concern about a marketplace interaction or the Fixly platform.</p></header>
    <section className="min-w-0 rounded-xl border border-line bg-white p-4 shadow-2xs sm:p-6">
      <ComplaintForm role={role} key={`${user?.id}:${search.toString()}:${attempt}`} userId={user?.id} initialType={search.get('type') ?? 'PLATFORM'} initialId={search.get('id') ?? ''}
        onView={id => navigate(casePath(role, 'COMPLAINT', id))}
        onNew={() => { setSearch({}, { replace: true }); setAttempt(v => v + 1); }} />
    </section>
  </div>;
}
