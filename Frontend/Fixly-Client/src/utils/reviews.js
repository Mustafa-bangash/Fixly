export const ratingMeanings = ['Very poor', 'Poor', 'Average', 'Good', 'Excellent'];

export const reviewTags = {
  QUALITY_WORK: 'Quality work',
  ON_TIME: 'On time',
  CLEAR_COMMUNICATION: 'Clear communication',
  PROFESSIONAL: 'Professional',
  POOR_QUALITY: 'Poor quality',
  LATE_ARRIVAL: 'Late arrival',
  POOR_COMMUNICATION: 'Poor communication',
  UNPROFESSIONAL: 'Unprofessional',
};

export function ratingText(rating) {
  if (!rating?.count) return 'No Reviews Yet';
  return `★ ${rating.average.toLocaleString(undefined, { maximumFractionDigits: 2 })} · ${rating.count} ${rating.count === 1 ? 'review' : 'reviews'}`;
}

