import { useEffect } from 'react';
import { io } from 'socket.io-client';
import api from '../api/axiosInstance.js';

export function useBookingJourneyUpdates(bookingId, setRefresh, channel = 'journey') {
  useEffect(() => {
    if (!bookingId) return;
    const origin = new URL(api.defaults.baseURL, window.location.origin).origin;
    const socket = io(`${origin}/booking-location`, { withCredentials: true, autoConnect: false, forceNew: true });
    let active = true;
    const reconcile = () => {
      if (active) setRefresh(value => value + 1);
    };
    const foreground = () => {
      if (document.visibilityState === 'visible') reconcile();
    };
    const restored = event => {
      if (event.persisted) foreground();
    };
    const changed = event => {
      if (event?.bookingId === bookingId) reconcile();
    };
    const subscribe = () => {
      // Reconcile after joining, so a commit racing the initial detail read is also seen.
      socket.timeout(4000).emit(`${channel}:subscribe`, bookingId, reconcile);
    };
    socket.on('connect', subscribe).on(`${channel}:changed`, changed).connect();
    document.addEventListener('visibilitychange', foreground);
    window.addEventListener('online', foreground);
    window.addEventListener('pageshow', restored);
    const poll = setInterval(foreground, 15_000);
    return () => {
      active = false;
      clearInterval(poll);
      document.removeEventListener('visibilitychange', foreground);
      window.removeEventListener('online', foreground);
      window.removeEventListener('pageshow', restored);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [bookingId, setRefresh, channel]);
}
