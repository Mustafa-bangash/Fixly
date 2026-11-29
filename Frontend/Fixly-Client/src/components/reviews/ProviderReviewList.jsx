import { useEffect, useState } from 'react';
import { getProviderReviews } from '../../api/reviewApi.js';
import ReviewCard from './ReviewCard.jsx';
import { ratingText } from '../../utils/reviews.js';

const button = 'rounded-lg border border-line px-3 py-2 text-sm font-semibold text-brand disabled:opacity-50';

export default function ProviderReviewList({ providerId }) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    getProviderReviews(providerId, page, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ providerId, page, attempt, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ providerId, page, attempt, error: true });
    });
    return () => controller.abort();
  }, [providerId, page, attempt]);

  if (!result || result.providerId !== providerId || result.page !== page || result.attempt !== attempt) {
    return <p role="status" className="text-sm text-muted">Loading reviews…</p>;
  }
  if (result.error) return <div className="space-y-2">
    <p role="alert" className="text-sm">Unable to load reviews.</p>
    <button type="button" className={button} onClick={() => setAttempt(value => value + 1)}>Retry</button>
  </div>;
  const { rating, reviews, pagination } = result.data;
  return (
    <div className="space-y-3">
      <p className="font-semibold text-navy">{ratingText(rating)}</p>
      {reviews.map(review => <ReviewCard key={review.id} review={review} />)}
      {pagination.totalPages > 1 && <nav aria-label="Review pages" className="flex items-center gap-3">
        <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="text-sm">Page {page} of {pagination.totalPages}</span>
        <button type="button" className={button} disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
    </div>
  );
}
