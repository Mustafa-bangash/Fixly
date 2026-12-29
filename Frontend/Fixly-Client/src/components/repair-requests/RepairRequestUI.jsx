import { useEffect, useRef } from 'react';

import ProgressSteps from '../ProgressSteps.jsx';

export function RepairSteps({ current }) {
  const steps = ['Repair Details', 'Add Media', 'Submit Request'].map((label, index) => ({
    label,
    state: index + 1 < current ? 'completed' : index + 1 === current ? 'current' : 'upcoming',
  }));
  return (
    <div className="[&_li]:min-w-0 [&_li[aria-current=step]>span:nth-last-child(2)]:ring-4 [&_li[aria-current=step]>span:nth-last-child(2)]:ring-brand-light [&_li>span:last-child]:text-xs sm:[&_li>span:last-child]:text-sm">
      <ProgressSteps label="Request progress" steps={steps} />
    </div>
  );
}

export function RepairSummary({ request, categoryName, photo, submitted = false }) {
  return (
    <section aria-label="Repair summary" className="rounded-xl bg-page p-3 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          {photo}
          <h2 className="font-bold text-navy">{categoryName}</h2>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${submitted ? 'bg-green-50 text-green-800' : 'bg-brand-light text-brand'}`}>{submitted ? 'Submitted' : 'Details saved'}</span>
      </div>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        {request.description && <div className="sm:col-span-2">
          <dt className="text-sm font-semibold text-navy">Problem</dt>
          <dd className="mt-1 whitespace-pre-wrap text-ink">{request.description}</dd>
        </div>}
        <div><dt className="text-sm text-muted">Service area</dt><dd className="mt-1 text-ink">{request.serviceArea}</dd></div>
        <div className="min-w-0 sm:col-span-2"><dt className="text-sm text-muted">Service address</dt><dd className="mt-1 whitespace-pre-wrap break-words text-ink">{request.detailedAddress}</dd></div>
        {request.landmark && <div className="min-w-0 sm:col-span-2"><dt className="text-sm text-muted">Landmark</dt><dd className="mt-1 wrap-break-word text-ink">{request.landmark}</dd></div>}
        <div><dt className="text-sm text-muted">Emergency</dt><dd className={`mt-1 font-medium ${request.isEmergency ? 'text-danger' : 'text-ink'}`}>{request.isEmergency ? 'Yes — urgent help requested' : 'No'}</dd></div>
      </dl>
    </section>
  );
}

export function UploadIcon({ video = false }) {
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {video ? <><rect x="3" y="5" width="13" height="14" rx="2" /><path d="m16 10 5-3v10l-5-3z" /></> : <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1" /><path d="m3 17 5-5 4 4 4-6 5 7" /></>}
    </svg>
  );
}

export function MediaPreview({ item, isVideo, onRemove, disabled }) {
  const mediaRef = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(item.file);
    if (mediaRef.current) mediaRef.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [item.file]);
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-line bg-white">
      {isVideo
        ? <video ref={mediaRef} controls preload="metadata" aria-label={`Preview of ${item.file.name}`} className="h-36 w-full bg-page object-contain" />
        : <img ref={mediaRef} alt={item.file.name} className="h-40 w-full bg-page object-contain" />}
      <div className="space-y-2 p-3">
        <p className="truncate text-xs font-semibold text-navy" title={item.file.name}>{item.file.name}</p>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted">{(item.file.size / (1024 * 1024)).toFixed(2)} MB</p>
          <button type="button" onClick={() => onRemove(item.id)} disabled={disabled} aria-label={`Remove ${item.file.name}`} className="min-h-11 rounded-lg px-2 py-2 text-sm font-semibold text-danger outline-none hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">Remove</button>
        </div>
      </div>
    </div>
  );
}
