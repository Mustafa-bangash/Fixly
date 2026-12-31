import { useEffect, useRef, useState } from 'react';
import { getBookingReview, submitBookingReview } from '../../api/reviewApi.js';
import CameraPhotoCapture from '../photos/CameraPhotoCapture.jsx';
import ReviewCard from './ReviewCard.jsx';
import { reviewTags } from '../../utils/reviews.js';

const ratingMeanings = ['Very poor', 'Poor', 'Average', 'Good', 'Excellent'];
const secondary = 'min-h-11 rounded-lg border border-navy/40 px-3 py-2 text-sm font-semibold text-navy hover:bg-page disabled:opacity-50';
const primary = 'min-h-11 rounded-lg bg-brand hover:enabled:bg-navy px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';

export default function BookingReviewActions({ bookingId, onSaved, checkout = false }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState(null);
  const [stars, setStars] = useState(0);
  const [writtenReview, setWrittenReview] = useState('');
  const [feedbackTouched, setFeedbackTouched] = useState(false);
  const [tagsTouched, setTagsTouched] = useState(false);
  const [tags, setTags] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
  const uploading = useRef(false);
  const previews = useRef(new Set());
  const lifetime = useRef(null);
  const submissionKey = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    getBookingReview(bookingId, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ bookingId, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ bookingId, error: true });
    });
    return () => controller.abort();
  }, [bookingId, attempt]);

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, []);

  function change(update) {
    submissionKey.current = null;
    setError('');
    update();
  }

  function selectPhotos(event) {
    const selected = Array.from(event.target.files);
    event.target.value = '';
    addPhotos(selected);
  }

  function addPhotos(selected) {
    if (busy || !selected.length) return;
    if (selected.length + photos.length > 5) return setError('Select up to 5 photos. Remove a photo to add another.');
    if (selected.some(file => file.size > 5 * 1024 * 1024)) return setError('Each photo must be 5 MB or smaller.');
    if (selected.some(file => !file.size || !(file.type ? /^image\/(jpeg|png|webp)$/i.test(file.type) : /\.(jpe?g|png|webp)$/i.test(file.name)))) {
      return setError('Choose valid JPEG, PNG or WebP photos.');
    }
    const added = selected.map(file => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { file, preview };
    });
    change(() => setPhotos([...photos, ...added]));
  }

  function removePhoto(preview) {
    URL.revokeObjectURL(preview);
    previews.current.delete(preview);
    change(() => setPhotos(photos.filter(photo => photo.preview !== preview)));
  }

  function clearPhotos() {
    previews.current.forEach(url => URL.revokeObjectURL(url));
    previews.current.clear();
    setPhotos([]);
  }

  function savedReview(review) {
    setResult({ bookingId, data: { eligible: false, review } });
    setMode('submitted');
    clearPhotos();
    onSaved?.();
  }

  const length = [...writtenReview].length;
  const feedbackError = length > 1000 ? 'Use up to 1,000 characters.'
    : [...writtenReview.trim()].length < 10 ? 'Enter at least 10 characters, excluding surrounding spaces.'
      : (writtenReview.includes('\0') || /[\uD800-\uDFFF]/u.test(writtenReview)) ? 'Remove invalid characters from your feedback.' : '';
  const showFeedbackError = Boolean(feedbackError && (feedbackTouched || length > 1000));
  const showTagsError = !tags.length && tagsTouched;
  const valid = stars > 0 && !feedbackError && tags.length > 0;

  async function submit(event) {
    event.preventDefault();
    if (uploading.current) return;
    if (!valid) {
      setFeedbackTouched(true);
      setTagsTouched(true);
      return;
    }
    const signal = lifetime.current.signal;
    uploading.current = true;
    setProgress(null);
    setBusy(true);
    setError('');
    try {
      submissionKey.current ??= globalThis.crypto.randomUUID();
      const { review } = await submitBookingReview(bookingId, {
        stars, writtenReview, tags, photos: photos.map(photo => photo.file),
      }, submissionKey.current, signal, ({ loaded, total }) => {
        if (!signal.aborted && total) setProgress(Math.round(100 * loaded / total));
      });
      if (!signal.aborted) savedReview(review);
    } catch (failure) {
      if (signal.aborted) return;
      if (failure.response?.status === 409) {
        const saved = await getBookingReview(bookingId, signal).catch(() => null);
        if (signal.aborted) return;
        if (saved?.review) {
          savedReview(saved.review);
          return;
        }
      }
      setError(failure.response?.data?.message || 'Unable to save the review. Please try again.');
    } finally {
      uploading.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  if (result?.bookingId !== bookingId) return null;
  if (result.error) return <button type="button" className={secondary} onClick={() => setAttempt(attempt + 1)}>Retry loading review</button>;
  const { eligible, review } = result.data;
  if (review) return (
    <section aria-label="Your review" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="font-semibold text-navy">
          {mode === 'submitted' ? 'Review submitted' : 'Your review'} · {review.stars} out of 5
        </p>
        <button type="button" className="min-h-11 font-semibold text-navy underline underline-offset-4" aria-expanded={mode === 'view'}
          onClick={() => {
            if (mode !== 'view') setAttempt(value => value + 1);
            setMode(mode === 'view' ? null : 'view');
          }}>{mode === 'view' ? 'Hide Review' : 'View Review'}</button>
      </div>
      {mode === 'view' && <ReviewCard review={review} />}
    </section>
  );
  if (!eligible || mode === 'skipped') return null;
  if (mode !== 'write') return (
    <section className="space-y-3">
      {checkout && <h2 className="text-lg font-bold text-navy">Rate your experience</h2>}
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" className={primary} onClick={() => setMode('write')}>Write a review</button>
        <button type="button" className={secondary} onClick={() => setMode('skipped')}>Skip for now</button>
      </div>
    </section>
  );
  return (
    <form aria-label="Rate and review your provider" aria-busy={busy} className="min-w-0 space-y-4 text-sm text-navy" onSubmit={submit}>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="text-lg font-bold">Rate your experience</legend>
        <p className="text-muted">To submit a review, choose a rating, write feedback and select at least one tag.</p>
        <div className="grid max-w-[280px] grid-cols-5 gap-y-1">
          {[1, 2, 3, 4, 5].map(value => (
            <label key={value} className="relative cursor-pointer">
              <input type="radio" name={`stars-${bookingId}`} value={value} required checked={stars === value}
                aria-label={`${value} ${value === 1 ? 'star' : 'stars'} — ${ratingMeanings[value - 1]}`} className="peer sr-only"
                onChange={() => change(() => setStars(value))} />
              <span className="grid min-h-12 place-items-center rounded-lg hover:bg-brand-light peer-focus-visible:outline-2 peer-focus-visible:outline-navy">
                <svg aria-hidden="true" viewBox="0 0 24 24" className={`w-full max-w-10 ${value <= stars ? 'text-brand' : 'text-muted'}`}
                  fill={value <= stars ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                  <path d="m12 2 3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.75 5.82 21 7 14.14 2 9.27l6.91-1.01Z" />
                </svg>
              </span>
            </label>
          ))}
          <p role="status" className="col-span-full text-center font-medium">
            {stars ? `${stars} ${stars === 1 ? 'star' : 'stars'} — ${ratingMeanings[stars - 1]}` : 'Select a rating'}
          </p>
        </div>
        <label className="block">
          <span className="flex flex-wrap justify-between gap-x-2 font-semibold">Written feedback (10–1,000 characters)
            <span className={length > 1000 ? 'text-danger' : 'font-normal text-muted'}>{length} / 1,000</span>
          </span>
          <textarea rows="3" value={writtenReview} placeholder="Tell us about your experience..."
            required onBlur={() => setFeedbackTouched(true)} aria-invalid={showFeedbackError}
            aria-describedby={showFeedbackError ? `feedback-error-${bookingId}` : undefined} onChange={event => change(() => setWrittenReview(event.target.value))}
            className="mt-2 block w-full rounded-lg border border-line bg-white p-3 text-base text-ink placeholder:text-muted focus:outline-2 focus:outline-brand" />
        </label>
        {showFeedbackError && <p id={`feedback-error-${bookingId}`} role="alert" className="text-danger">{feedbackError}</p>}
        <fieldset className="min-w-0" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setTagsTouched(true);
        }} aria-describedby={showTagsError ? `tags-error-${bookingId}` : undefined}>
          <legend className="font-semibold">Feedback tags</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(reviewTags).map(([tag, label]) => (
              <label key={tag} className="relative cursor-pointer">
                <input type="checkbox" className="peer sr-only" value={tag} checked={tags.includes(tag)} onChange={() => change(() => {
                  setTagsTouched(true);
                  setTags(tags.includes(tag) ? tags.filter(value => value !== tag) : [...tags, tag]);
                })} />
                <span className="inline-flex min-h-11 items-center rounded-full border border-line px-3 font-medium hover:border-brand peer-checked:border-brand peer-checked:bg-brand peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-navy">{label}</span>
              </label>
            ))}
          </div>
          {showTagsError && <p id={`tags-error-${bookingId}`} role="alert" className="mt-2 text-danger">Select at least one feedback tag.</p>}
        </fieldset>
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-semibold">Photos (optional, up to 5)</legend>
          {photos.length < 5 && <div className="flex flex-wrap gap-2 [&>div:has(video)]:w-full">
            <label className="relative cursor-pointer">
              <input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={selectPhotos} className="peer sr-only" />
              <span className={`${secondary} inline-flex items-center peer-focus-visible:outline-2 peer-focus-visible:outline-navy`}>Add photos</span>
            </label>
            {!busy && <CameraPhotoCapture button={secondary} onPhoto={photo => addPhotos([photo])} />}
          </div>}
          {photos.length > 0 && <ul className="flex flex-wrap gap-2">
            {photos.map(({ file, preview }, index) => (
              <li key={preview} className="w-20">
                <img src={preview} alt={`Selected photo ${index + 1}`} className="size-20 rounded-lg border border-line object-cover" />
                <span className="sr-only">{file.name}</span>
                <button type="button" aria-label={`Remove photo ${index + 1}`} className="min-h-11 w-full font-semibold text-danger"
                  onClick={() => removePhoto(preview)}>Remove</button>
              </li>
            ))}
          </ul>}
        </fieldset>
      </fieldset>
      <p className="text-muted">Published reviews and photos are public. Don’t include private information.</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {busy && progress !== null && progress < 100 && <p role="status">Uploading photos… {progress}%</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="submit" className={primary} disabled={busy || !valid}>{busy ? 'Saving…' : 'Submit review'}</button>
        <button type="button" className={secondary} disabled={busy} onClick={() => { clearPhotos(); setMode('skipped'); }}>Skip for now</button>
      </div>
    </form>
  );
}
