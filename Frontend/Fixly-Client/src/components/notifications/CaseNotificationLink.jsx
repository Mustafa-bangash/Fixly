import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getCaseNotifications } from '../../api/caseNotificationApi.js';
import { useCaseUpdates } from '../../hooks/useCaseUpdates.js';
import { notificationPath } from '../../utils/caseNotifications.js';
export default function CaseNotificationLink({ userId, role }) {
  const [attempt, setAttempt] = useState(0), [result, setResult] = useState(null);
  useCaseUpdates(userId, setAttempt);
  useEffect(() => {
    const controller = new AbortController();
    getCaseNotifications({ state: 'UNREAD', limit: 1 }, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ userId, count: data.unreadCount });
    }).catch(() => { if (!controller.signal.aborted) setResult(null); });
    return () => controller.abort();
  }, [userId, attempt]);
  const count = result?.userId === userId && Number.isInteger(result.count) ? result.count : null;
  return <Link to={notificationPath(role)} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-brand hover:bg-page" aria-label={count === null ? 'Case notifications' : `Case notifications, ${count} unread`}>
    Case notifications {count > 0 && <span className="rounded-full bg-brand px-2 py-0.5 text-xs text-white">{count > 99 ? '99+' : count}</span>}
  </Link>;
}
