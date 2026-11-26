import { useEffect, useRef } from 'react';

export function RepairSteps({ current }) {
  return (
    <nav aria-label="Request progress" className="rounded-xl border border-line bg-white px-3 py-4 sm:px-6">
      <ol className="flex items-start">
        {['Repair Details', 'Add Media', 'Submit Request'].map((label, index) => {
          const step = index + 1;
          const complete = step < current;
          return (
            <li key={label} aria-current={step === current ? 'step' : undefined} className="relative flex flex-1 flex-col items-center gap-2 text-center">
              {index > 0 && <span aria-hidden="true" className={`absolute right-1/2 top-4 -z-0 h-px w-full ${step <= current ? 'bg-brand' : 'bg-line'}`} />}
              <span aria-hidden="true" className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${complete || step === current ? 'bg-brand text-white' : 'bg-page text-muted ring-1 ring-line'}`}>{complete ? '✓' : step}</span>
              <span className={`text-[11px] font-semibold sm:text-sm ${step <= current ? 'text-navy' : 'text-muted'}`}>{label}<span className="sr-only">{complete ? ' — completed' : step === current ? ' — current step' : ' — upcoming'}</span></span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function RepairSummary({ request, categoryName, submitted = false }) {
  return (
    <section aria-label="Repair summary" className="rounded-xl border border-line bg-page/60 p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-navy">Your repair</h2>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${submitted ? 'bg-green-50 text-green-800' : 'bg-brand-light text-brand'}`}>{submitted ? 'Submitted' : 'Details saved'}</span>
      </div>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted">Service</dt><dd className="mt-1 font-semibold text-navy">{categoryName}</dd></div>
        <div><dt className="text-xs text-muted">Service area</dt><dd className="mt-1 text-ink">{request.serviceArea}</dd></div>
        <div className="min-w-0 sm:col-span-2"><dt className="text-xs text-muted">Service address</dt><dd className="mt-1 whitespace-pre-wrap break-words text-ink">{request.detailedAddress}</dd></div>
        {request.landmark && <div className="min-w-0 sm:col-span-2"><dt className="text-xs text-muted">Landmark</dt><dd className="mt-1 wrap-break-word text-ink">{request.landmark}</dd></div>}
        <div><dt className="text-xs text-muted">Emergency</dt><dd className={`mt-1 font-medium ${request.isEmergency ? 'text-danger' : 'text-ink'}`}>{request.isEmergency ? 'Yes — urgent help requested' : 'No'}</dd></div>
      </dl>
    </section>
  );
}

export function RequestReference({ id }) {
  return (
    <details className="border-t border-line pt-4 text-xs text-muted">
      <summary className="w-fit cursor-pointer rounded font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">Request reference</summary>
      <code className="mt-2 block select-all break-all text-ink">{id}</code>
    </details>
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
        : <img ref={mediaRef} alt={item.file.name} className="h-36 w-full bg-page object-cover" />}
      <div className="space-y-2 p-3">
        <p className="truncate text-xs font-semibold text-navy" title={item.file.name}>{item.file.name}</p>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted">{(item.file.size / (1024 * 1024)).toFixed(2)} MB</p>
          <button type="button" onClick={() => onRemove(item.id)} disabled={disabled} aria-label={`Remove ${item.file.name}`} className="rounded px-2 py-1.5 text-xs font-semibold text-danger outline-none hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">Remove</button>
        </div>
      </div>
    </div>
  );
}
