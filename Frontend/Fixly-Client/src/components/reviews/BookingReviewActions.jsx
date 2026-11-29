import { useEffect, useRef, useState } from 'react';
import { getBookingReview, submitBookingReview } from '../../api/reviewApi.js';
import CameraPhotoCapture from '../photos/CameraPhotoCapture.jsx';
import ReviewCard from './ReviewCard.jsx';
import { reviewTags } from '../../utils/reviews.js';

const secondary = 'rounded-lg border border-line px-3 py-2 text-sm font-semibold text-brand disabled:opacity-50';
const primary = 'rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';

export default function BookingReviewActions({ bookingId, onSaved }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState(null);
  const [stars, setStars] = useState(0);
  const [writtenReview, setWrittenReview] = useState('');
  const [tags, setTags] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
    if (busy) return;
    if (selected.length + photos.length > 5 || selected.some(photo => photo.size > 5 * 1024 * 1024 || !photo.size)) {
      setError('Select up to 5 photos of 5 MiB each.');
      return;
    }
    change(() => setPhotos([...photos, ...selected]));
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || !stars) return;
    if ([...writtenReview].length > 1000) {
      setError('Written feedback can contain up to 1,000 characters.');
      return;
    }
    const signal = lifetime.current.signal;
    setBusy(true);
    setError('');
    try {
      submissionKey.current ??= globalThis.crypto.randomUUID();
      const { review } = await submitBookingReview(bookingId, { stars, writtenReview, tags, photos }, submissionKey.current, signal);
      if (signal.aborted) return;
      setResult({ bookingId, data: { eligible: false, review } });
      setMode('view');
      setPhotos([]);
      onSaved?.();
    } catch (failure) {
      if (signal.aborted) return;
      if (failure.response?.status === 409) {
        const saved = await getBookingReview(bookingId, signal).catch(() => null);
        if (signal.aborted) return;
        if (saved?.review) {
          setResult({ bookingId, data: saved });
          setMode('view');
          setPhotos([]);
          onSaved?.();
          return;
        }
      }
      setError(failure.response?.data?.message || 'Unable to save the review. Please try again.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  if (result?.bookingId !== bookingId) return null;
  if (result.error) return <button type="button" className={secondary} onClick={() => setAttempt(attempt + 1)}>Retry loading review</button>;
  const { eligible, review } = result.data;
  if (review) return <section aria-label="Your review" className="space-y-3">
    <button type="button" className={secondary} aria-expanded={mode === 'view'}
      onClick={() => {
        if (mode !== 'view') setAttempt(value => value + 1);
        setMode(mode === 'view' ? null : 'view');
      }}>{mode === 'view' ? 'Hide Review' : 'View Review'}</button>
    {mode === 'view' && <ReviewCard review={review} />}
  </section>;
  if (!eligible || mode === 'skipped') return null;
  if (mode !== 'write') return <div className="flex flex-wrap gap-2">
    <button type="button" className={primary} onClick={() => setMode('write')}>Rate &amp; Review</button>
    <button type="button" className={secondary} onClick={() => setMode('skipped')}>Skip for Now</button>
  </div>;
  return (
    <form aria-label="Rate and review your provider" className="space-y-3 text-sm" onSubmit={submit}>
      <p>Other customers can see your rating, feedback, tags and photos. Leave out contact details, addresses and other private information.</p>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="font-semibold">Rating</legend>
        <div className="flex flex-wrap gap-3">
          {[1, 2, 3, 4, 5].map(value => <label key={value} className="flex items-center gap-1">
            <input type="radio" name={`stars-${bookingId}`} value={value} required checked={stars === value}
              onChange={() => change(() => setStars(value))} />
            {value} {value === 1 ? 'star' : 'stars'}
          </label>)}
        </div>
        <label className="block">Written feedback (optional)
          <textarea rows="4" value={writtenReview} onChange={event => change(() => setWrittenReview(event.target.value))}
            className="mt-1 block w-full rounded-lg border border-line p-2" />
        </label>
        <p className="text-muted">{[...writtenReview].length} / 1,000 characters</p>
        <fieldset>
          <legend>Feedback tags (optional)</legend>
          <div className="flex flex-wrap gap-3">
            {Object.entries(reviewTags).map(([tag, label]) => <label key={tag} className="flex items-center gap-1">
              <input type="checkbox" checked={tags.includes(tag)} onChange={() => change(() =>
                setTags(tags.includes(tag) ? tags.filter(value => value !== tag) : [...tags, tag]))} />{label}
            </label>)}
          </div>
        </fieldset>
        <label className="block">Photos (optional, up to 5 of 5 MiB each)
          <input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={selectPhotos} className="mt-1 block max-w-full" />
        </label>
        {!busy && photos.length < 5 && <CameraPhotoCapture button={secondary}
          onPhoto={photo => addPhotos([photo])} />}
        {photos.length > 0 && <ul className="space-y-1">
          {photos.map((photo, index) => <li key={`${index}-${photo.name}`} className="flex flex-wrap items-center gap-2">
            <span className="wrap-break-word">{photo.name}</span>
            <button type="button" className={secondary} onClick={() => change(() => setPhotos(photos.filter((_, i) => i !== index)))}>
              Remove photo {index + 1}
            </button>
          </li>)}
        </ul>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={busy || !stars}>{busy ? 'Saving…' : 'Submit Review'}</button>
        <button type="button" className={secondary} disabled={busy} onClick={() => setMode('skipped')}>Skip for Now</button>
      </div>
    </form>
  );
}
