import { useEffect, useRef, useState } from 'react';
import { getRepairEvidence, recordServiceOutcome, serviceOutcomeLabels, startBooking } from '../../api/bookingApi.js';
import CameraPhotoCapture from '../../components/photos/CameraPhotoCapture.jsx';
import { requestDate } from '../../utils/customerRequests.js';

const maxPhotos = 5;
const maxBytes = 5 * 1024 * 1024;
const formats = ['image/jpeg', 'image/png', 'image/webp'];
const inputClass = 'mt-1 block w-full rounded-lg border border-line p-2 text-sm';
const allowedPhoto = file => formats.includes(file.type) ||
  (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name));

export function RepairEvidenceForm({ booking, button, onSaved, onAccessFailure, onRefresh, after = false, onSubmitEvidence, startLabel }) {
  const [outcome, setOutcome] = useState('');
  const stage = after ? 'after' : 'before';
  const title = after ? 'After-repair' : 'Before-repair';
  const descriptionLabel = after ? 'Final repair description' : 'Initial problem description';
  const action = after ? 'Submit Service Outcome' : startLabel ?? 'Start Job';
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
  const upload = useRef(null);
  const urls = useRef(new Set());
  const key = useRef(null);

  useEffect(() => {
    const previews = urls.current;
    return () => {
      upload.current?.abort();
      previews.forEach(url => URL.revokeObjectURL(url));
      previews.clear();
    };
  }, []);

  function select(event) {
    const files = Array.from(event.currentTarget.files);
    event.currentTarget.value = '';
    addPhotos(files);
  }

  function addPhotos(files) {
    if (upload.current || !files.length) return;
    if (files.length + photos.length > maxPhotos) return setError('Choose up to five photos. Remove a photo to add another.');
    if (files.some(file => !allowedPhoto(file) || !file.size)) return setError('Choose valid JPEG, PNG or WebP photos.');
    if (files.some(file => file.size > maxBytes)) return setError('Each photo must be 5 MB or smaller.');
    const selected = files.map(file => {
      const preview = URL.createObjectURL(file);
      urls.current.add(preview);
      return { file, preview };
    });
    key.current = null;
    setError('');
    setPhotos([...photos, ...selected]);
  }

  function remove(preview) {
    URL.revokeObjectURL(preview);
    urls.current.delete(preview);
    key.current = null;
    setError('');
    setPhotos(photos.filter(photo => photo.preview !== preview));
  }

  async function submit(event) {
    event.preventDefault();
    if (upload.current) return;
    if (!photos.length) return setError(`Add at least one ${stage}-repair photo.`);
    if (!description.trim() || description.trim().length > 1000) {
      return setError(after ? 'Enter a final repair description of 1–1,000 characters.'
        : 'Enter an initial problem description of 1–1,000 characters.');
    }
    if (after && !Object.hasOwn(serviceOutcomeLabels, outcome)) return setError('Select a service outcome.');
    const controller = new AbortController();
    upload.current = controller;
    key.current ??= crypto.randomUUID();
    setError('');
    setProgress({ percent: null });
    try {
      const evidence = {
        ...(after && { outcome }),
        key: key.current, description: description.trim(), photos: photos.map(photo => photo.file),
        onUploadProgress({ loaded, total }) {
          if (!controller.signal.aborted && total) setProgress({ percent: Math.min(100, Math.floor(loaded * 100 / total)) });
        },
      };
      const saved = await (onSubmitEvidence ? onSubmitEvidence(controller.signal, evidence) : after ? recordServiceOutcome(booking.id, controller.signal, evidence)
        : startBooking(booking.id, booking.requestId, controller.signal, evidence));
      if (!controller.signal.aborted) onSaved(saved);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const status = failure.response?.status;
      if ([401, 403, 404].includes(status)) return onAccessFailure(status);
      const message = failure.response?.data?.message;
      setError([400, 409, 413, 429, 503].includes(status) && typeof message === 'string'
        ? message : after ? 'Could not verify the service outcome. Check tracking and retry if needed.'
          : 'Could not verify that repair started. Check tracking and retry if needed.');
      if (!status || status === 409 || status >= 500) onRefresh();
    } finally {
      upload.current = null;
      if (!controller.signal.aborted) setProgress(null);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 border-t border-line pt-4" aria-labelledby={`${stage}-repair-title`}>
      <h3 id={`${stage}-repair-title`} className="font-semibold text-navy">{title} evidence</h3>
      <p className="text-sm text-muted">Add 1–5 JPEG, PNG or WebP photos, up to 5 MB each. {after ? 'Your photos and repair description are private.' : 'Starting the job saves this evidence privately.'}</p>
      <fieldset disabled={Boolean(progress)} className="space-y-3">
        <legend className="sr-only">Repair photos and description</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-sm font-semibold">Choose from gallery
            <input type="file" aria-label="Choose from gallery" className={inputClass} multiple accept={formats.join(',')} onChange={select} />
          </label>
          {!progress && photos.length < maxPhotos && <CameraPhotoCapture button={button}
            onPhoto={photo => addPhotos([photo])} />}
        </div>
        {photos.length > 0 && <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Selected photos">
          {photos.map(({ file, preview }, index) => (
            <li key={preview} className="min-w-0 space-y-1">
              <img src={preview} alt={`${title} preview ${index + 1}`} className="aspect-square w-full rounded-lg object-cover" />
              <p className="truncate text-xs">{file.name}</p>
              <button type="button" className={button} aria-label={`Remove photo ${index + 1}`} onClick={() => remove(preview)}>Remove</button>
            </li>
          ))}
        </ul>}
        <label className="block text-sm font-semibold">{descriptionLabel}
          <textarea required maxLength={1000} rows={4} className={inputClass} value={description}
            onChange={event => { key.current = null; setDescription(event.target.value); setError(''); }} />
        </label>
        {after && <label className="block text-sm font-semibold">Service outcome
          <select required className={inputClass} value={outcome}
            onChange={event => { key.current = null; setOutcome(event.target.value); setError(''); }}>
            <option value="">Select outcome</option>
            {Object.entries(serviceOutcomeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
      </fieldset>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {progress && <div className="space-y-1 text-sm" role="status">
        {progress.percent === 100 ? (after ? 'Saving service outcome…' : 'Saving evidence and starting repair…') : 'Uploading photos…'}
        {progress.percent !== 100 && <progress className="block w-full" max={100} value={progress.percent ?? undefined}
          aria-label="Photo upload progress" />}
      </div>}
      <button type="submit" className={button} disabled={Boolean(progress)}>{error ? `Retry ${action}` : action}</button>
    </form>
  );
}

export function SavedRepairEvidence({ bookingId, button, onAccessFailure, stage = 'before', compact = false }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [photoFailed, setPhotoFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getRepairEvidence(bookingId, controller.signal, stage).then(evidence => {
      if (!controller.signal.aborted) setResult({ attempt, evidence });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ attempt, error: true, status: error.response?.status });
    });
    return () => controller.abort();
  }, [attempt, bookingId, stage]);

  useEffect(() => {
    if ([401, 403, 404].includes(result?.status)) onAccessFailure(result.status);
  }, [onAccessFailure, result?.status]);

  const evidence = result?.attempt === attempt ? result.evidence : undefined;
  const failed = result?.attempt === attempt && result.error;
  if (compact) {
    if (evidence === null) return null;
    const label = stage === 'before' ? 'Before repair' : 'After repair';
    return <section className="min-w-0 space-y-2" aria-label={label}>
      <h3 className="font-semibold text-navy">{label}</h3>
      {failed ? <p role="alert">Could not load saved evidence.</p>
        : !evidence ? <p role="status">Loading evidence…</p> : <>
          <time className="block text-xs" dateTime={evidence.savedAt}>{savedTime.format(new Date(evidence.savedAt))}</time>
          <ul className="flex flex-wrap gap-2" aria-label={label + ' photos'}>
            {evidence.photos.map(photo => <EvidencePhoto key={photo.position} photo={photo}
              label={label + ' photo ' + photo.position} onError={() => setPhotoFailed(true)} />)}
          </ul>
          {evidence.description.trim() && <p className="whitespace-pre-wrap">{evidence.description}</p>}
        </>}
      {(failed || photoFailed) && <button type="button" className={button}
        onClick={() => { setPhotoFailed(false); setAttempt(value => value + 1); }}>Reload evidence photos</button>}
    </section>;
  }
  return (
    <section className="space-y-3 border-t border-line pt-4" aria-labelledby={`saved-${stage}-evidence-title`}>
      <h3 id={`saved-${stage}-evidence-title`} className="font-semibold text-navy">Saved {stage}-repair evidence</h3>
      {failed && <p role="alert" className="text-sm">Could not load the saved evidence.</p>}
      {evidence === undefined && !failed && <p role="status" className="text-sm">Loading evidence…</p>}
      {evidence === null && <p className="text-sm">No {stage}-repair evidence was recorded for this repair.</p>}
      {evidence && <>
        <p className="text-sm text-muted">Saved on <time dateTime={evidence.savedAt}>{requestDate(evidence.savedAt)}</time></p>
        <p className="whitespace-pre-wrap wrap-break-word text-sm">{evidence.description}</p>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Saved photos">
          {evidence.photos.map(({ position, url }) => <li key={position}>
            <img src={url} alt={`${stage === 'before' ? 'Before' : 'After'}-repair photo ${position}`} loading="lazy" referrerPolicy="no-referrer"
              className="aspect-square w-full rounded-lg object-contain" onError={() => setPhotoFailed(true)} />
          </li>)}
        </ul>
      </>}
      {(failed || photoFailed) && <button type="button" className={button}
        onClick={() => { setPhotoFailed(false); setAttempt(value => value + 1); }}>Reload evidence photos</button>}
    </section>
  );
}

const savedTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', hour12: true });

function EvidencePhoto({ photo, label, onError }) {
  const dialog = useRef(null);
  const [open, setOpen] = useState(false);
  return <li>
    <button type="button" className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      aria-label={'View ' + label} onClick={() => { setOpen(true); dialog.current.showModal(); }}>
      <img src={photo.url} alt={label} className="size-16 rounded-lg border border-line object-cover sm:size-20"
        referrerPolicy="no-referrer" onError={onError} />
    </button>
    <dialog ref={dialog} aria-label={label} onClose={() => setOpen(false)}
      className="fixed inset-0 m-auto max-h-[94dvh] w-[94vw] max-w-5xl rounded-xl bg-white p-3 backdrop:bg-black/70">
      <div className="mb-2 flex items-center justify-between gap-2 font-semibold text-navy">
        {label}
        <button type="button" className="min-h-11 rounded-lg border border-line px-4" onClick={() => dialog.current.close()}>Close</button>
      </div>
      {open && <img src={photo.url} alt={label} className="max-h-[76dvh] w-full object-contain"
        referrerPolicy="no-referrer" onError={() => { dialog.current.close(); onError(); }} />}
    </dialog>
  </li>;
}
