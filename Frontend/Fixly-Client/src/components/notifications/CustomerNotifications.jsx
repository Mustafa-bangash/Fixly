import { getLifecycleAlerts, readLifecycleAlert, readAllAlerts } from '../../api/customerAlertApi.js';
import { lifecyclePath, lifecycleSummary } from '../../utils/lifecycleAlerts.js';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getCaseNotifications, markCaseNotificationRead } from '../../api/caseNotificationApi.js';
import { getEmergencyNotifications, getEmergencyNotification, readEmergencyNotification } from '../../api/emergencyNotificationApi.js';
import { getMaintenanceNotifications, maintenanceAction } from '../../api/maintenanceApi.js';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import { casePath, caseSourceLabels } from '../../utils/caseDashboard.js';
import { caseNotificationLabels } from '../../utils/caseNotifications.js';
import { emergencyNotificationLabels, emergencyNotificationPath } from '../../utils/emergencyNotifications.js';
import { maintenanceLabels, maintenanceRequestPath } from '../../utils/maintenanceNotifications.js';
import { ROUTES } from '../../utils/routes.js';

const pageSize = 10;
const sources = {
  lifecycle: getLifecycleAlerts,
  emergency: getEmergencyNotifications,
  maintenance: (page, signal) => getMaintenanceNotifications(page, signal),
  case: (page, signal, state) => getCaseNotifications({ page, limit: pageSize, state }, signal),
};
const icons = {
  offer: 'M3 4h10l8 8-9 9-9-9ZM8 8h.1',
  travel: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  payment: 'M2 5h20v14H2ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  calendar: 'M3 5h18v16H3ZM3 10h18M8 3v4m8-4v4',
  warranty: 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6',
  emergency: 'M12 3 2 21h20L12 3Zm0 6v5m0 3v.5',
  maintenance: 'M21 7a6 6 0 0 1-8 7L6 21a2 2 0 0 1-3-3l7-7a6 6 0 0 1 7-8l-4 4 4 4Z',
  case: 'M5 3h10l4 4v14H5ZM9 11h6m-6 5h4',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  close: 'm6 6 12 12M6 18 18 6',
};
function icon(name) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

// Each API is newest-first. Fetch enough matching rows from each source
// before taking the requested window of the combined timeline.
async function loadSource(type, pages, unreadOnly, signal) {
  const load = sources[type];
  // Maintenance supports active/dismissed only, so filter those rows locally.
  const state = unreadOnly ? 'UNREAD' : 'ALL';
  const first = await load(1, signal, state);
  const total = unreadOnly ? first.unreadCount : first.pagination.total;
  const target = Math.min(total, pages * pageSize);
  const unique = new Map();
  let result = first;
  for (let page = 1; page <= first.pagination.totalPages; page++) {
    if (page > 1) result = await load(page, signal, state);
    for (const item of result.notifications) {
      if (!unreadOnly || !item.isRead) unique.set(item.id, { ...item, type });
    }
    if (unique.size >= target) break;
  }
  return { items: [...unique.values()], unread: first.unreadCount, total };
}

function summary(item) {
  if (item.type === 'lifecycle') return lifecycleSummary(item.eventKind);
  if (item.paymentConcern) return [caseNotificationLabels[item.eventKind], 'Payment disagreement', 'payment'];
  if (item.source === 'COMPLAINT' && item.eventKind === 'DISMISSED') return ['Complaint closed', 'View your case details.'];
  if (item.type === 'case') return [caseNotificationLabels[item.eventKind], caseSourceLabels[item.source]];
  if (item.type === 'maintenance') return [maintenanceLabels[item.kind],
    (item.phase === 'FOLLOW_UP' ? 'Follow-up · ' : '') + (item.service?.name || item.category.name)];
  return [emergencyNotificationLabels[item.eventKind], [item.category, item.message].filter(Boolean).join(' · ')];
}

const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const control = 'grid size-9 place-items-center rounded-lg hover:bg-page disabled:opacity-50';

