export function warrantyTrackingActions(role, data) {
  if (data?.claimStatus === 'ESCALATED') return [];
  const j = data?.journey;
  if (!j) return role === 'provider' && data?.canStartJourney ? ['start-journey'] : role === 'customer' && data?.claimStatus === 'ACCEPTED' ? ['withdraw'] : [];
  if (['COMPLETED', 'WITHDRAWN'].includes(j.stage)) return [];
  const actions = role === 'customer' && !j.startedAt ? ['withdraw'] : [];
  if (role === 'provider') {
    if (j.stage === 'ON_THE_WAY') actions.push('arrival');
    if (j.stage === 'IDENTITY_CONFIRMED') actions.push('before');
    if (j.stage === 'REPAIR_STARTED') actions.push('after');
    if (['IDENTITY_CONFIRMED', 'REPAIR_STARTED'].includes(j.stage) && !j.parts.some(p => p.status === 'PENDING')) actions.push('propose-parts');
  } else {
    if (j.stage === 'ARRIVED') actions.push('identity');
    if (['IDENTITY_CONFIRMED', 'REPAIR_STARTED'].includes(j.stage) && j.parts.some(p => p.status === 'PENDING')) actions.push('respond-parts');
    if (j.stage === 'SERVICE_OUTCOME' && !j.concernAt) {
      actions.push('concern');
      if (j.serviceOutcome === 'RESOLVED') actions.push('confirm-completion');
    }
  }
  return actions;
}
