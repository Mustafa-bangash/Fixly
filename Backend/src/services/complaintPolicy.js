import { AppError } from '../utils/apperror.js';
export const categories = ['SERVICE_CONDUCT', 'HARASSMENT_ABUSE', 'SAFETY_CONCERN', 'FRAUD_IMPERSONATION', 'ADDITIONAL_CHARGES', 'OFF_PLATFORM_SOLICITATION', 'PLATFORM_TECHNICAL', 'PLATFORM_POLICY_SUPPORT', 'OTHER'];
export const activeStatuses = ['SUBMITTED', 'UNDER_REVIEW', 'ESCALATED'];
export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function normalizeComplaint(input, role) {
  if (!input || Object.keys(input).some(k => !['category', 'description', 'context', 'reportedUserId'].includes(k))) throw new AppError('Invalid complaint fields.');
  const { category, reportedUserId } = input;
  let context = input.context;
  if (typeof context === 'string') { try { context = JSON.parse(context); } catch { throw new AppError('Invalid context.'); } }
  if (!context || Object.keys(context).some(k => !['type', 'id'].includes(k)) || !['BOOKING', 'BID', 'CONVERSATION', 'PLATFORM'].includes(context.type)) throw new AppError('Invalid context.');
  if (!categories.includes(category)) throw new AppError('Invalid category.');
  if (category === 'ADDITIONAL_CHARGES' && role !== 'CUSTOMER') throw new AppError('Category unavailable for this role.', 403);
  if (context.type === 'PLATFORM' ? context.id !== undefined || reportedUserId !== undefined || !['PLATFORM_TECHNICAL', 'PLATFORM_POLICY_SUPPORT', 'OTHER'].includes(category) : !uuid(context.id) || category.startsWith('PLATFORM_')) throw new AppError('Invalid category or interaction.');
  if (reportedUserId !== undefined && !uuid(reportedUserId)) throw new AppError('Invalid reported user.');
  if (typeof input.description !== 'string' || !input.description.trim() || input.description.trim().length > 1000 || input.description.includes('\0')) throw new AppError('Description must contain 1–1000 characters.');
  return { category, description: input.description.trim(), context: { type: context.type, ...(context.id && { id: context.id.toLowerCase() }) }, ...(reportedUserId && { reportedUserId: reportedUserId.toLowerCase() }) };
}
