import { useEffect, useState } from 'react';
import api from '../../api/axiosInstance.js';
import { providerScoreText } from '../../utils/customerRequests.js';
import { ratingText } from '../../utils/reviews.js';

export default function ProviderScoreProfile({ providerId }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get(`/providers/${encodeURIComponent(providerId)}/score`, { signal: controller.signal }).then(({ data }) => {
      if (!data || !['SCORED', 'NEW_PROVIDER'].includes(data.status) ||
          providerScoreText(data) === 'Provider Score unavailable' ||
          !Number.isSafeInteger(data.completedJobCount) || data.completedJobCount < 0 ||
          !Number.isSafeInteger(data.rating?.count) || data.rating.count < 0 ||
          !(data.rating.count === 0 ? data.rating.average === null :
            Number.isFinite(data.rating.average) && data.rating.average >= 1 && data.rating.average <= 5)) {
        throw new Error('Invalid provider score');
      }
      if (!controller.signal.aborted) setState({ providerId, attempt, data });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ providerId, attempt, error: error.response?.status === 401
        ? 'Your session has expired. Please sign in again.' : 'Provider performance unavailable. Please try again.' });
    });
    return () => controller.abort();
  }, [providerId, attempt]);
  const current = state?.providerId === providerId && state.attempt === attempt;
  if (!current) return <p role="status" className="text-sm text-muted">Loading provider performance…</p>;
  if (state.error) return <div role="alert" className="space-y-2 text-sm text-muted">
    <p>{state.error}</p>
    <button type="button" className="font-semibold text-brand underline" onClick={() => setAttempt(value => value + 1)}>Retry provider performance</button>
  </div>;
  return <div className="space-y-1 text-sm">
    <p className="font-semibold text-navy">{providerScoreText(state.data)}</p>
    <p>{ratingText(state.data.rating)}</p>
    <p>{state.data.completedJobCount} jobs completed</p>
  </div>;
}
