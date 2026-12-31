import { useEffect, useRef } from 'react';

import { formatMediaSize } from '../../utils/repairRequest.js';
import ProgressSteps from '../ProgressSteps.jsx';

export function RepairSteps({ current }) {
  const steps = ['Repair Details', 'Photos & video', 'Review & submit'].map((label, index) => ({
    label,
    state: index + 1 < current ? 'completed' : index + 1 === current ? 'current' : 'upcoming',
  }));
  return (
    <div className="[&_li]:min-w-0 [&_li[aria-current=step]>span:nth-last-child(2)]:ring-4 [&_li[aria-current=step]>span:nth-last-child(2)]:ring-brand-light [&_li>span:last-child]:text-xs [&_li>span:last-child]:px-1.5 [&_li>span:last-child]:text-balance sm:[&_li>span:last-child]:text-base [&_li>span:last-child]:font-semibold [&_nav]:shadow-sm">
      <ProgressSteps label="Request progress" steps={steps} />
    </div>
  );
}

export function RepairSummary({ request, categoryName, photo, submitted = false, compact = false }) {
  return (
    <section aria-label="Repair summary" className="min-w-0 text-ink">
      <div className={`flex flex-wrap items-center gap-3 ${compact ? '' : 'border-b border-line pb-5'}`}>
        {photo}
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold tracking-tight text-navy">{categoryName}</h2>
          {request.subcategory?.name && <p className="text-muted">{request.subcategory.name}</p>}
          {compact && request.isEmergency && <p className="mt-1 text-sm font-semibold text-danger">Emergency request</p>}
          {!compact && <span className={`mt-1 inline-block rounded-full px-2.5 py-1 text-sm font-semibold ${submitted ? 'bg-green-50 text-green-800' : 'bg-brand-light text-brand'}`}>
            {submitted ? 'Submitted' : 'Details saved'}
          </span>}
        </div>
      </div>
      <dl className={`grid ${compact ? 'gap-4 pt-4' : 'gap-5 pt-5'} leading-relaxed ${submitted ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-1'}`}>
        {request.description && <div className="min-w-0">
          <dt className="mb-1 font-semibold text-navy">Problem</dt>
          <dd className="max-h-52 overflow-auto whitespace-pre-wrap">{request.description}</dd>
        </div>}
        <div>
          <dt className="mb-1 font-semibold text-navy">Service location</dt>
          <dd className="whitespace-pre-wrap">{request.detailedAddress}, {request.serviceArea}</dd>
          {request.landmark && <dd className="mt-1 text-muted">Near {request.landmark}</dd>}
        </div>
        {!compact && <div className="flex flex-wrap items-center gap-2 text-sm sm:col-span-full">
          <dt className="font-semibold text-navy">Priority</dt>
          <dd className={request.isEmergency ? 'font-semibold text-danger' : 'text-muted'}>{request.isEmergency ? 'Urgent help requested' : 'Standard'}</dd>
          {request.isComplexJob && <dd className="rounded-lg bg-page px-2 py-1 font-medium">Complex repair</dd>}
        </div>}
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
        ? <video ref={mediaRef} controls preload="metadata" aria-label={`Preview of ${item.file.name}`} className="h-32 w-full bg-page object-contain" />
        : <img ref={mediaRef} alt={item.file.name} className="h-32 w-full bg-page object-contain" />}
      <div className="px-3 pt-2">
        <p className="line-clamp-2 h-10 text-sm font-medium text-navy [overflow-wrap:anywhere]" title={item.file.name}>{item.file.name}</p>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted" title={item.file.size.toLocaleString() + ' bytes'}>{formatMediaSize(item.file.size)}</p>
          <button type="button" onClick={() => onRemove(item.id)} disabled={disabled} aria-label={`Remove ${item.file.name}`} className="min-h-11 rounded-lg px-2 py-2 text-sm font-semibold text-danger hover:underline outline-none hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50">Remove</button>
        </div>
      </div>
    </div>
  );
}
