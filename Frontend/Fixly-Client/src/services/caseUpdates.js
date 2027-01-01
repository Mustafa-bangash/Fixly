import { io } from 'socket.io-client';
import api from '../api/axiosInstance.js';
let current = null;
export function subscribeCaseUpdates(userId, callback, channel = 'alerts') {
  if (!userId) return () => {};
  if (current?.userId !== userId) {
    current?.stop();
    const callbacks = new Map();
    const pending = new Set();
    const origin = new URL(api.defaults.baseURL, window.location.origin).origin;
    const socket = io(`${origin}/case-updates`, { withCredentials: true, autoConnect: false, forceNew: true });
    let stopped = false, scheduled;
    const refresh = topic => {
      pending.add(topic);
      if (stopped || scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = null;
        if (!stopped) callbacks.forEach((topic, fn) => {
          if (pending.has(undefined) || pending.has(topic)) fn();
        });
        pending.clear();
      }, 80);
    };
    const foreground = () => { if (document.visibilityState === 'visible') { if (!socket.connected) socket.connect(); refresh(); } };
    const pageshow = event => { if (event.persisted) foreground(); };
    const poll = setInterval(foreground, 15000);
    document.addEventListener('visibilitychange', foreground);
    window.addEventListener('online', foreground); window.addEventListener('focus', foreground); window.addEventListener('pageshow', pageshow);
    const entry = { userId, callbacks, stop() {
      stopped = true; clearTimeout(scheduled); clearInterval(poll); callbacks.clear();
      document.removeEventListener('visibilitychange', foreground);
      window.removeEventListener('online', foreground); window.removeEventListener('focus', foreground); window.removeEventListener('pageshow', pageshow);
      socket.removeAllListeners(); socket.disconnect(); if (current === entry) current = null;
    } };
    current = entry;
    socket.on('cases:ready', () => refresh())
      .on('cases:changed', () => refresh('alerts'))
      .on('emergencies:changed', () => refresh('alerts'))
      .on('alerts:changed', () => refresh('alerts'))
      .on('messages:changed', () => refresh('messages')).connect();
  }
  const entry = current;
  entry.callbacks.set(callback, channel);
  return () => { entry.callbacks.delete(callback); if (!entry.callbacks.size) entry.stop(); };
}
