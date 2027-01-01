import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { getProviderReviews } from '../../api/reviewApi.js';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ratingMeanings, reviewTags } from '../../utils/reviews.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';
const button = 'min-h-11 rounded-lg border border-line bg-white px-4 text-sm font-semibold text-navy hover:bg-page disabled:opacity-50';
const levels = [5, 4, 3, 2, 1];
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium' });
const decimal = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 });
const star = 'M12 2.3l3 6.2 6.9 1-5 4.9 1.2 6.9-6.1-3.2-6.1 3.2 1.2-6.9-5-4.9 6.9-1Z';

function Stars({ value, large = false }) {
  return <span role="img" aria-label={decimal.format(value) + ' out of 5 stars'}
    className={'inline-flex gap-0.5 text-[#996610] ' + (large ? 'text-2xl' : 'text-lg')}>
    {ratingMeanings.map((meaning, index) => {
      const fill = Math.max(0, Math.min(1, value - index));
      return <svg key={meaning} aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24"
        stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" fill="none">
        <path d={star} />
        {fill > 0 && <path d={star} fill="currentColor" style={{ clipPath: 'inset(0 ' + (1 - fill) * 100 + '% 0 0)' }} />}
      </svg>;
    })}
  </span>;
}

function RatingOverview({ rating, distribution }) {
  return <section aria-label="Customer rating" className={panel + ' grid items-center gap-5 sm:grid-cols-[2fr_3fr] sm:gap-8'}>
    <div className="flex flex-col items-center gap-1">
      <h2 className="text-sm font-semibold">Customer rating</h2>
      <p className="text-muted"><strong className="text-4xl font-bold tracking-tight text-navy">{decimal.format(rating.average)}</strong> / 5</p>
      <Stars value={rating.average} large />
      <p className="text-sm text-muted">{rating.count.toLocaleString()} {rating.count === 1 ? 'review' : 'reviews'}</p>
    </div>
    {distribution && <ol aria-label="Rating distribution" className="space-y-1.5 text-sm tabular-nums sm:border-l sm:border-line sm:pl-8">
      {levels.map(level => {
        const count = distribution[level - 1];
        return <li key={level} className="flex items-center gap-3">
          <span className="w-14 font-semibold">{level} {level === 1 ? 'star' : 'stars'}</span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-navy-light" aria-hidden="true">
            <span className="block h-full rounded-full bg-[#af791a]" style={{ width: (100 * count / rating.count) + '%' }} />
          </span>
          <span className="min-w-7 text-right text-muted">{count.toLocaleString()}</span>
        </li>;
      })}
    </ol>}
  </section>;
}

function ReviewPhotos({ photos, reload }) {
  const dialog = useRef(null);
  const [preview, setPreview] = useState(null);
  const [failed, setFailed] = useState(false);
  return <div className="space-y-2">
    <ul aria-label="Review photos" className="flex flex-wrap gap-2">
      {photos.map(({ url }, index) => <li key={index}>
        <button type="button" className="block rounded-lg" aria-label={'View review photo ' + (index + 1)}
          onClick={() => { setPreview(index); dialog.current.showModal(); }}>
          <img src={url} alt={'Review photo ' + (index + 1)} referrerPolicy="no-referrer" loading="lazy"
            className="size-16 rounded-lg border border-line object-cover sm:size-20" onError={() => setFailed(true)} />
        </button>
      </li>)}
    </ul>
    {failed && <p role="alert">A photo could not be loaded. <button className={button} onClick={reload}>Reload photos</button></p>}
    <dialog ref={dialog} aria-label="Review photo" onClose={() => setPreview(null)}
      className="fixed inset-0 m-auto max-h-[94dvh] w-[94vw] max-w-5xl rounded-xl bg-white p-3 backdrop:bg-black/70">
      <div className="mb-2 flex items-center justify-between gap-2 font-semibold text-navy">
        {preview !== null && <span>Photo {preview + 1} of {photos.length}</span>}
        <button type="button" className={button} onClick={() => dialog.current.close()}>Close</button>
      </div>
      {preview !== null && <img src={photos[preview].url} alt={'Review photo ' + (preview + 1)} referrerPolicy="no-referrer"
        className="max-h-[76dvh] w-full object-contain" onError={() => { dialog.current.close(); setFailed(true); }} />}
    </dialog>
  </div>;
}

function ReceivedReview({ review, reload }) {
  const tags = review.tags?.filter(tag => Object.hasOwn(reviewTags, tag));
  const label = review.verifiedBooking ? 'Verified customer' : 'Customer';
  return <article className={panel + ' space-y-3 text-sm text-muted [overflow-wrap:anywhere]'}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-navy-light font-semibold text-navy">
          {review.verifiedBooking ? 'VC' : 'C'}
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-navy">{label}</h3>
          <p className="flex flex-wrap gap-x-3">
            {review.serviceName && <span>{review.serviceName}</span>}
            <time dateTime={review.createdAt}>{date.format(new Date(review.createdAt))}</time>
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Stars value={review.stars} />
        <span className="font-semibold text-navy">{ratingMeanings[review.stars - 1]}</span>
      </div>
    </header>
    {review.writtenReview?.trim() && <p className="whitespace-pre-wrap leading-relaxed">{review.writtenReview}</p>}
    {tags?.length > 0 && <ul aria-label="Feedback tags" className="flex flex-wrap gap-2">
      {tags.map(tag => <li key={tag} className="rounded-full bg-page px-3 py-1 text-xs font-medium text-navy">{reviewTags[tag]}</li>)}
    </ul>}
    {review.photos?.length > 0 && <ReviewPhotos photos={review.photos} reload={reload} />}
  </article>;
}

