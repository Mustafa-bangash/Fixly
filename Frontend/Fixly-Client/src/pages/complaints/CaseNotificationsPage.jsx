import CustomerBack from '../../components/common/CustomerBack.jsx';
import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link, useLocation } from 'react-router-dom';
import { selectCurrentUser } from '../../store/authSlice.js';
import { getCaseNotifications, markCaseNotificationRead } from '../../api/caseNotificationApi.js';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import { caseBase, caseDate, casePath, caseSourceLabels } from '../../utils/caseDashboard.js';
import { caseNotificationLabels } from '../../utils/caseNotifications.js';
const button = 'min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-brand disabled:opacity-50';
export function CaseNotifications({ role, userId }) {
  const location = useLocation();
  const saved = role === 'customer' ? location.state?.caseNotifications : null;
  const [state, setState] = useState(saved?.state ?? 'ALL'), [page, setPage] = useState(saved?.page ?? 1), [attempt, setAttempt] = useState(0), [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const inFlight = useRef(false), lifetime = useRef(null);
  const key = `${userId}:${state}:${page}:${attempt}`;
  useCaseUpdates(userId, setAttempt);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    getCaseNotifications({ state, page, limit: 20 }, controller.signal).then(data => {
      if (!Array.isArray(data.notifications) || !data.pagination) throw new Error('Invalid notifications');
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(() => { if (!controller.signal.aborted) setResult({ key, error: true }); });
    return () => controller.abort();
  }, [key, state, page]);
  async function markRead(id) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    const signal = lifetime.current.signal;
    try { await markCaseNotificationRead(id, signal); if (!signal.aborted) setAttempt(v => v + 1); }
    catch { if (!signal.aborted) setError('Unable to confirm read status. Retry or refresh; repeating this action is safe.'); }
    finally { inFlight.current = false; if (!signal.aborted) setBusy(false); }
  }
  const current = result?.key === key ? result : null;
  return <div className="mx-auto max-w-3xl space-y-5">
    {role === 'customer' && <CustomerBack to={caseBase(role)}>Back to Complaints &amp; Disputes</CustomerBack>}
    <header><h1 className="text-2xl font-bold text-navy">Case notifications</h1><p className="mt-2 text-sm text-muted">Private case updates. Descriptions and evidence are available only inside authorized case details.</p></header>
    {role === 'provider' && <Link to={caseBase(role)} className="text-sm font-semibold text-brand underline">Complaints &amp; Disputes</Link>}
    <div className="flex flex-wrap items-end gap-3"><label className="text-sm font-semibold">Read status<select className="mt-1 block rounded-lg border border-line bg-white p-2" value={state} onChange={e => { setState(e.target.value); setPage(1); }}><option value="ALL">All notifications</option><option value="UNREAD">Unread</option><option value="READ">Read</option></select></label><button type="button" className={button} onClick={() => setAttempt(v => v + 1)}>Refresh notifications</button></div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {!current ? <p role="status">Loading notifications…</p> : current.error ? <div role="alert"><p>Unable to load notifications.</p><button type="button" className={button} onClick={() => setAttempt(v => v + 1)}>Retry loading notifications</button></div> : <>
      <p role="status" className="text-sm">{current.data.unreadCount} unread case notifications</p>
      {!current.data.notifications.length && <p className="rounded-xl border border-line bg-white p-5">No notifications match this filter.</p>}
      <ul className="space-y-3">{current.data.notifications.map(n => <li key={n.id} className="space-y-2 rounded-xl border border-line bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-navy">{caseNotificationLabels[n.eventKind] ?? 'Case update'}</h2><span className="text-xs font-semibold">{n.isRead ? 'Read' : 'Unread'}</span></div>
        <p className="text-sm text-muted">{caseSourceLabels[n.source]} · {caseDate(n.createdAt)} (Pakistan time)</p>
        <div className="flex flex-wrap items-center gap-3"><Link state={role === 'customer' ? { caseNotifications: { state, page } } : undefined} to={casePath(role, n.source, n.caseId)} className="inline-flex min-h-10 items-center text-sm font-semibold text-brand underline">View case</Link>{!n.isRead && <button type="button" className={button} disabled={busy} onClick={() => markRead(n.id)}>{busy ? 'Saving…' : 'Mark as read'}</button>}</div>
      </li>)}</ul>
      <nav aria-label="Notification pagination" className="flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={page === 1} onClick={() => setPage(v => v - 1)}>Previous</button><span className="text-sm">Page {page} of {Math.max(1, current.data.pagination.totalPages)}</span><button type="button" className={button} disabled={page >= current.data.pagination.totalPages} onClick={() => setPage(v => v + 1)}>Next</button></nav>
    </>}
  </div>;
}
export default function CaseNotificationsPage({ role = 'customer' }) {
  const user = useSelector(selectCurrentUser);
  return <CaseNotifications key={`${user?.id}:${role}`} userId={user?.id} role={role} />;
}
