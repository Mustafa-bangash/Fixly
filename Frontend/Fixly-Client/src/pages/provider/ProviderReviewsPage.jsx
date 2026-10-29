const MOCK_REVIEWS = [
  { id: 1, cust: 'Sara K.', rating: 5, date: '2 months ago', service: 'AC not cooling', text: 'Fixed the cooling problem the same day and explained everything clearly.' },
  { id: 2, cust: 'Hamza R.', rating: 5, date: '4 months ago', service: 'AC gas refilling', text: 'On time and polite. Very professional service.' },
  { id: 3, cust: 'Ayesha M.', rating: 4, date: '6 months ago', service: 'AC installation', text: 'Good work, arrived a little late but quality was excellent.' },
  { id: 4, cust: 'Imran S.', rating: 5, date: '7 months ago', service: 'AC servicing', text: 'Clean work and a fair price. Would highly recommend.' },
  { id: 5, cust: 'Farah N.', rating: 5, date: '9 months ago', service: 'AC not cooling', text: 'Very professional. Fixed everything quickly.' },
  { id: 6, cust: 'Zain A.', rating: 4, date: '10 months ago', service: 'AC leaking water', text: 'Solved the leak quickly. Good communication throughout.' },
];

const RATING_BREAKDOWN = [
  { stars: 5, pct: 80 },
  { stars: 4, pct: 14 },
  { stars: 3, pct: 4 },
  { stars: 2, pct: 1 },
  { stars: 1, pct: 1 },
];

function StarRow({ rating, max = 5 }) {
  return (
    <span className="text-yellow-400 text-base tracking-tight" aria-label={`${rating} out of ${max} stars`}>
      {Array.from({ length: max }).map((_, i) => (
        <span key={i}>{i < rating ? '★' : '☆'}</span>
      ))}
    </span>
  );
}

function getInitials(name) {
  return name
    .split(' ')
    .map((n) => n.charAt(0).toUpperCase())
    .join('')
    .slice(0, 2);
}

export default function ProviderReviewsPage() {
  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-navy">Ratings &amp; Reviews</h1>
        <p className="mt-1 text-muted">See what customers are saying about your work.</p>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-6 rounded-xl border border-line bg-white p-6 shadow-2xs items-center">
        {/* Average */}
        <div className="text-center sm:border-r sm:border-line sm:pr-8">
          <p className="text-6xl font-bold text-navy">4.8</p>
          <p className="mt-1 text-2xl text-yellow-400">★★★★★</p>
          <p className="mt-1 text-sm text-muted">132 reviews</p>
        </div>

        {/* Breakdown */}
        <div className="space-y-2 sm:pl-4">
          {RATING_BREAKDOWN.map(({ stars, pct }) => (
            <div key={stars} className="flex items-center gap-3">
              <span className="text-xs font-semibold text-muted w-10 shrink-0 text-right">{stars} ★</span>
              <div className="flex-1 h-2.5 rounded-full bg-page overflow-hidden">
                <div
                  className="h-full rounded-full bg-yellow-400 transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-xs font-semibold text-muted w-8 shrink-0">{pct}%</span>
            </div>
          ))}
        </div>
      </div>

      {/* Review List */}
      <div className="space-y-4">
        {MOCK_REVIEWS.map((review) => (
          <div key={review.id} className="rounded-xl border border-line bg-white p-5 shadow-2xs space-y-3">
            <div className="flex items-start gap-3">
              {/* Avatar */}
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy text-white text-sm font-bold">
                {getInitials(review.cust)}
              </div>

              {/* Meta */}
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-navy">{review.cust}</p>
                  <p className="text-xs text-muted">{review.date}</p>
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <StarRow rating={review.rating} />
                  <span className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand">
                    {review.service}
                  </span>
                </div>
              </div>
            </div>

            {/* Review Text */}
            <p className="text-sm text-ink leading-relaxed">{review.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
