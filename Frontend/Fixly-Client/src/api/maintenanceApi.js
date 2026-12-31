import api from './axiosInstance.js';
const base = '/customer/maintenance-reminders';
export const getMaintenanceNotifications = (page, signal) => api.get(base + '/notifications', { params: { page, limit: 10 }, signal }).then(r => r.data);
export const getMaintenancePreferences = signal => api.get(base + '/preferences', { signal }).then(r => r.data);
export const saveMaintenancePreferences = preferences => api.patch(base + '/preferences', { preferences }).then(r => r.data);
export const maintenanceAction = (id, action, signal) => api.post(base + '/notifications/' + encodeURIComponent(id) + '/' + action, {}, { signal }).then(r => r.data);
