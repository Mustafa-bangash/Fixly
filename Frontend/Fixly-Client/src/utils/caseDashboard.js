import { ROUTES } from './routes.js';
import { complaintCategoryLabels } from './complaints.js';
import { disputeReasonLabels } from './warrantyDisputes.js';
export const caseSourceLabels = { COMPLAINT: 'Private complaint', BOOKING_DISPUTE: 'Booking dispute', WARRANTY_DISPUTE: 'Warranty dispute' };
export const caseStatusLabels = { ALL: 'All statuses', ACTIVE: 'Active cases', SUBMITTED: 'Submitted', OPEN: 'Open', UNDER_REVIEW: 'Under review', ESCALATED: 'Escalated', RESOLVED: 'Resolved', CLOSED: 'Closed', WITHDRAWN: 'Withdrawn' };
const bookingLabels = { PROVIDER_IDENTITY_MISMATCH: 'Provider identity mismatch', SERVICE_COMPLETION_CONCERN: 'Service completion concern', CUSTOMER_PAYMENT_CONCERN: 'Customer payment concern', PROVIDER_PAYMENT_CONCERN: 'Provider payment concern', LEGACY_BOOKING_DISPUTE: 'Booking dispute' };
export const caseBase = role => role === 'provider' ? ROUTES.providerCases : ROUTES.customerCases;
export const casePath = (role, source, id) => `${caseBase(role)}/${encodeURIComponent(source)}/${encodeURIComponent(id)}`;
export function caseTitle(item) {
  return (item.source === 'COMPLAINT' ? complaintCategoryLabels : item.source === 'WARRANTY_DISPUTE' ? disputeReasonLabels : bookingLabels)[item.category] ?? 'Case';
}
export function caseDate(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not recorded';
  return new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
export function caseFilters(search) {
  const source = search.get('source') ?? 'ALL', status = search.get('status') ?? 'ALL', page = Number(search.get('page') ?? 1);
  if (!['ALL', ...Object.keys(caseSourceLabels)].includes(source) || !Object.hasOwn(caseStatusLabels, status) || !Number.isSafeInteger(page) || page < 1 || page > 100000) return null;
  return { source, status, page, limit: 20 };
}
export const caseEventLabels = { CREATED: 'Case submitted', REVIEW_STARTED: 'Review started', ESCALATED: 'Case escalated', WITHDRAWN: 'Complaint withdrawn', RESOLVED: 'Case resolved', CLOSED: 'Case closed' };
