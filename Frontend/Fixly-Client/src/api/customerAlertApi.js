import api from './axiosInstance.js';

const path = '/customer/alerts';
export const getLifecycleAlerts = (page, signal, state) =>
  api.get(path, { params: { page, limit: 10, state }, signal }).then(r => r.data);
export const readLifecycleAlert = (id, signal) =>
  api.post(path + '/' + encodeURIComponent(id) + '/read', {}, { signal });
export const readAllAlerts = signal => api.post(path + '/read-all', {}, { signal });
