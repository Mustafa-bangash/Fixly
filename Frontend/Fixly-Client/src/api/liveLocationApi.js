import api from './axiosInstance.js';
import { clearLocationRecovery, locationLogoutEvent } from '../utils/locationConsentRecovery.js';

const path = (role, bookingId, resourceKind = 'booking') => resourceKind === 'warranty'
  ? `/${role}/warranty-tracking/${encodeURIComponent(bookingId)}/location`
  : `/${role}/bookings/${encodeURIComponent(bookingId)}/location`;

export async function locationSnapshot(role, bookingId, signal, resourceKind = 'booking') {
  const { data } = await api.get(path(role, bookingId, resourceKind), { signal, timeout: 8000 });
  return data;
}

export async function changeSharing(role, bookingId, input, resourceKind = 'booking') {
  const { data } = await api.put(`${path(role, bookingId, resourceKind)}/sharing`, input, { timeout: 8000 });
  return data;
}

export async function publishPosition(role, bookingId, input, signal, resourceKind = 'booking') {
  const { data } = await api.post(path(role, bookingId, resourceKind), input, { signal, timeout: 8000 });
  return data;
}

export async function roadRoute(role, bookingId, signal, resourceKind = 'booking') {
  const { data } = await api.get(`${path(role, bookingId, resourceKind)}/route`, { signal, timeout: 8000 });
  return data.route;
}

export function revokeOnPageExit(role, bookingId, lease, resourceKind = 'booking') {
  const url = api.defaults.baseURL + path(role, bookingId, resourceKind) + '/sharing';
  void fetch(url, { method: 'PUT', credentials: 'include', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false, lease }),
  }).catch(() => {});
}

export function stopLocationSharingOnLogout() {
  window.dispatchEvent(new Event(locationLogoutEvent));
  const saved = clearLocationRecovery();
  if (saved) revokeOnPageExit(saved.role, saved.bookingId, saved.lease, saved.resourceKind);
}
