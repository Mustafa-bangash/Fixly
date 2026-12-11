import api from './axiosInstance.js';
import { evidenceRequest } from './bookingApi.js';
export async function getComplaintCategories(signal) {
  return (await api.get('/complaints/categories', { signal })).data;
}
export async function getComplaintInteractions(params, signal) {
  return (await api.get('/complaints/interactions', { params, signal })).data;
}
export async function submitComplaint(input, photos, key, signal) {
  if (!photos.length) return (await api.post('/complaints', input, { signal, headers: { 'Idempotency-Key': key } })).data;
  const { body, config } = evidenceRequest({ description: input.description, photos, key }, signal);
  body.set('category', input.category);
  body.set('context', JSON.stringify(input.context));
  return (await api.post('/complaints', body, config)).data;
}
