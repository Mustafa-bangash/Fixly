const labels = { NOT_OFFERED: 'Not Offered', AWAITING_COMPLETION: 'Awaiting Completion',
  AWAITING_PAYMENT: 'Awaiting Payment', NOT_ELIGIBLE: 'Not Eligible', ACTIVE: 'Active', EXPIRED: 'Expired' };
const date = value => value ? new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value)) + ' (Asia/Karachi)' : '—';

export function warrantyPresentation(warranty, now = Date.now()) {
  const remaining = warranty?.expiresAt ? Math.max(0, Date.parse(warranty.expiresAt) - now) : 0;
  const status = warranty?.activatedAt ? remaining > 0 ? 'ACTIVE' : 'EXPIRED' : warranty?.status ?? 'NOT_OFFERED';
  return { status: labels[status], activation: date(warranty?.activatedAt), expiry: date(warranty?.expiresAt),
    remaining: warranty?.activatedAt ? `${Math.ceil(remaining / 3600000)} hours` : '—' };
}
