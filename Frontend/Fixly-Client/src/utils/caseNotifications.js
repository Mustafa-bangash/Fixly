import { ROUTES } from './routes.js';
export const notificationPath = role => role === 'provider' ? ROUTES.providerNotifications : ROUTES.customerNotifications;
export const caseNotificationLabels = { COMPLAINT_SUBMITTED: 'Complaint submitted', COMPLAINT_WITHDRAWN: 'Complaint withdrawn', DISPUTE_OPENED: 'Dispute opened', REVIEW_STARTED: 'Review started', INFORMATION_REQUESTED: 'Information requested', RESPONSE_RECEIVED: 'Response received', ESCALATED: 'Case escalated', RESOLVED: 'Case resolved', DISMISSED: 'Case dismissed' };
