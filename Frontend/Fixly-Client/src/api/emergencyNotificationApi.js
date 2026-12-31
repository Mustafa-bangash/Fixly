import api from './axiosInstance.js';
const base = '/emergency-notifications';
export const getEmergencyNotifications = (page, signal, state) => api.get(base, { params: { page, limit: 10, ...(state && { state }) }, signal }).then(r => r.data);
export const getEmergencyNotification = (id, signal) => api.get(base + '/' + encodeURIComponent(id), { signal }).then(r => r.data);
export const readEmergencyNotification = (id, signal) => api.post(base + '/' + encodeURIComponent(id) + '/read', {}, { signal }).then(r => r.data);
