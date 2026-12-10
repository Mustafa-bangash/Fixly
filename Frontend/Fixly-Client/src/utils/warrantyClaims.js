export const claimDate = value => value ? new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value)) + ' (Asia/Karachi)' : '—';
export function claimActions(role, claim) {
  if (claim.historical) return [];
  if (role === 'provider') return claim.status === 'SUBMITTED' ? ['accept', 'reject'] : [];
  if (role !== 'customer') return [];
  return claim.status === 'REJECTED' ? ['withdraw', 'acknowledge'] :
    ['SUBMITTED', 'ACCEPTED'].includes(claim.status) ? ['withdraw'] : [];
}
