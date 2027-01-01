import { useEffect, useRef, useState } from 'react';
import { acknowledgeMessages, getUnreadMessages } from '../api/messagingApi.js';
import { subscribeCaseUpdates } from '../services/caseUpdates.js';

// The header and the inbox share one account-scoped REST snapshot.
const sessions = new Map();
function inboxKey(userId, provider) {
  return (provider ? 'provider:' : 'customer:') + userId;
}

function watchInbox(userId, listener, provider) {
  const key = inboxKey(userId, provider);
  let session = sessions.get(key);
  if (!session) {
    const listeners = new Set();
    let controller;
    function publish(result) {
      session.result = result;
      listeners.forEach(fn => fn(result));
    }
    function refresh() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      getUnreadMessages(signal, provider).then(data => {
        if (!signal.aborted) publish({ userId, provider, total: data.unreadCount,
          counts: new Map(data.conversations.map(row => [row.conversationId, row.count])) });
      }).catch(() => {
        if (!signal.aborted) publish(null);
      });
    }
    const unsubscribe = subscribeCaseUpdates(userId, refresh, 'messages');
    session = { listeners, refresh, result: null, stop() {
      controller.abort();
      unsubscribe();
      sessions.delete(key);
    } };
    sessions.set(key, session);
    refresh();
  }
  session.listeners.add(listener);
  listener(session.result);
  return () => {
    session.listeners.delete(listener);
    if (!session.listeners.size) session.stop();
  };
}

export function useMessageUnread(userId, provider = false) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (userId) return watchInbox(userId, setResult, provider);
  }, [userId, provider]);
  return userId && result?.userId === userId && result.provider === provider ? result : null;
}

// Only acknowledge incoming rows actually exposed in a focused, visible log.
export function useVisibleReads(log, userId, conversationId, messages, enabled, provider = false) {
  const seen = useRef(new Set());
  useEffect(() => {
    seen.current = new Set();
  }, [conversationId]);
  useEffect(() => {
    if (!enabled || !log.current || !conversationId) return;
    const controller = new AbortController();
    const visible = new Set();
    const acknowledged = seen.current;
    let timer, pending = false;
    const focused = () => document.visibilityState === 'visible' && document.hasFocus();
    const schedule = (delay = 250) => {
      if (!pending && focused() && visible.size && !timer) timer = setTimeout(send, delay);
    };
    async function send() {
      timer = null;
      if (!focused() || !visible.size || controller.signal.aborted) return;
      const ids = [...visible].slice(0, 100);
      pending = true;
      try {
        await acknowledgeMessages(conversationId, ids, controller.signal, provider);
        if (controller.signal.aborted) return;
        ids.forEach(id => { acknowledged.add(id); visible.delete(id); });
        sessions.get(inboxKey(userId, provider))?.refresh();
        pending = false;
        schedule();
      } catch {
        pending = false;
        if (!controller.signal.aborted) schedule(5000);
      }
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = messages[entry.target.dataset.incoming]?.id;
        if (!id || acknowledged.has(id)) continue;
        if (entry.isIntersecting && entry.intersectionRect.height > 0) visible.add(id);
        else visible.delete(id);
      }
      schedule();
    });
    log.current.querySelectorAll('[data-incoming]').forEach(node => observer.observe(node));
    const resume = () => schedule();
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      controller.abort();
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [userId, conversationId, enabled, log, messages, provider]);
}
