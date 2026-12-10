import api from './axiosInstance.js';
import { evidenceRequest } from './bookingApi.js';
import { changeSharing, locationSnapshot, publishPosition, revokeOnPageExit, roadRoute } from './liveLocationApi.js';
const base = role => role === 'customer' ? '/customer/warranties' : '/provider/warranty-claims';
export const repairPath = (role, bookingId, claimId) => `${base(role)}/${encodeURIComponent(bookingId)}/claims/${encodeURIComponent(claimId)}/tracking`;
export async function readWarrantyRepair(role, bookingId, claimId, signal) {
  return (await api.get(repairPath(role, bookingId, claimId), { signal })).data;
}
export async function writeWarrantyRepair(role, bookingId, claimId, input, key) {
  return (await api.post(repairPath(role, bookingId, claimId), input, { headers: { 'Idempotency-Key': key } })).data;
}
export async function uploadWarrantyEvidence(bookingId, claimId, after, signal, evidence) {
  const { body, config } = evidenceRequest(evidence, signal);
  return (await api.post(`${repairPath('provider', bookingId, claimId)}/${after ? 'after' : 'before'}`, body, config)).data;
}
export const warrantyLocationTransport = {
  kind: 'warranty', channel: 'warranty-location',
  locationSnapshot: (role, id, signal) => locationSnapshot(role, id, signal, 'warranty'),
  changeSharing: (role, id, input) => changeSharing(role, id, input, 'warranty'),
  publishPosition: (role, id, input, signal) => publishPosition(role, id, input, signal, 'warranty'),
  roadRoute: (role, id, signal) => roadRoute(role, id, signal, 'warranty'),
  revokeOnPageExit: (role, id, lease) => revokeOnPageExit(role, id, lease, 'warranty'),
};