export default function CustomerNotifications({ userId }) {
  const [open, setOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pages, setPages] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const root = useRef(null), trigger = useRef(null), action = useRef(null);
  const navigate = useNavigate();
  useCaseUpdates(userId, setAttempt);
  useEffect(() => () => action.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all(Object.keys(sources).map(type => loadSource(type, pages, unreadOnly, signal))).then(groups => {
      if (signal.aborted) return;
      setData({
        items: groups.flatMap(group => group.items)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .slice(0, pages * pageSize),
        unreadOnly,
        unread: groups.reduce((sum, group) => sum + group.unread, 0),
        total: groups.reduce((sum, group) => sum + group.total, 0),
        pages,
      });
      setError(false);
    }).catch(() => { if (!signal.aborted) setError(true); });
    return () => controller.abort();
  }, [userId, pages, unreadOnly, attempt]);

  function close() {
    setOpen(false);
    setUnreadOnly(false);
    setPages(1);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    function dismiss(event) {
      if (event.key === 'Escape') close();
      else if (event.type !== 'keydown' && !root.current?.contains(event.target)) {
        setOpen(false);
        setUnreadOnly(false);
        setPages(1);
      }
    }
    const events = ['keydown', 'pointerdown', 'focusin'];
    events.forEach(name => document.addEventListener(name, dismiss));
    return () => events.forEach(name => document.removeEventListener(name, dismiss));
  }, [open]);

  function refresh() {
    setFeedback('');
    setError(false);
    setAttempt(n => n + 1);
  }
  async function act(item, mode) {
    if (action.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    action.current = controller;
    setBusy(true);
    setFeedback('');
    try {
      let path;
      if (mode === 'all') {
        await readAllAlerts(signal);
        setPages(1);
      } else if (item.type === 'lifecycle') {
        if (!item.isRead) await readLifecycleAlert(item.id, signal);
        path = lifecyclePath(item);
      } else if (item.type === 'case') {
        if (!item.isRead) await markCaseNotificationRead(item.id, signal);
        path = casePath('customer', item.source, item.caseId);
      } else if (item.type === 'maintenance') {
        await maintenanceAction(item.id, mode === 'dismiss' ? 'dismiss' : 'read', signal);
        path = maintenanceRequestPath(item);
      } else {
        if (!item.isRead) await readEmergencyNotification(item.id, signal);
        if (mode === 'open') {
          const { notification } = await getEmergencyNotification(item.id, signal);
          path = emergencyNotificationPath(notification, 'customer');
          if (!signal.aborted && !path) setFeedback(notification.message || 'This update is no longer available.');
        }
      }
      if (!signal.aborted && mode === 'open' && path) {
        close();
        navigate(path, item.warrantyPage ? { state: { warranties: {
          page: item.warrantyPage, historyPage: 1, bookingId: item.bookingId,
        } } } : undefined);
      }
    } catch {
      if (!signal.aborted) setFeedback('Unable to update notification. Please try again.');
    } finally {
      if (!signal.aborted) {
        action.current = null;
        setBusy(false);
        setAttempt(n => n + 1);
      }
    }
  }

  const rows = data?.items || [];
  const total = data?.total;
  return <div ref={root} className="relative text-sm text-navy">
    <button ref={trigger} type="button" aria-expanded={open} onClick={() => {
      if (open) return close();
      setOpen(true); setUnreadOnly(false); refresh();
    }} className="flex items-center gap-1.5 rounded-lg border border-line px-3 hover:bg-page aria-expanded:bg-page">
      Alerts
      {!error && data?.unread > 0 && <span aria-label={data.unread + ' unread notifications'} className="min-w-5 rounded-full bg-brand px-1.5 text-xs leading-5 text-white">{data.unread}</span>}
    </button>
    {open && <section role="region" aria-label="Customer notifications"
      className="absolute right-0 z-30 mt-2 flex max-h-[min(75dvh,calc(100dvh-6rem))] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-lg max-lg:fixed max-lg:right-4 max-lg:top-16 [&_button:focus-visible]:-outline-offset-2">
      <div className="flex shrink-0 items-center px-3 pt-2">
        <h2 className="mr-auto pl-1 text-base font-bold">Notifications</h2>
        <button type="button" className={control} aria-label="Refresh notifications" onClick={refresh}>{icon('refresh')}</button>
        <button type="button" className={control} aria-label="Close notifications" onClick={close}>{icon('close')}</button>
      </div>
      <div className="flex shrink-0 gap-1 border-b border-line px-3 py-2">
        {['All', 'Unread'].map((label, i) => <button key={label} type="button" aria-pressed={unreadOnly === Boolean(i)}
          onClick={() => {
            if (unreadOnly !== Boolean(i)) { setPages(1); setUnreadOnly(Boolean(i)); refresh(); }
          }} className="rounded-lg px-3 py-1.5 font-semibold text-muted aria-pressed:bg-navy-light aria-pressed:text-navy">{label}</button>)}
        {!error && data?.unread > 0 && <button type="button" disabled={busy} onClick={() => act(null, 'all')}
          className="ml-auto text-xs font-semibold text-brand hover:underline disabled:opacity-50">Mark all as read</button>}
      </div>
      <div key={String(unreadOnly)} role="group" aria-label="Notification list" tabIndex={0} className="min-h-0 focus-visible:-outline-offset-2 divide-y divide-line overflow-y-auto overscroll-contain [overflow-wrap:anywhere]">
        {feedback && <p role="status" className="p-3">{feedback}</p>}
        {error ? <p className="p-4 text-danger" role="alert">Unable to load notifications. Please refresh.</p>
          : data?.unreadOnly !== unreadOnly ? <p role="status" className="p-4">Loading notifications…</p>
          : total === 0 ? <p role="status" className="py-9 text-center font-medium">You're all caught up.</p>
          : <>
            {rows.map(item => {
              const [title, description, symbol] = summary(item);
              return <article key={item.type + item.id} className={item.isRead ? 'bg-white' : 'bg-page'}>
                <button type="button" disabled={busy} onClick={() => act(item, 'open')} className="flex w-full items-start gap-3 px-4 pt-3 pb-2 text-left hover:bg-navy-light">
                  <span className={'mt-0.5 shrink-0 ' + (item.type === 'emergency' ? 'text-danger' : 'text-muted')}>{icon(symbol || item.type)}</span>
                  <span className="min-w-0 flex-1">
                    <span className={item.isRead ? 'font-medium text-ink' : 'font-bold'}>{title}</span>
                    <span className="mt-0.5 block text-muted">{description}</span>
                    <time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString()} className="mt-1 block text-xs text-muted">{date.format(new Date(item.createdAt))}</time>
                  </span>
                  {!item.isRead && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand"><span className="sr-only">Unread</span></span>}
                </button>
                <div className="flex gap-4 pl-[46px] text-xs font-semibold [&_button]:min-h-8 [&_button:hover]:underline">
                  {!item.isRead && <button disabled={busy} type="button" onClick={() => act(item, 'read')}>Mark read</button>}
                  {item.type === 'maintenance' && <button disabled={busy} type="button" onClick={() => act(item, 'dismiss')}>Dismiss</button>}
                </div>
              </article>;
            })}
            {rows.length < total && <button type="button" disabled={data.pages !== pages} onClick={() => setPages(n => n + 1)} className="w-full p-3 font-semibold">{data.pages !== pages ? 'Loading…' : 'Load more notifications'}</button>}
          </>}
      </div>
      <div className="flex shrink-0 justify-center border-t border-line px-4 py-3 text-xs font-semibold underline underline-offset-4">
        <Link to={ROUTES.profile + '?tab=notifications'} onClick={close}>Notification preferences</Link>
      </div>
    </section>}
  </div>;
}
