import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import api from '../api/axiosInstance.js';
import { changeSharing, locationSnapshot, publishPosition, revokeOnPageExit, roadRoute } from '../api/liveLocationApi.js';
import { validServiceCoordinates } from '../utils/serviceLocation.js';
import { clearLocationRecovery, locationLogoutEvent, readLocationRecovery, saveLocationRecovery } from '../utils/locationConsentRecovery.js';

const routeAccuracy = 100;
const maxSharingAccuracy = 10_000;
const freshFor = 30_000;
const uploadInterval = 5000;

export function gpsSample(position) {
  const { coords, timestamp } = position ?? {};
  if (!validServiceCoordinates(coords) || !Number.isFinite(coords.accuracy) || coords.accuracy < 0 ||
      !Number.isFinite(timestamp) || !Number.isSafeInteger(Math.round(timestamp))) return null;
  const { latitude, longitude, accuracy, heading, speed } = coords;
  return { latitude, longitude, accuracy, capturedAt: Math.round(timestamp),
    heading: Number.isFinite(heading) && heading >= 0 && heading < 360 ? heading : null,
    speed: Number.isFinite(speed) && speed >= 0 && speed <= 150 ? speed : null };
}

function movedEnough(a, b) {
  return Math.hypot((a.latitude - b.latitude) * 111_000,
    (a.longitude - b.longitude) * 111_000 * Math.cos(b.latitude * Math.PI / 180)) >= 8;
}

function createScreenWakeLock() {
  let wanted = false;
  let pending = false;
  let releasing;
  let lock;
  return {
    async acquire() {
      wanted = true;
      if (document.visibilityState !== 'visible' || !navigator.wakeLock?.request ||
          pending || (lock && !lock.released)) return;
      pending = true;
      try {
        if (releasing) await releasing;
        if (!wanted || document.visibilityState !== 'visible') return;
        const next = await navigator.wakeLock.request('screen');
        if (wanted && document.visibilityState === 'visible') lock = next;
        else if (!next.released) await next.release();
      } catch {
        // An unavailable wake lock must never interrupt location sharing.
      } finally {
        pending = false;
      }
    },
    release() {
      wanted = false;
      if (lock && !lock.released) releasing = lock.release().catch(() => {});
      lock = null;
    },
  };
}

const resumeSharingMessage = 'Location sharing is no longer active on this device. Select Share My Location to start again.';

function suspendAcquisition(session) {
  if (!session) return;
  session.awaitingRecovery = true;
  session.clear?.();
  session.upload.abort();
}

function disposeSharing(session) {
  session?.clear?.();
  session?.upload.abort();
  session?.wakeLock?.release();
}

const bookingTransport = { changeSharing, locationSnapshot, publishPosition, revokeOnPageExit, roadRoute, channel: 'location', kind: 'booking' };

