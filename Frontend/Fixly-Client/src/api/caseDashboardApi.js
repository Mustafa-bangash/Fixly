import api from './axiosInstance.js';
export async function listCases(params, signal) { return (await api.get('/cases', { params, signal })).data; }
export async function getCase(source, id, signal) { return (await api.get(`/cases/${encodeURIComponent(source)}/${encodeURIComponent(id)}`, { signal })).data.case; }
export async function withdrawCaseComplaint(id, key, signal) {
  return (await api.post(`/complaints/${encodeURIComponent(id)}/withdraw`, {}, { signal, headers: { 'Idempotency-Key': key } })).data;
}