function checkPage({ rating, distribution, reviews, pagination }, page, stars) {
  if (!Number.isSafeInteger(rating?.count) || rating.count < 0 ||
      (rating.count === 0 ? rating.average !== null : !Number.isFinite(rating.average) || rating.average < 1 || rating.average > 5) ||
      !Array.isArray(reviews) || pagination?.page !== page || !Number.isSafeInteger(pagination.limit) || pagination.limit < 1 ||
      !Number.isSafeInteger(pagination.total) || pagination.total < 0 || pagination.totalPages !== Math.ceil(pagination.total / pagination.limit) ||
      reviews.length !== Math.max(0, Math.min(pagination.limit, pagination.total - (page - 1) * pagination.limit)) ||
      reviews.some(item => !levels.includes(item.stars) || (stars && item.stars !== stars) || !Number.isFinite(Date.parse(item.createdAt)))) {
    throw new Error('Invalid review page');
  }
  if (distribution != null && (!Array.isArray(distribution) || distribution.length !== 5 ||
      distribution.some(count => !Number.isSafeInteger(count) || count < 0) ||
      distribution.reduce((sum, count) => sum + count, 0) !== rating.count)) throw new Error('Invalid review counts');
  if (pagination.total !== (stars ? distribution?.[stars - 1] : rating.count)) throw new Error('Inconsistent review count');
}

function CustomerReviews() {
  const [page, setPage] = useState(1);
  const [stars, setStars] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const heading = useRef(null);
  const key = [page, stars, attempt].join('-');
  const reload = () => setAttempt(value => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getProviderReviews(undefined, page, signal, stars).then(data => {
      if (signal.aborted) return;
      checkPage(data, page, stars);
      setResult({ key, ...data });
    }).catch(() => {
      if (!signal.aborted) setResult({ key, error: true });
    });
    return () => controller.abort();
  }, [key, page, stars]);

  function changePage(next) {
    setPage(next);
    heading.current?.focus();
  }
  function filter(value) {
    setStars(value);
    setPage(1);
  }
  const loading = result?.key !== key;
  if (loading && !result?.rating?.count) return <p role="status" className={panel + ' text-muted'}>Loading reviews…</p>;
  if (result.error) return <div role="alert" className={panel + ' space-y-3'}>
    <p>Unable to load reviews.</p><button className={button} onClick={reload}>Retry</button>
  </div>;
  const { rating, distribution, reviews, pagination } = result;
  if (!rating.count) return <section role="status" className={panel + ' text-center'}>
    <div className="mx-auto max-w-md space-y-2 py-5">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="mx-auto mb-4 size-14 rounded-full bg-amber-50 p-3 text-[#996610]"
        fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d={star} /></svg>
      <h2 className="text-xl font-bold">No reviews yet</h2>
      <p className="text-sm leading-relaxed text-muted">Ratings and feedback from your customers will appear here after they submit a review.</p>
    </div>
  </section>;
  return <>
    <RatingOverview rating={rating} distribution={distribution} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-xl font-bold">Customer reviews</h2>
      {(stars || distribution?.filter(Boolean).length > 1) ? <select aria-label="Filter reviews by rating"
        className={button + ' max-sm:w-full'} value={stars} onChange={event => filter(Number(event.target.value))}>
        <option value={0}>All ratings</option>
        {levels.filter(level => distribution?.[level - 1] || stars === level).map(level =>
          <option key={level} value={level}>{level} {level === 1 ? 'star' : 'stars'}</option>)}
      </select> : null}
    </div>
    {loading ? <p role="status" className={panel + ' text-muted'}>Loading reviews…</p>
      : !reviews.length ? <div role="status" className={panel + ' space-y-3'}>
        <p>No reviews on this page.</p><button className={button} onClick={() => filter(0)}>Show all reviews</button>
      </div> : <>
        <div className="space-y-3">{reviews.map(review => <ReceivedReview key={review.id} review={review} reload={reload} />)}</div>
        {pagination.totalPages > 1 && <nav aria-label="Review pages" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <button className={button} disabled={page === 1} onClick={() => changePage(page - 1)}>Previous</button>
          <span>Page {page} of {pagination.totalPages}</span>
          <button className={button} disabled={page >= pagination.totalPages} onClick={() => changePage(page + 1)}>Next</button>
        </nav>}
      </>}
  </>;
}

export default function ProviderReviewsPage() {
  const user = useSelector(selectCurrentUser);
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand">
    <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Ratings &amp; reviews</h1>
    {user && <CustomerReviews key={user.id} />}
  </div>;
}
