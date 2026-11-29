import { reviewTags } from '../../utils/reviews.js';

export default function ReviewCard({ review }) {
  return (
    <article className="space-y-3 rounded-xl border border-line p-4 text-sm">
      <p className="font-semibold text-navy">
        <span className="text-amber-700" aria-label={`${review.stars} out of 5 stars`}>{'★'.repeat(review.stars)}{'☆'.repeat(5 - review.stars)}</span>
        {' · '}<time dateTime={review.createdAt}>{new Date(review.createdAt).toLocaleDateString()}</time>
        {review.verifiedBooking && ' · Verified booking'}
      </p>
      {review.writtenReview && <p className="whitespace-pre-wrap wrap-break-word">{review.writtenReview}</p>}
      {review.tags.length > 0 && <ul aria-label="Feedback tags" className="flex flex-wrap gap-2">
        {review.tags.map(tag => <li key={tag} className="rounded-full bg-page px-3 py-1">{reviewTags[tag]}</li>)}
      </ul>}
      {review.photos.length > 0 && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {review.photos.map(({ url }, index) => <a key={url} href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={`Review photo ${index + 1}`} referrerPolicy="no-referrer"
            className="aspect-square w-full rounded-lg object-cover" />
        </a>)}
      </div>}
    </article>
  );
}
