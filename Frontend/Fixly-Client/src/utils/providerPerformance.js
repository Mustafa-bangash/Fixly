const count = value => Number.isSafeInteger(value) && value >= 0;
const percent = value => Number.isFinite(value) && value >= 0 && value <= 100;
const progress = value => value && count(value.current) && Number.isSafeInteger(value.required) && value.required > 0;

// Validate the API contract for display; eligibility and scores remain server decisions.
export function validProviderPerformance(data) {
  if (!data || !count(data.completedJobCount) || !count(data.rating?.count) ||
      !(data.rating.count === 0 ? data.rating.average === null :
        Number.isFinite(data.rating.average) && data.rating.average >= 1 && data.rating.average <= 5) ||
      !data.metrics || !count(data.metrics.outcomeJobCount) ||
      !(data.rating.count === 0 ? data.metrics.ratingPercent === null : percent(data.metrics.ratingPercent)) ||
      !(data.metrics.outcomeJobCount === 0 ? data.metrics.outcomePercent === null : percent(data.metrics.outcomePercent)) ||
      data.metrics.completionRate !== null || !data.weights ||
      data.weights.ratings !== 0.625 || data.weights.outcomes !== 0.375 || data.weights.completionRate !== 0 ||
      !progress(data.eligibility?.completedJobsWithOutcomes) || !progress(data.eligibility?.validRatings)) return false;
  return data.status === 'SCORED'
    ? percent(data.score) && data.eligibility.eligible === true
    : data.status === 'NEW_PROVIDER' && data.score === null && data.eligibility.eligible === false;
}

export const performanceNumber = value => value.toLocaleString(undefined, { maximumFractionDigits: 2 });

export function performanceError(error) {
  if (error.response?.status === 401) return 'Your session has expired. Please sign in again.';
  if (error.response?.status === 403) return 'Performance is available to provider accounts only.';
  if (error.response?.status === 404) return 'Your provider performance is unavailable.';
  return 'Unable to load provider performance. Please try again.';
}
