const events = {
  OFFER: ['New provider offer', 'Review the offer in My Requests.', 'offer'],
  OFFER_REVISED: ['Provider revised an offer', 'Check the updated terms in My Requests.', 'offer'],
  TRAVELLING: ['Provider on the way', 'Your provider has started travelling.', 'travel'],
  ARRIVED: ['Provider arrived', 'Check the provider’s identity before work begins.', 'travel'],
  REPAIR_STARTED: ['Repair started', 'Your provider has started the repair.', 'maintenance'],
  OUTCOME: ['Service outcome reported', 'Review the result and any repair evidence.', 'maintenance'],
  PAYMENT_PROPOSED: ['Revised payment amount', 'Review the provider’s proposed amount.', 'payment'],
  PAYMENT_ACCEPTED: ['Payment revision accepted', 'Your provider agreed to the revised amount.', 'payment'],
  PAYMENT_REJECTED: ['Payment revision declined', 'Your provider declined the proposed amount.', 'payment'],
  CASH_RECEIVED: ['Cash receipt confirmed', 'Your provider confirmed receipt. Check the settlement status.', 'payment'],
  WARRANTY_ACTIVE: ['Warranty activated', 'View your coverage and expiry date.', 'warranty'],
  CLAIM_ACCEPTED: ['Warranty claim accepted', 'Arrange a revisit with your provider.', 'warranty'],
  CLAIM_REJECTED: ['Warranty claim declined', 'Review the reason and your options.', 'warranty'],
  REVISIT_PROPOSE: ['Revisit proposed', 'Review the appointment time suggested by your provider.', 'calendar'],
  REVISIT_COUNTER: ['New revisit time proposed', 'Review the alternative appointment time.', 'calendar'],
  REVISIT_ACCEPT: ['Revisit confirmed', 'Your provider accepted the appointment time.', 'calendar'],
  REVISIT_REJECT: ['Revisit time declined', 'Review your scheduling options.', 'calendar'],
  WARRANTY_ON_THE_WAY: ['Warranty revisit underway', 'Your provider is travelling to the appointment.', 'travel'],
  WARRANTY_ARRIVED: ['Warranty provider arrived', 'Verify the provider before work begins.', 'travel'],
  WARRANTY_REPAIR_STARTED: ['Warranty repair started', 'Your provider has started the warranty repair.', 'maintenance'],
  WARRANTY_SERVICE_OUTCOME: ['Warranty outcome reported', 'Review the result of your warranty repair.', 'warranty'],
  PARTS_QUOTE: ['Parts quote proposed', 'Review the proposed parts cost for your warranty repair.', 'payment'],
};

export function lifecycleSummary(kind) {
  return events[kind] ?? ['Service update', 'Check your service details.', 'case'];
}

export function lifecyclePath({ eventKind, requestId, bookingId, claimId }) {
  if (requestId) return '/requests?' + new URLSearchParams({ request: requestId });
  const booking = encodeURIComponent(bookingId);
  if (claimId && (eventKind.startsWith('WARRANTY_') || eventKind === 'PARTS_QUOTE')) {
    return `/warranties/${booking}/claims/${encodeURIComponent(claimId)}/tracking`;
  }
  if (claimId || eventKind === 'WARRANTY_ACTIVE') return '/warranties#' + booking;
  return `/bookings/${booking}/tracking`;
}
