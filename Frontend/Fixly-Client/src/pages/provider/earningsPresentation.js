import { formatPKR } from '../../utils/paymentMoney.js';

export const paymentTabs = { all: 'All', pending: 'Pending', confirmed: 'Confirmed', disputed: 'Disputed', historical: 'Historical' };
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Karachi' });
export const settlementMonth = value => monthName.format(new Date(value + '-01T00:00:00+05:00'));
export const money = value => formatPKR(value).replace(/\.00$/, '');

const amountPattern = /^\d+\.\d{2}$/;
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function validateEarnings(data, filters) {
  const { summary, payments, total, page, pageSize } = data;
  if (!summary || !/^\d{4}-(0[1-9]|1[0-2])$/.test(summary.month) ||
      ![summary.total, summary.monthly, summary.pending].every(value => typeof value === 'string' && amountPattern.test(value)) ||
      page !== filters.page || !Number.isSafeInteger(pageSize) || pageSize < 1 || !Number.isSafeInteger(total) || total < 0 ||
      !Array.isArray(payments) || payments.length !== Math.min(pageSize, Math.max(0, total - (page - 1) * pageSize)) ||
      payments.some(row => !row.bookingId || typeof row.service !== 'string' ||
        !Object.hasOwn(paymentTabs, row.status) || row.status === 'all' ||
        (filters.status !== 'all' && filters.status !== row.status) ||
        ![row.amount, row.originalAmount].every(value => typeof value === 'string' && amountPattern.test(value)) ||
        !validDate(row.status === 'confirmed' ? row.paidAt : row.outcomeAt))) {
    throw new Error('Invalid earnings response');
  }
}

// Pending earnings alone cannot identify who still needs to respond.
export function paymentPresentation(row, detail) {
  if (row.status === 'confirmed') return { label: 'Confirmed', tone: 'green', action: 'View payment' };
  if (row.status === 'disputed') return { label: 'Disputed', tone: 'red', action: 'View disagreement' };
  if (row.status === 'historical') return { label: 'Historical', tone: 'neutral', action: 'View booking' };
  const pending = { label: 'Pending', tone: 'amber', action: 'Review payment' };
  const payment = detail?.payment;
  if (!payment?.managed || payment.status !== 'Not Paid' || !Array.isArray(payment.confirmations) ||
      typeof payment.amount !== 'string' || !/^\d+(\.\d{1,2})?$/.test(payment.amount) ||
      money(payment.amount) !== money(row.amount)) return pending;
  if (detail.paymentConcernOpen) return { label: 'Payment disagreement', tone: 'red', action: 'View disagreement' };
  if (payment.proposal) {
    return payment.proposal.role === 'CUSTOMER' ? { ...pending, label: 'Review proposed amount' }
      : { label: 'Awaiting customer response', tone: 'neutral', action: 'View payment' };
  }
  if (!payment.confirmations.includes('PROVIDER')) {
    return { ...pending, label: row.amount === '0.00' ? 'Zero settlement to confirm' : 'Confirmation required' };
  }
  if (!payment.confirmations.includes('CUSTOMER')) {
    return { label: 'Awaiting customer confirmation', tone: 'amber', action: 'View payment' };
  }
  return pending;
}
