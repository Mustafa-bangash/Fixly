import { getEmergencyNotifications, getEmergencyNotification, readEmergencyNotification } from '../../api/emergencyNotificationApi.js';
import { emergencyNotificationLabels, emergencyNotificationPath } from '../../utils/emergencyNotifications.js';
import { emergencyTypeLabel } from '../../utils/repairRequest.js';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getMaintenanceNotifications, maintenanceAction } from '../../api/maintenanceApi.js';
import { ROUTES } from '../../utils/routes.js';
import { maintenanceLabels, maintenanceRequestPath } from '../../utils/maintenanceNotifications.js';
import { getCaseNotifications } from '../../api/caseNotificationApi.js';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import CaseNotificationLink from './CaseNotificationLink.jsx';

export default function CustomerAlerts({ userId, role = 'customer' }) {
  const [open, setOpen] = useState(false), [page, setPage] = useState(1);
  const [emergencyPage, setEmergencyPage] = useState(1);
  const [feedback, setFeedback] = useState('');
  const [attempt, setAttempt] = useState(0), [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const root = useRef(null), trigger = useRef(null), actionController = useRef(null);
  useEffect(() => () => actionController.current?.abort(), []);
  const navigate = useNavigate();
  useCaseUpdates(userId, setAttempt);
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      role === 'customer' ? getMaintenanceNotifications(page, controller.signal) : Promise.resolve({ notifications: [], unreadCount: 0 }),
      getCaseNotifications({ state: 'UNREAD', limit: 1 }, controller.signal),
      getEmergencyNotifications(emergencyPage, controller.signal),
    ]).then(([data, cases, emergencies]) => {
      if (!controller.signal.aborted) { setResult({ ...data, caseUnreadCount: cases.unreadCount, emergencies }); setLoading(false); setError(''); }
    }).catch(() => { if (!controller.signal.aborted) { setLoading(false); setError('Unable to load notifications. Please refresh.'); } });
    return () => controller.abort();
  }, [page, emergencyPage, attempt, userId, role]);
  useEffect(() => {
    if (!open) return;
    const close = event => {
      if (event.type === 'keydown' && event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
      else if (event.type === 'pointerdown' && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', close); document.addEventListener('pointerdown', close);
    return () => { document.removeEventListener('keydown', close); document.removeEventListener('pointerdown', close); };
  }, [open]);
  function refresh(nextPage = page) { setLoading(true); setError(''); setFeedback(''); setPage(nextPage); setAttempt(n => n + 1); }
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
  async function emergencyAction(item, openTarget = false) {
    if (actionController.current) return;
    const controller = new AbortController();
    actionController.current = controller; setBusy(true); setFeedback(''); setError('');
    try {
      await readEmergencyNotification(item.id, controller.signal);
      const { notification } = await getEmergencyNotification(item.id, controller.signal);
      if (controller.signal.aborted) return;
      refresh();
      const path = emergencyNotificationPath(notification, role);
      if (openTarget && path) { setOpen(false); navigate(path); }
      else if (openTarget) setFeedback(notification.message || 'This emergency update is no longer available.');
    } catch { if (!controller.signal.aborted) setError('Unable to update emergency notification. Please retry.'); }
    finally { if (!controller.signal.aborted) { actionController.current = null; setBusy(false); } }
  }
  const unread = result ? result.unreadCount + result.caseUnreadCount + result.emergencies.unreadCount : 0;
  return <div ref={root} className="relative">
    <button ref={trigger} type="button" aria-expanded={open} onClick={() => { setOpen(!open); if (!open) refresh(1); }} className="min-h-10 rounded-lg border border-line px-3 py-2 text-sm">
      Alerts {result && !error && (role !== 'customer' || unread > 0) && <span aria-label={unread + ' unread notifications'}>({unread})</span>}
    </button>
    {open && <div role="region" aria-label={role === 'provider' ? 'Provider notifications' : 'Customer notifications'} className="absolute right-0 z-30 mt-2 max-h-[75vh] w-[min(22rem,calc(100vw-2rem))] space-y-3 overflow-y-auto rounded-xl border border-line bg-white p-4 shadow-lg">
      <div className="flex justify-between"><strong>Notifications</strong><button type="button" onClick={() => { setOpen(false); trigger.current?.focus(); }} aria-label="Close notifications">✕</button></div>
      <CaseNotificationLink userId={userId} role={role} />
      <p className="text-xs text-muted">Account and booking updates remain in your existing account and request views.</p>
      <button type="button" disabled={loading || busy} onClick={() => refresh()}>Refresh notifications</button>
      {loading && <p role="status">Loading notifications…</p>}
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {!loading && !error && result && <>
        <section aria-label="Emergency notifications" className="space-y-3">
          <h2 className="font-semibold text-danger">Emergency updates</h2>
          {!result.emergencies.notifications.length && <p>No emergency notifications.</p>}
          {result.emergencies.notifications.map(item => <article key={item.id} className="space-y-2 rounded-lg border border-red-200 p-3 text-sm">
            <p className="font-semibold text-danger">{emergencyNotificationLabels[item.eventKind]}{!item.isRead && ' · Unread'}</p>
            <p>{emergencyTypeLabel(item.emergencyType)} · {item.category}</p>
            <p className="text-xs">{item.serviceArea} · {new Date(item.createdAt).toLocaleString()}</p>
            {item.biddingDeadline && <p className="text-xs">Bidding deadline: {new Date(item.biddingDeadline).toLocaleString()}</p>}
            <p className="text-xs">{item.message}</p>
            <div className="flex flex-wrap gap-3">
              <button type="button" disabled={busy} onClick={() => emergencyAction(item, true)} className="font-semibold text-brand">{item.available ? 'Open emergency update' : 'Check status'}</button>
              {!item.isRead && <button type="button" disabled={busy} onClick={() => emergencyAction(item)}>Mark read</button>}
            </div>
          </article>)}
          {result.emergencies.pagination.totalPages > 1 && <nav aria-label="Emergency notification pages" className="flex items-center justify-between">
            <button type="button" disabled={emergencyPage <= 1 || busy} onClick={() => { setLoading(true); setEmergencyPage(n => n - 1); }}>Previous emergencies</button>
            <span>Page {emergencyPage} of {result.emergencies.pagination.totalPages}</span>
            <button type="button" disabled={emergencyPage >= result.emergencies.pagination.totalPages || busy} onClick={() => { setLoading(true); setEmergencyPage(n => n + 1); }}>Next emergencies</button>
          </nav>}
        </section>
        {role === 'customer' && <>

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
      </>}
      {role === 'customer' && <Link to={ROUTES.profile} onClick={() => setOpen(false)}>Notification preferences in your profile</Link>}
    </div>}
  </div>;
}
