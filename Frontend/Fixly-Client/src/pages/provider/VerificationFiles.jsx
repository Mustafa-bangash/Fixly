import { useEffect, useRef, useState } from 'react';
import { getTechnicianVerificationStatus } from '../../api/technicianDocumentApi.js';

export const fileButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-semibold text-navy hover:bg-page disabled:opacity-60';

export function FilePicker({ photo, title, label, select }) {
  const input = useRef(null);
  const [error, setError] = useState('');
  const types = photo ? ['image/jpeg', 'image/png', 'image/webp'] : ['image/jpeg', 'image/png', 'application/pdf'];
  const limit = photo ? 5 : 10;
  function choose(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!types.includes(file.type) || !file.size || file.size > limit * 1024 * 1024) {
      setError('Choose a non-empty ' + (photo ? 'JPEG, PNG or WebP' : 'JPEG, PNG or PDF') + ' file up to ' + limit + ' MiB.');
      return;
    }
    setError('');
    select(file);
  }
  return <>
    <input hidden type="file" ref={input} accept={types.join(',')} aria-label={title} onChange={choose} />
    <button type="button" className={fileButton} aria-label={photo ? label : label + ' ' + title} onClick={() => input.current.click()}>
      <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
      </svg>{label}
    </button>
    {error && <p role="alert" className="w-full text-sm text-red-800">{error}</p>}
  </>;
}

function Preview({ type, title, draft, close }) {
  const dialog = useRef(null);
  const [file, setFile] = useState(draft);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (draft) return;
    // Saved previews expire after five minutes. Request a new signed preview on each open.
    let active = true;
    getTechnicianVerificationStatus().then(({ verification }) => {
      const saved = verification.documents.find(doc => doc.documentType === type);
      if (!saved?.previewUrl) throw new Error();
      if (active) setFile({ url: saved.previewUrl, pdf: saved.format === 'pdf' });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [type, draft]);
  return <dialog ref={dialog} aria-label={title} onCancel={close}
    className="m-auto max-h-[94dvh] w-[min(96vw,960px)] rounded-xl bg-white p-4 text-navy backdrop:bg-navy/60">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="font-bold">{title} · {draft ? 'Unsaved' : 'Saved'}</h3>
      <button type="button" className={fileButton} onClick={close}>Close</button>
    </div>
    {failed ? <p role="alert">Preview unavailable. Close and try again.</p>
      : !file ? <p role="status">Loading preview…</p>
        : file.pdf ? <iframe title={title} src={file.url} referrerPolicy="no-referrer" className="h-[74dvh] w-full" />
          : <img alt={title} referrerPolicy="no-referrer" onError={() => setFailed(true)} src={file.url} className="mx-auto max-h-[74dvh] object-contain" />}
  </dialog>;
}

const states = {
  APPROVED: ['Approved', 'bg-emerald-50 text-emerald-800'],
  PASS: ['Passed', 'bg-emerald-50 text-emerald-800'],
  FAIL: ['Failed', 'bg-red-50 text-red-800'],
  REJECTED: ['Rejected', 'bg-red-50 text-red-800'],
  CORRECTION_REQUIRED: ['Correction required', 'bg-red-50 text-red-800'],
  PENDING: ['Pending', 'bg-amber-50 text-amber-900'],
  SCHEDULED: ['Scheduled', 'bg-blue-50 text-blue-800'],
};

export function VerificationBadge({ status, children }) {
  const [name, colors] = states[status] ?? [status ? 'Status unavailable' : 'Not uploaded', 'bg-page text-muted'];
  return <span className={'inline-block w-fit rounded-md px-2 py-1 text-xs font-semibold ' + colors}>{children || name}</span>;
}

export function DocumentRow({ title, type, saved, blocked, draft, select }) {
  const [preview, setPreview] = useState(null);
  const [broken, setBroken] = useState(null);
  const url = draft ? draft.url : saved?.previewUrl;
  const pdf = draft ? draft.pdf : saved?.format === 'pdf';
  const canReplace = !blocked && saved?.status !== 'APPROVED';
  return <div className="flex flex-wrap items-center gap-3 py-4 last:pb-0">
    <div className="grid h-14 w-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-page text-muted sm:w-20">
      {url && !pdf && broken !== url ? <img src={url} referrerPolicy="no-referrer" alt="" className="h-14 w-full object-contain" onError={() => setBroken(url)} />
        : pdf ? <span className="text-xs font-bold">PDF</span>
          : <svg aria-hidden="true" className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
            <path d={type === 'POLICE_VERIFICATION_CERTIFICATE' ? 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h5' : 'M2 5h20v14H2zM13 10h6m-6 4h4M5 16q3-5 6 0M10 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0'} />
          </svg>}
    </div>
    <div className="min-w-0 flex-[1_0_9rem] space-y-1">
      <h3 className="font-semibold">{title}</h3>
      {draft && <p className="text-sm font-medium text-brand">Selected · Not saved</p>}
      {(!draft || saved) && <div className="text-sm text-muted">{draft && 'On file '}
        <VerificationBadge status={saved?.status}>{saved?.status === 'PENDING' ? 'Saved · Pending review' : null}</VerificationBadge>
      </div>}
      {saved?.correctionReason && <p className="border-l-2 border-red-300 pl-2 text-sm font-medium whitespace-pre-line text-red-800 [overflow-wrap:anywhere]">{saved.correctionReason}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {saved && <button type="button" className={fileButton} aria-label={'View saved ' + title} onClick={() => setPreview('saved')}>{draft ? 'View saved' : 'View'}</button>}
      {draft && <button type="button" className={fileButton} aria-label={'Preview selected ' + title} onClick={() => setPreview('draft')}>Preview</button>}
      {canReplace && <FilePicker title={title} label={saved || draft ? 'Replace' : 'Upload'} select={select} />}
      {draft && <button type="button" className={fileButton} aria-label={'Undo selection for ' + title} onClick={() => select(null)}>Undo</button>}
    </div>
    {preview && <Preview type={type} title={title} draft={preview === 'draft' ? draft : null} close={() => setPreview(null)} />}
  </div>;
}