export function useLiveBookingLocation(role, bookingId, refreshing = false, userId, transport = bookingTransport) {
  const [snapshot, setSnapshot] = useState(null);
  const [snapshotError, setSnapshotError] = useState(false);
  const [connection, setConnection] = useState('connecting');
  const [feedback, setFeedback] = useState('');
  const [active, setActive] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [clock, setClock] = useState(Date.now);
  const [foreground, setForeground] = useState(() => document.visibilityState === 'visible');
  const [route, setRoute] = useState(null);
  const sharing = useRef(null);
  const refresh = useRef(null);
  const foregroundRecovery = useRef(null);

  const resumeStoredSharing = useEffectEvent(record => {
    const session = createSharingSession(record.lease, Promise.resolve());
    session.revision = record.revision;
    sharing.current = session;
    setActive(true);
    setupAcquisition(session, true);
  });

  useEffect(() => {
    const origin = new URL(api.defaults.baseURL, window.location.origin).origin;
    const socket = io(`${origin}/booking-location`, { withCredentials: true, autoConnect: false, forceNew: true });
    const controller = new AbortController();
    let reading;
    let rerun = false;
    let scheduled;
    let resume;
    let suspended = false;
    let foregroundAt = -Infinity;
    let subscribedAt = -Infinity;
    let subscription;
    const trackingPath = window.location.pathname;
    const record = readLocationRecovery();
    let saved = record?.role === role && (record.resourceKind ?? 'booking') === transport.kind && record.bookingId === bookingId && record.userId === userId
      ? record : null;
    if (record && !saved) clearLocationRecovery(record.lease);
    function cancelRead() {
      reading?.abort();
      reading = null;
      rerun = false;
      clearTimeout(scheduled);
    }
    let subscribed = false;
    async function read() {
      if (controller.signal.aborted || suspended || document.visibilityState !== 'visible') return;
      if (reading) { rerun = true; return; }
      const request = new AbortController();
      reading = request;
      const recovery = resume;
      try {
        const result = await transport.locationSnapshot(role, bookingId, request.signal);
        if (request.signal.aborted) return;
        const receivedAt = Date.now();
        const serverTime = result.serverTime ?? receivedAt;
        setSnapshotError(false);
        setSnapshot({ ...result, timingOffset: serverTime - receivedAt });
        setClock(receivedAt);
        const session = sharing.current;
        const own = result.participants.find(person => person.role === role.toUpperCase());
        const checkingResume = recovery && recovery === resume && recovery.session === session;
        const revision = session?.revision ?? saved?.revision;
        const leaseMatches = revision != null && own?.userId === userId && own.sharing &&
          own.sharingUntil > serverTime && own.sharingRevision === revision;
        const leaseChanged = session?.revision != null && own?.sharingRevision >= session.revision && !leaseMatches;
        if (session && (!result.eligible || leaseChanged || (checkingResume && !leaseMatches))) {
          resume = null;
          sharing.current = null;
          disposeSharing(session);
          clearLocationRecovery(session.lease);
          transport.revokeOnPageExit(role, bookingId, session.lease);
          setActive(false);
          setFeedback(result.eligible ? resumeSharingMessage : 'Location sharing is unavailable for this booking.');
        } else if (checkingResume && leaseMatches) {
          resume = null;
          session.awaitingRecovery = false;
          void session.wakeLock?.acquire();
          session.retry(true);
        } else if (!session && saved) {
          const candidate = saved;
          saved = null;
          if (result.eligible && leaseMatches && readLocationRecovery()?.lease === candidate.lease && navigator.geolocation) {
            resumeStoredSharing(candidate);
          } else {
            clearLocationRecovery(candidate.lease);
            if (result.eligible) setFeedback(resumeSharingMessage);
          }
        }
      } catch (error) {
        if (!request.signal.aborted) setSnapshotError(true);
        if (!request.signal.aborted && [401, 403, 404].includes(error.response?.status)) {
          setSnapshot({ eligible: false, participants: [] });
          resume = null;
          const session = sharing.current;
          sharing.current = null;
          disposeSharing(session);
          if (session || saved) clearLocationRecovery((session ?? saved).lease);
          saved = null;
          setActive(false);
          if (session) setFeedback('Fixly could not verify access to live tracking. Location sharing has paused on this device.');
          socket.disconnect();
          setConnection('denied');
        }
      } finally {
        if (reading === request) {
          reading = null;
          if (rerun) {
            rerun = false;
            clearTimeout(scheduled);
            scheduled = setTimeout(read, 400);
          }
        }
      }
    }
    refresh.current = read;
    function subscribe() {
      if (subscribed || subscription || Date.now() - subscribedAt < 1000) return;
      const attempt = {};
      subscription = attempt;
      subscribedAt = Date.now();
      socket.timeout(4000).emit(`${transport.channel}:subscribe`, bookingId, (error, result) => {
        if (controller.signal.aborted || subscription !== attempt) return;
        subscription = null;
        subscribed = Boolean(!error && result?.ok);
        setConnection(subscribed ? 'connected' : 'disconnected');
      });
    }
    function onConnect() {
      subscribedAt = -Infinity;
      subscribe();
      void read();
    }
    function onDisconnect() {
      subscribed = false;
      subscription = null;
      setConnection(navigator.onLine ? 'reconnecting' : 'disconnected');
    }
    function onOffline() {
      setConnection('disconnected');
      if (sharing.current) setFeedback('Sharing paused while offline.');
    }
    function resync(foreground = false) {
      if (navigator.onLine) {
        if (socket.connected) {
          subscribe();
          if (subscribed) setConnection('connected');
        } else {
          setConnection('reconnecting');
          if (foreground && socket.active) socket.disconnect();
          if (!socket.active) socket.connect();
        }
      }
      void read();
    }
    function onOnline() { resync(); }
    function onSuspend() {
      suspended = true;
      setForeground(false);
      resume = null;
      cancelRead();
      const session = sharing.current;
      suspendAcquisition(session);
      session?.wakeLock?.release();
    }
    function onForeground() {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      const session = sharing.current;
      const waitingForResume = session?.awaitingRecovery && session.retry && !resume;
      if (!suspended && (resume || (!waitingForResume && now - foregroundAt < 1000))) return;
      suspended = false;
      setForeground(true);
      foregroundAt = now;
      setClock(now);
      if (session?.retry && !resume) {
        cancelRead();
        suspendAcquisition(session);
        resume = { session };
        setFeedback('Checking whether location sharing can resume…');
      }
      resync(true);
    }
    foregroundRecovery.current = onForeground;
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') onForeground();
      else onSuspend();
    }
    function onChange(event) { if (event?.bookingId === bookingId) void read(); }
    function onPageHide() {
      onSuspend();
    }
    function endSharing() {
      const session = sharing.current;
      const lease = session?.lease ?? saved?.lease;
      if (!lease) return;
      saved = null;
      sharing.current = null;
      disposeSharing(session);
      clearLocationRecovery(lease);
      transport.revokeOnPageExit(role, bookingId, lease);
      if (session && session.revision == null) {
        void session.grant.finally(() => transport.revokeOnPageExit(role, bookingId, lease)).catch(() => {});
      }
    }
    function onLogout() {
      endSharing();
      setActive(false);
    }
    socket.on('connect', onConnect).on('disconnect', onDisconnect)
      .on('connect_error', onDisconnect).on(`${transport.channel}:changed`, onChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onForeground);
    document.addEventListener('freeze', onSuspend);
    document.addEventListener('resume', onForeground);
    window.addEventListener('focus', onForeground);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener(locationLogoutEvent, onLogout);
    socket.connect();
    void read();
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible' && socket.connected) subscribe();
      void read();
    }, 10_000);
    const timer = setInterval(() => setClock(Date.now()), 2000);
    return () => {
      controller.abort();
      cancelRead();
      foregroundRecovery.current = null;
      clearInterval(poll);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onForeground);
      document.removeEventListener('freeze', onSuspend);
      document.removeEventListener('resume', onForeground);
      window.removeEventListener('focus', onForeground);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener(locationLogoutEvent, onLogout);
      socket.removeAllListeners();
      socket.disconnect();
      // A router path change is intentional. Same-path teardown can precede a remount.
      if (window.location.pathname !== trackingPath) endSharing();
      else {
        disposeSharing(sharing.current);
        sharing.current = null;
      }
    };
  }, [role, bookingId, userId, transport]);

  useEffect(() => {
    if (refreshing) void refresh.current?.();
  }, [refreshing]);

  const now = clock + (snapshot?.timingOffset ?? 0);
  const participants = snapshot?.participants ?? [];
  const self = participants.find(person => person.role === role.toUpperCase());
  const provider = participants.find(person => person.role === 'PROVIDER');
  const providerFresh = provider?.sharing && provider.sharingUntil > now &&
    provider.position?.freshUntil > now && provider.position.accuracy <= routeAccuracy;
  const routeEligible = Boolean(foreground && providerFresh && snapshot?.destination);
  const routeEpoch = provider?.sharingStartedAt;

  useEffect(() => {
    if (!routeEligible) return;
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const next = await transport.roadRoute(role, bookingId, controller.signal);
        if (!controller.signal.aborted) setRoute({ epoch: routeEpoch, result: next });
      } catch {
        if (!controller.signal.aborted) setRoute({ epoch: routeEpoch, result: null });
      } finally { pending = false; }
    }
    void load();
    const poll = setInterval(load, 6000);
    return () => { controller.abort(); clearInterval(poll); };
  }, [role, bookingId, routeEligible, routeEpoch, transport]);

  async function stop(message = 'Location sharing stopped.') {
    const session = sharing.current;
    sharing.current = null;
    disposeSharing(session);
    clearLocationRecovery(session?.lease);
    setActive(false);
    setStopping(true);
    setFeedback(message);
    try {
      await session?.grant.catch(() => {});
      await transport.changeSharing(role, bookingId, { enabled: false, lease: session?.lease ?? null });
    } catch {
      setFeedback('Sharing is paused on this device. Reconnect and try stopping again. Shared positions expire automatically.');
    } finally {
      setStopping(false);
      void refresh.current?.();
    }
  }

  function createSharingSession(lease, grant) {
    return { lease, grant, upload: new AbortController(),
      wakeLock: role === 'provider' ? createScreenWakeLock() : null };
  }

  async function start() {
    if (sharing.current || stopping || !snapshot?.eligible || !self) return;
    if (!navigator.geolocation || !globalThis.crypto?.randomUUID) {
      setFeedback('Device location is unavailable. Open Fixly over HTTPS or on localhost.');
      return;
    }
    const lease = crypto.randomUUID();
    const grant = transport.changeSharing(role, bookingId, { enabled: true, lease, revision: self.sharingRevision });
    const session = createSharingSession(lease, grant);
    sharing.current = session;
    setActive(true);
    setCanRetry(false);
    setFeedback('Waiting for location permission…');
    try {
      const outcome = await grant;
      if (sharing.current !== session) return;
      session.revision = outcome?.revision;
      void refresh.current?.();
      saveLocationRecovery({ role, bookingId, userId, lease, revision: session.revision, ...(transport.kind === 'warranty' && { resourceKind: 'warranty' }) });
      setupAcquisition(session);
    } catch {
      if (sharing.current === session) {
        sharing.current = null;
        disposeSharing(session);
        clearLocationRecovery(lease);
        setActive(false);
        setFeedback('Unable to start sharing. Check your connection and try sharing again.');
        transport.revokeOnPageExit(role, bookingId, lease);
        void refresh.current?.();
      }
    }
  }

  function setupAcquisition(session, resumedFromStorage = false) {
    const { lease } = session;
    let last;
    let inFlight = false;
    let triedPrecise = false;
    let retryPending = false;
    let needsResumeFix = false;
    let retryResumeOnce = false;

    function watch(precise) {
      session.clear?.();
      if (precise) triedPrecise = true;
      let currentWatch = true;
      let upgradeTimer;
      let resumeTimer;
      const watching = () => currentWatch && sharing.current === session && document.visibilityState === 'visible';
      function retryAfterThrottle(delay) {
        if (!needsResumeFix || !retryResumeOnce) return;
        retryResumeOnce = false;
        resumeTimer = setTimeout(() => { if (watching()) watch(precise); }, delay);
      }
      const device = navigator.geolocation;
      const id = device.watchPosition(async position => {
        if (!watching() || inFlight) return;
        const sample = gpsSample(position);
        if (!sample) {
          setFeedback('Your device returned invalid location data. Try getting a new reading.');
          if (!triedPrecise) watch(true);
          return;
        }
        if (sample.accuracy > maxSharingAccuracy) {
          setFeedback(`Location accuracy is about ${Math.round(sample.accuracy / 1000)} km. This reading is too imprecise to share.`);
          if (!triedPrecise) watch(true);
          return;
        }
        const age = Date.now() - sample.capturedAt;
        if (age >= freshFor || age < -uploadInterval) {
          setFeedback('Your device returned an old or future-dated location. Try again and check your device clock.');
          if (!triedPrecise) watch(true);
          return;
        }
        if (!navigator.onLine) { setFeedback('Sharing paused while offline.'); return; }
        const elapsed = last ? sample.capturedAt - last.capturedAt : Infinity;
        const improvedForRoute = last?.accuracy > routeAccuracy && sample.accuracy <= routeAccuracy;
        if (elapsed < uploadInterval) {
          retryAfterThrottle(elapsed >= 0 ? uploadInterval - elapsed : uploadInterval);
          return;
        }
        if (last && elapsed < 15_000 && !needsResumeFix && !improvedForRoute && !movedEnough(last, sample)) return;

        const upload = session.upload;
        inFlight = true;
        try {
          const result = await transport.publishPosition(role, bookingId, { ...sample, lease }, upload.signal);
          if (upload.signal.aborted || sharing.current !== session) return;
          if (!result?.accepted) {
            setFeedback('Fixly did not accept this reading because it was stale, duplicated, or captured before sharing began. Try again.');
            void refresh.current?.();
            return;
          }
          last = sample;
          if (watching()) needsResumeFix = false;
          if (sample.accuracy > routeAccuracy) {
            setFeedback(`Sharing an approximate location (±${Math.round(sample.accuracy)} m). Routes need a provider reading within 100 m accuracy.`);
            if (watching() && !triedPrecise && upgradeTimer === undefined) {
              upgradeTimer = setTimeout(() => { if (watching()) watch(true); }, uploadInterval);
            }
          } else {
            clearTimeout(upgradeTimer);
            upgradeTimer = undefined;
            setFeedback('Sharing your location.');
          }
          void refresh.current?.();
        } catch (error) {
          if (upload.signal.aborted || sharing.current !== session) return;
          const status = error.response?.status;
          if ([401, 403, 404, 409].includes(status)) {
            void stop(resumeSharingMessage);
          } else if (status === 400) {
            setFeedback('Fixly rejected the location reading. Check your device clock and try again.');
          } else if (status === 429) {
            retryAfterThrottle(uploadInterval);
            setFeedback(resumeTimer === undefined
              ? 'Location updates are limited. Wait a few seconds before trying again.'
              : 'Fixly is waiting for the next location update window. Retrying automatically.');
          } else {
            setFeedback('Could not send your location. Check your connection and try again.');
          }
        } finally {
          if (!upload.signal.aborted) {
            inFlight = false;
            if (retryPending && sharing.current === session) session.retry();
          }
        }
      }, error => {
        if (!watching()) return;
        if (error.code === 1) {
          void stop('Location permission was denied. Allow location in your browser and device settings, then share again.');
          return;
        }
        const message = error.code === 3
          ? 'Getting your location timed out.'
          : 'Your device location is temporarily unavailable.';
        if (!triedPrecise) {
          setFeedback(`${message} Trying a higher-accuracy reading.`);
          watch(true);
        } else if (precise) {
          setFeedback(`${message} Trying standard location again.`);
          watch(false);
        } else {
          setFeedback(`${message} Check device location services or move to a spot with better reception, then try again.`);
        }
      }, { enableHighAccuracy: precise, maximumAge: 0, timeout: precise ? 20_000 : 12_000 });
      session.clear = () => {
        currentWatch = false;
        session.clear = null;
        clearTimeout(upgradeTimer);
        clearTimeout(resumeTimer);
        device.clearWatch(id);
      };
    }

    session.retry = (resumed = false) => {
      if (session.awaitingRecovery || document.visibilityState !== 'visible') return;
      if (resumed) {
        session.upload = new AbortController();
        inFlight = false;
        needsResumeFix = true;
        retryResumeOnce = true;
      }
      retryPending = inFlight;
      if (inFlight) {
        setFeedback('Finishing the last location update before retrying…');
        return;
      }
      triedPrecise = false;
      setFeedback('Waiting for a fresh location reading…');
      watch(false);
    };
    if (document.visibilityState === 'visible' && !session.awaitingRecovery) {
      session.retry(resumedFromStorage);
      void session.wakeLock?.acquire();
    } else {
      foregroundRecovery.current?.();
    }
    setCanRetry(true);
  }

  const live = participants.map(person => ({
    ...person,
    sharing: person.sharing && person.sharingUntil > now,
    position: person.position?.visibleUntil > now && person.sharingUntil > now ? person.position : null,
    stale: Boolean(person.position && person.position.freshUntil <= now),
  }));
  const road = routeEligible && route?.epoch === routeEpoch && route?.result?.calculatedAt + 35_000 > now
    ? route.result : null;
  function retry() { sharing.current?.retry?.(); }

  return { live, eligible: snapshot?.eligible, snapshotError, connection, feedback, active, stopping, start, stop,
    retry: active && canRetry ? retry : null, route: road };
}
