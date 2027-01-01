import ServicePhoto from '../common/ServicePhoto.jsx';
import { useEffect, useRef, useState } from 'react';
import { getComplaintCategories, getComplaintInteractions, submitComplaint } from '../../api/complaintApi.js';
import { clearComplaintRetry, complaintCategoryLabels, complaintFailure, complaintFingerprint, complaintRetryKey, complaintTypes, complaintUuid, validateComplaintPhotos } from '../../utils/complaints.js';
import CameraPhotoCapture from '../photos/CameraPhotoCapture.jsx';
const secondary = 'min-h-11 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-brand hover:bg-page disabled:opacity-50';
const field = 'mt-1 block w-full rounded-lg border border-line bg-white p-3 text-navy focus:outline-2 focus:outline-brand';
const interactionTime = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short',
});
function interactionDate(row) {
  return Number.isFinite(Date.parse(row.occurredAt)) ? interactionTime.format(new Date(row.occurredAt)) : '';
}

function PrivacyNotice() {
  return <div id="complaint-privacy" className="grid grid-cols-[auto_1fr] items-start gap-x-2 gap-y-1 rounded-xl bg-page p-3 text-sm leading-5 text-muted sm:gap-x-3 sm:p-4">
    <svg aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
      <path d="M12 2 3.5 5.5V11c0 5.4 4.6 9 8.5 11 3.9-2 8.5-5.6 8.5-11V5.5Z M8.5 12l2.5 2.5 4.5-5" />
    </svg>
    <p className="font-semibold text-navy">Private to you and authorized Fixly staff</p>
    <p className="col-span-full sm:col-span-1 sm:col-start-2">This won’t change a booking, payment, warranty or account. Raise payment or outcome concerns in the booking and warranty issues in the claim.</p>
  </div>;
}

