import { ROUTES } from './routes.js';
export const maintenanceLabels = {
  DIRECT: 'Maintenance reminder',
  RELATED: 'Optional promotion · Related service',
  SEASONAL: 'Optional promotion · Seasonal recommendation',
};
export function maintenanceRequestPath(notification) {
  const params = new URLSearchParams({ categoryId: notification.category.id });
  if (notification.service) params.set('subcategoryId', notification.service.id);
  return ROUTES.createRepairRequest + '?' + params;
}
export function maintenancePreferencePatch(kind, channel, enabled, consent = false) {
  if (channel === 'email' && enabled && !consent) throw new Error('Explicit email consent required.');
  return { [kind]: { [channel]: enabled, ...(channel === 'email' && enabled ? { emailConsent: true } : {}) } };
}
