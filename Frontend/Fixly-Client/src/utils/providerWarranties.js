import { claimActions } from './warrantyClaims.js';

export const warrantyLabels = {
  ACTIVE: 'Active', EXPIRED: 'Expired', CLAIMED: 'Claimed',
  AWAITING_COMPLETION: 'Awaiting completion', AWAITING_PAYMENT: 'Awaiting payment',
  NOT_ELIGIBLE: 'Not eligible',
};

export function warrantyStatus(item) {
  return item.legacy ? item.legacyWarranty.status : item.warranty.status;
}

export function claimLabel(claim) {
  if (!claim) return '';
  return claim.statusLabel || claim.status[0] + claim.status.slice(1).toLowerCase().replaceAll('_', ' ');
}

export function attention(claim) {
  if (!claim || claim.historical) return '';
  if (claimActions('provider', claim).includes('accept')) return claim.overdue ? 'Response overdue' : 'Response required';
  if (claim.status === 'ACCEPTED') {
    if (claim.revisitResponseDue) return 'Review revisit proposal';
    if (claim.needsAppointment) return 'Propose a revisit';
    if (claim.journeyStage === 'ON_THE_WAY') return 'Report arrival';
    if (claim.journeyStage === 'IDENTITY_CONFIRMED') return 'Record repair evidence';
  }
  if (claim.status === 'REPAIR_STARTED' && claim.journeyStage === 'REPAIR_STARTED') return 'Record repair outcome';
  return '';
}

function priority({ claims: [claim] }) {
  if (!claim) return 5;
  if (attention(claim)) return claim.overdue ? 0 : claim.status === 'SUBMITTED' ? 1 : 2;
  return claim.active && !claim.historical ? 3 : 4;
}

export function orderWarranties(rows) {
  return rows.sort((a, b) => priority(a) - priority(b) ||
    (priority(a) < 2 ? Date.parse(a.claims[0].responseDueAt) - Date.parse(b.claims[0].responseDueAt) : 0));
}

export function warrantyFilters(rows) {
  const groups = new Map();
  function add(key, label, item) {
    if (!groups.has(key)) groups.set(key, { label, items: [] });
    groups.get(key).items.push(item);
  }
  for (const item of rows) {
    const claim = item.claims[0];
    if (attention(claim)) add('attention', 'Needs attention', item);
    if (claim) add('claims', 'With claims', item);
    else add('unclaimed', 'Without claims', item);
    const status = warrantyStatus(item);
    if (warrantyLabels[status]) add(status, warrantyLabels[status], item);
  }
  for (const [key, group] of groups) {
    if (group.items.length === rows.length) groups.delete(key);
  }
  return groups;
}