export function PhotoPreview({ photo, index, onRemove, compact = false }) {
  const image = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(photo);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  if (compact) return <li className="relative">
    <img ref={image} alt={'Supporting photo ' + (index + 1)} className="size-24 rounded-xl border border-line object-cover" />
    <button type="button" aria-label={'Remove photo ' + (index + 1)} onClick={onRemove}
      className="absolute top-0 right-0 grid size-11 place-items-center rounded-lg text-navy">
      <span className="grid size-7 place-items-center rounded-full bg-white text-xl shadow-sm" aria-hidden="true">×</span>
    </button>
  </li>;
  return <li className="min-w-0 rounded-lg border border-line p-2">
    <img ref={image} alt={`Supporting photo ${index + 1}: ${photo.name}`} className="h-32 w-full rounded object-contain" />
    <p className="my-2 truncate text-xs" title={photo.name}>{photo.name}</p>
    <button type="button" className={secondary} onClick={onRemove}>Remove photo {index + 1}</button>
  </li>;
}
export default function ComplaintForm({ dirtyRef, role = 'customer', userId, initialType = 'PLATFORM', initialId = '', onNew, onView }) {
  const provider = role === 'provider';
  const picker = useRef(null);
  const interactionControl = useRef(null);
  const restoreFocus = useRef(false);
  const validType = Object.hasOwn(complaintTypes, initialType) ? initialType : 'PLATFORM';
  const [type, setType] = useState(validType);
  const [lookupId, setLookupId] = useState(complaintUuid(initialId) ? initialId.toLowerCase() : '');
  const [interactionId, setInteractionId] = useState(complaintUuid(initialId) ? initialId.toLowerCase() : '');
  const [page, setPage] = useState(1);
  const [metadata, setMetadata] = useState(null);
  const [interactions, setInteractions] = useState(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState(null);
  useEffect(() => {
    if (dirtyRef) dirtyRef.current = !saved && Boolean(description || category || photos.length || busy || uncertain);
  }, [dirtyRef, saved, description, category, photos, busy, uncertain]);
  const inFlight = useRef(false);
  const frozen = useRef(false);
  const lifetime = useRef(null);
  const requestKey = `${type}:${page}:${lookupId}:${loadAttempt}`;
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    getComplaintCategories(controller.signal).then(data => {
      if (!Array.isArray(data.categories)) throw new Error('Invalid categories');
      if (!controller.signal.aborted) setMetadata({ categories: data.categories });
    }).catch(() => { if (!controller.signal.aborted) setMetadata({ error: true }); });
    return () => controller.abort();
  }, [userId, loadAttempt]);
  useEffect(() => {
    if (type === 'PLATFORM') return;
    const controller = new AbortController();
    getComplaintInteractions({ type, page, limit: 20, ...(lookupId && { id: lookupId }) }, controller.signal).then(data => {
      if (!Array.isArray(data.interactions)) throw new Error('Invalid interactions');
      if (!controller.signal.aborted) setInteractions({ key: requestKey, ...data });
    }).catch(() => { if (!controller.signal.aborted) setInteractions({ key: requestKey, error: true }); });
    return () => controller.abort();
  }, [type, page, lookupId, requestKey]);
  useEffect(() => {
    if (!uncertain && !busy) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [uncertain, busy]);
  const rows = interactions?.key === requestKey ? interactions : null;
  const selected = rows?.interactions?.find(i => i.id === interactionId && i.type === type);
  useEffect(() => {
    if (restoreFocus.current && interactionControl.current) {
      interactionControl.current.focus();
      restoreFocus.current = false;
    }
  }, [rows, selected]);
  const options = metadata?.categories?.filter(c => c.contexts?.includes(type)) ?? [];
  const ready = options.some(c => c.code === category) && (type === 'PLATFORM' || selected) && description.trim().length >= 1 && description.trim().length <= 1000 && !description.includes('\0');
  function edit(fn) { if (inFlight.current || frozen.current || busy || uncertain) return; setError(''); fn(); }
  function addPhotos(selectedPhotos) {
    if (inFlight.current || frozen.current) return;
    const next = [...photos, ...selectedPhotos];
    const invalid = validateComplaintPhotos(next);
    if (invalid) { setError(invalid); return; }
    edit(() => setPhotos(next));
  }
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || !ready) return;
    if (description.includes('\0')) { setError('Remove invalid characters from the description.'); return; }
    inFlight.current = true; setBusy(true); setError('');
    const signal = lifetime.current.signal;
    let fingerprint;
    try {
      const input = { category, description: description.trim(), context: { type, ...(type !== 'PLATFORM' && { id: interactionId }) } };
      fingerprint = await complaintFingerprint(input, photos);
      if (signal.aborted) return;
      const key = complaintRetryKey(userId, fingerprint);
      const result = await submitComplaint(input, photos, key, signal);
      if (!complaintUuid(result.complaint?.id) || typeof result.replayed !== 'boolean') throw new Error('Unconfirmed response');
      if (signal.aborted) return;
      clearComplaintRetry(userId, fingerprint);
      setSaved({ ...result.complaint, replayed: result.replayed }); setPhotos([]); frozen.current = false; setUncertain(false);
    } catch (failure) {
      if (signal.aborted) return;
      const status = failure.response?.status;
      const unknown = !status || status >= 500 || status === 409;
      if (!unknown && fingerprint) clearComplaintRetry(userId, fingerprint);
      frozen.current = unknown; setUncertain(unknown); setError(complaintFailure(failure));
    } finally {
      inFlight.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  if (saved) return <section role="status" aria-live="polite" className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-navy">
    <h2 className="text-xl font-bold">{saved.replayed ? 'Complaint already saved' : 'Complaint submitted'}</h2>
    <p>{saved.status === 'WITHDRAWN' ? 'This earlier complaint was withdrawn. No new complaint was created.' : 'Your private complaint was saved. The reported user has not been notified.'}</p>
    <p className="text-sm">Submissions cannot be edited. No booking, payment or account state has changed.</p>
    {onView && <button type="button" className={secondary} onClick={() => onView(saved.id)}>View complaint details</button>}
    <button type="button" className={secondary} onClick={onNew}>Submit a separate complaint</button>
  </section>;
  if (!metadata || metadata.error) return <div role={metadata?.error ? 'alert' : 'status'} className="space-y-3">
    <p>{metadata?.error ? 'Unable to load complaint categories.' : 'Loading complaint form…'}</p>
    {metadata?.error && <button type="button" className={secondary} onClick={() => setLoadAttempt(v => v + 1)}>Retry loading form</button>}
  </div>;
  return <form aria-label="Submit a private complaint" onSubmit={submit} className={provider ? 'space-y-5 text-sm text-navy [&_select]:font-normal [&_textarea]:font-normal [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-brand' : 'space-y-5'} aria-busy={busy}>
    {provider ? <PrivacyNotice /> : <div id="complaint-privacy" className="rounded-lg bg-page p-4 text-sm leading-relaxed">
      <p className="font-semibold text-navy">A private report to Fixly</p>
      <p>Only you and authorized Admin staff can access your complaint. The reported user will not be notified or shown this submission.</p>
      <p className="mt-2">A complaint does not change a booking, payment, warranty or account. Use the existing booking or warranty concern process when you need help with an active service. Avoid unrelated personal information.</p>
    </div>}
    <fieldset disabled={busy || uncertain} className="min-w-0 space-y-5">
      <legend className="sr-only">Complaint details</legend>
      <label className="block text-sm font-semibold">{provider ? 'Complaint relates to' : 'What is this complaint about?'}
        <select value={type} className={field} onChange={e => edit(() => { restoreFocus.current = false; setType(e.target.value); setCategory(''); setInteractionId(''); setLookupId(''); setPage(1); })}>
          {Object.entries(complaintTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {type !== 'PLATFORM' && <section className="space-y-3" aria-label="Eligible interactions">
        {provider && selected ? <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 sm:gap-4 max-sm:[&>img]:h-11 max-sm:[&>img]:w-16">
          <ServicePhoto name={selected.serviceName} />
          <div className="min-w-[6rem] flex-1 [overflow-wrap:anywhere]">
            <h2 className="font-bold text-navy sm:text-base">{selected.serviceName || complaintTypes[type]}</h2>
            <p className="text-muted">{selected.otherPartyName}</p>
            {interactionDate(selected) && <time dateTime={selected.occurredAt} className="text-xs text-muted">{interactionDate(selected)}</time>}
          </div>
          <button ref={interactionControl} type="button" className="ml-auto min-h-11 rounded-lg px-1 font-semibold text-brand hover:bg-page"
            onClick={() => edit(() => { restoreFocus.current = true; setLookupId(''); setInteractionId(''); })}>Change</button>
        </div> : !rows ? <p role="status">Loading eligible interactions…</p> : rows.error ? <p role="alert">Unable to load your interactions.</p> : <>
          {(!provider || rows.interactions.length > 0) && <label className="block text-sm font-semibold">Select {complaintTypes[type].toLowerCase()}
            <select ref={interactionControl} required value={interactionId} className={field} onChange={e => edit(() => { restoreFocus.current = provider; setInteractionId(e.target.value); })}>
              <option value="">Select an interaction</option>
              {rows.interactions.map(row => <option key={row.id} value={row.id}>{provider
                ? [row.serviceName, row.otherPartyName, interactionDate(row)].filter(Boolean).join(' · ')
                : row.otherPartyName + ' · ' + row.label}</option>)}
            </select>
          </label>}
          {rows.interactions.length === 0 && <p className="text-sm text-muted">No eligible interaction found. Empty conversations alone do not qualify. Choose another interaction or a general platform complaint.</p>}
          {(!provider || page > 1 || rows.hasMore) && <div className="flex flex-wrap items-center gap-2">
            {page > 1 && <button type="button" className={secondary} onClick={() => edit(() => { setPage(p => p - 1); setInteractionId(''); })}>Previous interactions</button>}
            {rows.hasMore && <button type="button" className={secondary} onClick={() => edit(() => { setPage(p => p + 1); setInteractionId(''); })}>More interactions</button>}
            <span className="text-xs text-muted">Page {page}</span>
          </div>}
        </>}
        {rows?.error && <button type="button" className={secondary} onClick={() => setLoadAttempt(v => v + 1)}>Retry loading interactions</button>}
        {lookupId && (!provider || (rows && !selected)) && <button type="button" className={secondary} onClick={() => edit(() => { setLookupId(''); setInteractionId(''); setPage(1); })}>Choose another interaction</button>}
        {!provider && selected && <p className="wrap-break-word text-xs text-muted">Fixly verifies the other participant when you submit.</p>}
      </section>}
      <label className="block text-sm font-semibold">{provider ? 'Complaint category' : 'Category'}
        <select required value={category} className={field} onChange={e => edit(() => setCategory(e.target.value))}>
          <option value="">Select a category</option>
          {options.map(c => <option key={c.code} value={c.code}>{complaintCategoryLabels[c.code] ?? c.code}</option>)}
        </select>
      </label>
      <label className="block text-sm font-semibold">{provider ? <span className="flex flex-wrap justify-between gap-1">
        What happened?
        <span id="complaint-count" className="font-normal text-muted">{description.length} / 1,000</span>
      </span> : 'Description'}
        <textarea required maxLength={1000} rows={provider ? 5 : 6} value={description} className={field} aria-describedby="complaint-count complaint-privacy"
          onChange={e => edit(() => setDescription(e.target.value))} />
      </label>
      {provider ? <section aria-label="Supporting photos" className="space-y-2">
        <h2 className="font-semibold">Supporting photos <span className="font-normal text-muted">(optional)</span></h2>
        <p id="complaint-photo-help" className="text-muted">Up to 5 photos · JPEG, PNG or WebP · 5 MB each</p>
        <input hidden ref={picker} type="file" multiple accept="image/jpeg,image/png,image/webp"
          onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; addPhotos(files); }} />
        {photos.length < 5 && <div className="flex flex-wrap items-start gap-2 max-[400px]:[&_button]:px-2">
          <button type="button" className={secondary} aria-describedby="complaint-photo-help" onClick={() => picker.current.click()}>Add photos</button>
          {!busy && !uncertain && <CameraPhotoCapture button={secondary} onPhoto={photo => addPhotos([photo])} />}
        </div>}
        {photos.length > 0 && <ul className="flex flex-wrap gap-2 pt-1">{photos.map((photo, index) =>
          <PhotoPreview compact key={`${index}-${photo.name}-${photo.lastModified}`} photo={photo} index={index}
            onRemove={() => edit(() => setPhotos(photos.filter((_, i) => i !== index)))} />)}</ul>}
      </section> : <>
        <p id="complaint-count" className="text-xs text-muted">{description.length} / 1,000 characters. Explain what happened and what you want Fixly to review.</p>
        <label className="block text-sm font-semibold">Supporting photos (optional)
          <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="mt-2 block max-w-full text-sm" aria-describedby="complaint-photo-help"
            onChange={e => { const selectedPhotos = Array.from(e.target.files ?? []); e.target.value = ''; addPhotos(selectedPhotos); }} />
        </label>
        <p id="complaint-photo-help" className="text-xs text-muted">Up to five JPEG, PNG or WebP images, 5 MB each. Photos are stored privately and checked by the server.</p>
        {!busy && !uncertain && photos.length < 5 && <CameraPhotoCapture button={secondary} onPhoto={photo => addPhotos([photo])} />}
        {photos.length > 0 && <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{photos.map((photo, index) => <PhotoPreview key={`${index}-${photo.name}-${photo.lastModified}`} photo={photo} index={index} onRemove={() => edit(() => setPhotos(photos.filter((_, i) => i !== index)))} />)}</ul>}
      </>}
    </fieldset>
    <p className="text-sm text-muted">{provider ? 'You can’t edit a complaint after submitting it.' : 'Check your details before submitting: a saved complaint cannot be edited.'}</p>
    {error && <p role="alert" className="rounded-lg border border-danger/30 bg-red-50 p-3 text-sm text-danger">{error}</p>}
    {uncertain && <p className="text-sm">The form is locked to preserve this submission. If you leave, re-enter the same details and reselect the same original files in this browser tab. Do not recapture or change the submission.</p>}
    <button type="submit" disabled={busy || !ready} className={(provider ? 'w-full ' : '') + 'min-h-11 rounded-lg bg-brand px-5 py-3 font-semibold text-white hover:bg-navy disabled:opacity-50'}>
      {busy ? 'Submitting…' : uncertain ? 'Retry same submission' : 'Submit complaint'}
    </button>
  </form>;
}
