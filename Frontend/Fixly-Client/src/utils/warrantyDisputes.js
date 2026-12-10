export const disputeReasonLabels = {
  PROVIDER_REJECTION: 'Provider rejected the claim',
  NO_RESPONSE: 'No provider response within 24 hours',
  MISSED_APPOINTMENT: 'Missed confirmed revisit appointment',
  IDENTITY_MISMATCH: 'Provider identity mismatch',
  UNSUCCESSFUL_REPAIR: 'Repair partially resolved or unresolved',
  COMPLETION_CONCERN: 'Recorded repair completion concern',
  UNJUSTIFIED_CHARGES: 'Unjustified additional charges',
};
export const disputeStatusLabel = status => ({ OPEN: 'Open — awaiting review', UNDER_REVIEW: 'Under review', RESOLVED: 'Resolved' })[status] ?? status;
