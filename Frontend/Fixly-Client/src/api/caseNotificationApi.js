import api from './axiosInstance.js';
export async function getCaseNotifications(params, signal) { return (await api.get('/case-notifications', { params, signal })).data; }
export async function markCaseNotificationRead(id, signal) { return (await api.post(`/case-notifications/${encodeURIComponent(id)}/read`, {}, { signal })).data; }
