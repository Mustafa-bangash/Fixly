import api from './axiosInstance.js';
import { clearLocationRecovery, locationLogoutEvent } from '../utils/locationConsentRecovery.js';

const path = (role, bookingId) => `/${role}/bookings/${encodeURIComponent(bookingId)}/location`;

export async function locationSnapshot(role, bookingId, signal) {
  const { data } = await api.get(path(role, bookingId), { signal, timeout: 8000 });
  return data;
}

export async function changeSharing(role, bookingId, input) {
  const { data } = await api.put(`${path(role, bookingId)}/sharing`, input, { timeout: 8000 });
  return data;
}

export async function publishPosition(role, bookingId, input, signal) {
  const { data } = await api.post(path(role, bookingId), input, { signal, timeout: 8000 });
  return data;
}

export async function roadRoute(role, bookingId, signal) {
  const { data } = await api.get(`${path(role, bookingId)}/route`, { signal, timeout: 8000 });
  return data.route;
}

export function revokeOnPageExit(role, bookingId, lease) {
  const url = api.defaults.baseURL + path(role, bookingId) + '/sharing';
  void fetch(url, { method: 'PUT', credentials: 'include', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false, lease }),
  }).catch(() => {});
}

export function stopLocationSharingOnLogout() {
  window.dispatchEvent(new Event(locationLogoutEvent));
  const saved = clearLocationRecovery();
  if (saved) revokeOnPageExit(saved.role, saved.bookingId, saved.lease);
}
