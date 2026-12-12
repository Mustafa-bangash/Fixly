import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getMaintenanceNotifications, maintenanceAction } from '../../api/maintenanceApi.js';
import { ROUTES } from '../../utils/routes.js';
import { maintenanceLabels, maintenanceRequestPath } from '../../utils/maintenanceNotifications.js';
import { getCaseNotifications } from '../../api/caseNotificationApi.js';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import CaseNotificationLink from './CaseNotificationLink.jsx';

export default function CustomerAlerts({ userId }) {
  const [open, setOpen] = useState(false), [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0), [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const root = useRef(null), trigger = useRef(null);
  const navigate = useNavigate();
  useCaseUpdates(userId, setAttempt);
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getMaintenanceNotifications(page, controller.signal), getCaseNotifications({ state: 'UNREAD', limit: 1 }, controller.signal)]).then(([data, cases]) => {
      if (!controller.signal.aborted) { setResult({ ...data, caseUnreadCount: cases.unreadCount }); setLoading(false); setError(''); }
    }).catch(() => { if (!controller.signal.aborted) { setLoading(false); setError('Unable to load reminders. Please refresh.'); } });
    return () => controller.abort();
  }, [page, attempt, userId]);
  useEffect(() => {
    if (!open) return;
    const close = event => {
      if (event.type === 'keydown' && event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
      else if (event.type === 'pointerdown' && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', close); document.addEventListener('pointerdown', close);
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('pointerdown', close); };
  }, [open]);
  function refresh(nextPage = page) { setLoading(true); setError(''); setPage(nextPage); setAttempt(n => n + 1); }
  async function act(item, action, request = false) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await maintenanceAction(item.id, action);
      refresh(action === 'dismiss' ? 1 : page);
      if (request) { setOpen(false); navigate(maintenanceRequestPath(item)); }
    } catch { setError('Unable to update reminder. Please retry.'); }
    finally { setBusy(false); }
  }
  return <div ref={root} className="relative">
    <button ref={trigger} type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) refresh(1); }} className="min-h-10 rounded-lg border border-line px-3 py-2 text-sm">
      Alerts {result && !error && <span aria-label={(result.unreadCount + result.caseUnreadCount) + ' unread notifications'}>({result.unreadCount + result.caseUnreadCount})</span>}
    </button>
    {open && <div role="region" aria-label="Customer notifications" className="absolute right-0 z-30 mt-2 max-h-[75vh] w-[min(22rem,calc(100vw-2rem))] space-y-3 overflow-y-auto rounded-xl border border-line bg-white p-4 shadow-lg">
      <div className="flex justify-between"><strong>Notifications</strong><button type="button" onClick={() => { setOpen(false); trigger.current?.focus(); }} aria-label="Close notifications">✕</button></div>
      <CaseNotificationLink userId={userId} role="customer" />
      <p className="text-xs text-muted">Account and booking updates remain in your existing account and request views.</p>
      <button type="button" disabled={loading || busy} onClick={() => refresh()}>Refresh reminders</button>
      {loading && <p role="status">Loading reminders…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && result && <>
        {!result.notifications.length && <p>No maintenance notifications.</p>}
        {result.notifications.map(item => <article key={item.id} className="space-y-2 rounded-lg border border-line p-3 text-sm">
          <p className="font-semibold">{maintenanceLabels[item.kind]}{!item.isRead && ' · Unread'}</p>
          <p>{item.service?.name || item.category.name}</p>
          <p className="text-xs">{item.phase === 'FOLLOW_UP' ? 'Follow-up · ' : ''}{new Date(item.createdAt).toLocaleDateString()}</p>
          <div className="flex flex-wrap gap-3">
            <button disabled={busy} onClick={() => act(item, 'read', true)} className="font-semibold text-brand">Open request form</button>
            {!item.isRead && <button disabled={busy} onClick={() => act(item, 'read')}>Mark read</button>}
            <button disabled={busy} onClick={() => act(item, 'dismiss')}>Dismiss</button>
          </div>
        </article>)}
        {result.pagination.totalPages > 1 && <div className="flex items-center justify-between">
          <button disabled={page <= 1 || busy} onClick={() => refresh(page - 1)}>Previous</button>
          <span>Page {page} of {result.pagination.totalPages}</span>
          <button disabled={page >= result.pagination.totalPages || busy} onClick={() => refresh(page + 1)}>Next</button>
        </div>}
      </>}
      <Link to={ROUTES.profile} onClick={() => setOpen(false)}>Notification preferences in your profile</Link>
    </div>}
  </div>;
}
