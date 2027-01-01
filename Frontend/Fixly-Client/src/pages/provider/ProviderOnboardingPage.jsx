import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useBlocker, useLocation } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';
import { authPath } from '../../utils/authNavigation.js';
import { selectCurrentUser, syncProfileUser } from '../../store/authSlice.js';
import { getMyProfile, updateMyProfile, uploadMyProfilePhoto } from '../../api/profileApi.js';
import { getTechnicianVerificationStatus, uploadTechnicianDocument } from '../../api/technicianDocumentApi.js';
import EmergencyAvailabilitySettings from '../../components/common/EmergencyAvailabilitySettings.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';
import { DocumentRow, FilePicker, VerificationBadge, fileButton } from './VerificationFiles.jsx';

const ISLAMABAD_AREAS = [
  "F-7",
  "F-10",
  "G-9",
  "G-11",
  "I-8",
  "E-11",
  "Bahria Enclave",
  "DHA Phase 2",
];
const RAWALPINDI_AREAS = [
  "Satellite Town",
  "Saddar",
  "Chaklala",
  "Bahria Town",
  "Gulraiz",
  "Commercial Market",
  "Westridge",
  "Adiala Road",
];

const areas = { Islamabad: ISLAMABAD_AREAS, Rawalpindi: RAWALPINDI_AREAS };
const services = ['Plumbing', 'Electrician', 'Carpenter', 'Painter', 'Sofa Cleaning', 'Washroom Cleaning', 'Deep House Cleaning', 'Water Tank Cleaning'];
const documents = {
  CNIC_FRONT: 'CNIC front',
  CNIC_BACK: 'CNIC back',
  POLICE_VERIFICATION_CERTIFICATE: 'Police verification certificate',
};
const card = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';
const heading = 'text-xl font-bold tracking-tight';
const toggle = (list, item) => list.includes(item) ? list.filter(value => value !== item) : [...list, item];
const same = (a, b) => a.length === b.length && a.every(value => b.includes(value));

function profileFields({ fullName, phone, providerProfile: settings }) {
  return {
    fullName, phone: phone ?? '',
    serviceCity: Object.hasOwn(areas, settings.serviceCity) ? settings.serviceCity : 'Islamabad',
    serviceAreas: settings.serviceAreas,
    skills: settings.skills.map(skill => skill.category.name),
  };
}

function profilePatch(original, fields) {
  const patch = {};
  for (const key of ['fullName', 'phone']) {
    if (fields[key].trim() !== original[key]) patch[key] = fields[key].trim();
  }
  if (fields.serviceCity !== original.serviceCity || !same(fields.serviceAreas, original.serviceAreas)) {
    patch.serviceCity = fields.serviceCity;
    patch.serviceAreas = fields.serviceAreas;
  }
  if (!same(fields.skills, original.skills)) patch.skills = fields.skills;
  return patch;
}

function Account({ email, fields, edit, issues }) {
  return <section className={card}>
    <h2 className={heading}>Personal information</h2>
    <div className="mt-4 grid gap-4 md:grid-cols-3">
      {['fullName', 'phone'].map(key => <div key={key} className="min-w-0">
        <label htmlFor={key} className="text-sm font-semibold">{key === 'phone' ? 'Phone number' : 'Full name'}</label>
        <input id={key} name={key} type={key === 'phone' ? 'tel' : 'text'} autoComplete={key === 'phone' ? 'tel' : 'name'}
          value={fields[key]} onChange={event => edit({ [key]: event.target.value })}
          aria-invalid={Boolean(issues[key])} aria-describedby={issues[key] ? key + '-error' : undefined}
          className="mt-1.5 block min-h-11 w-full rounded-lg border border-line px-3 text-base aria-invalid:border-red-600 sm:text-sm" />
        {issues[key] && <p id={key + '-error'} className="mt-1 text-sm text-red-800">{issues[key]}</p>}
      </div>)}
      <div className="min-w-0 text-sm">
        <p className="font-semibold">Account email</p>
        <p className="mt-1.5 flex min-h-11 items-center text-muted [overflow-wrap:anywhere]">{email}</p>
      </div>
    </div>
    <div className="mt-2 flex flex-wrap gap-x-5 text-sm font-semibold text-brand [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a:hover]:underline">
      <Link to={authPath(ROUTES.forgotPassword, 'provider')}>Reset password</Link>
      <Link to={ROUTES.providerNotifications}>Case notifications</Link>
    </div>
  </section>;
}

function Banner({ verified, verification, skills, files }) {
  const { documents: saved, interview, verificationState } = verification;
  const correction = saved.some(item => item.status === 'CORRECTION_REQUIRED');
  const missing = Object.keys(documents).filter(type => !saved.some(item => item.documentType === type));
  const blocked = verificationState.documentUploadsBlocked;
  const rejected = skills.some(skill => skill.verificationStatus === 'REJECTED');
  const attention = correction || blocked || interview?.status === 'FAIL' || rejected;
  function nextStep() {
    if (blocked) return 'Document uploads are paused. Contact Fixly Support by WhatsApp or email.';
    if (correction) return 'Replace the documents marked for correction and save your changes.';
    if (interview?.status === 'FAIL') return 'Contact Fixly staff about your interview result.';
    if (rejected) return 'Check the rejected services in your professional profile.';
    if (missing.length) return missing.some(type => !files[type])
      ? 'Add the missing verification documents and save your changes.'
      : 'Save your changes to submit the selected documents for review.';
    if (interview?.status === 'SCHEDULED') return 'Check your interview details below.';
    if (saved.some(item => item.status === 'PENDING')) return 'Your saved documents are awaiting review.';
    if (skills.some(skill => skill.verificationStatus === 'PENDING')) return 'Your selected services include skills awaiting review.';
    if (verified) return 'No further verification steps are needed.';
    if (interview?.status === 'PENDING') return 'Your interview verification is pending.';
    return 'Fixly has not yet approved your provider profile.';
  }
  const message = nextStep();
  const tone = verified ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900';
  return <div className={'flex items-center gap-3 rounded-xl px-4 py-3 text-sm ' + tone}>
    <svg aria-hidden="true" className="size-6 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6z" />
      <path d={attention ? 'M12 7v6m0 2v2' : verified ? 'M8 12l3 3 5-6' : 'M12 7v5l3 2'} />
    </svg>
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <strong>{verified ? 'Verification approved' : missing.length ? 'Verification incomplete' : 'Verification pending'}</strong>
      {message && <span className={attention ? 'font-medium text-red-800' : ''}>{message}</span>}
    </div>
  </div>;
}

function Check() {
  return <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m4 12 5 5L20 6" /></svg>;
}

function Profile({ profile, fields, edit, photo, select }) {
  const [broken, setBroken] = useState(null);
  const src = photo?.url || profile.profilePhotoUrl;
  const names = profile.fullName.trim().split(/\s+/);
  const initials = (names[0][0] + (names.length > 1 ? names.at(-1)[0] : '')).toUpperCase();
  const { serviceCity, serviceAreas, skills } = fields;
  return <section className={card + ' space-y-5'}>
    <h2 className={heading}>Professional profile</h2>
    <div className="flex flex-wrap items-center gap-4 border-b border-line pb-5">
      <div className="grid size-20 place-items-center rounded-full bg-navy text-2xl font-bold text-white">
        {src && broken !== src ? <img alt="Profile preview" className="size-20 rounded-full object-cover" src={src} onError={() => setBroken(src)} /> : initials}
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <FilePicker photo title="Profile photo" label={src ? 'Change photo' : 'Upload photo'} select={select} />
        {photo && <button type="button" className={fileButton} onClick={() => select(null)}>Undo</button>}
        <p className="w-full text-xs text-muted">JPEG, PNG or WebP · Up to 5 MiB</p>
      </div>
    </div>
    <fieldset className="min-w-0">
      <legend className="mb-2 font-semibold">Service city</legend>
      <div className="grid max-w-sm grid-cols-2 gap-1 rounded-xl bg-navy-light p-1">
        {Object.keys(areas).map(city => <label key={city} className="cursor-pointer">
          <input type="radio" className="peer sr-only" checked={serviceCity === city} name="city"
            onChange={() => edit({ serviceCity: city, serviceAreas: [] })} />
          <span className="grid min-h-11 place-items-center rounded-lg text-sm font-semibold text-muted peer-checked:bg-white peer-checked:text-brand peer-checked:shadow-xs peer-focus-visible:outline-2 peer-focus-visible:outline-brand">{city}</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className="min-w-0">
      <legend className="mb-2 font-semibold">Service areas</legend>
      <div className="flex flex-wrap gap-2">
        {areas[serviceCity].map(area => <button type="button" key={area} aria-pressed={serviceAreas.includes(area)}
          onClick={() => edit({ serviceAreas: toggle(serviceAreas, area) })}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line px-3 text-sm font-medium hover:bg-page aria-pressed:border-brand aria-pressed:bg-blue-50 aria-pressed:text-brand">
          {serviceAreas.includes(area) && <Check />}{area}
        </button>)}
      </div>
      {!serviceAreas.length && <p className="mt-2 text-sm text-muted">Select at least one area in {serviceCity} to save.</p>}
    </fieldset>
    <fieldset id="skills" className="min-w-0 scroll-mt-24">
      <legend className="mb-2 font-semibold">Services you provide</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {services.map(name => {
          const selected = skills.includes(name);
          const saved = profile.providerProfile.skills.find(skill => skill.category.name === name);
          return <button key={name} type="button" aria-pressed={selected} onClick={() => edit({ skills: toggle(skills, name) })}
            className="group flex min-w-0 items-center gap-2 rounded-xl border border-line p-2 text-left text-sm font-semibold hover:bg-page aria-pressed:border-brand aria-pressed:bg-blue-50 [&_img]:h-12 [&_img]:w-14 [&_img]:rounded-lg">
            <ServicePhoto name={name} />
            <span className="flex min-w-0 flex-1 flex-col gap-1 [overflow-wrap:anywhere]">{name}
              {selected && saved && <VerificationBadge status={saved.verificationStatus}>
                {saved.verificationStatus === 'PENDING' && 'Pending review'}
              </VerificationBadge>}
              {selected !== Boolean(saved) && <span className="text-xs font-medium text-brand">{selected ? 'Not saved' : 'Removing on save'}</span>}
            </span>
            <span className="grid size-5 shrink-0 place-items-center rounded-md border border-slate-400 text-white group-aria-pressed:border-brand group-aria-pressed:bg-brand">{selected && <Check />}</span>
          </button>;
        })}
      </div>
    </fieldset>
  </section>;
}

function Interview({ interview }) {
  const scheduled = interview?.status === 'SCHEDULED';
  return <section id="interview" className={card + ' scroll-mt-24 space-y-2'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">Interview verification</h2>
      <VerificationBadge status={interview?.status}>{!interview?.status && 'Status unavailable'}</VerificationBadge>
    </div>
    {interview?.status !== 'PASS' && <p className="text-sm text-muted">{interview?.status === 'FAIL'
      ? 'Contact Fixly staff for guidance on your interview result.' : 'Fixly staff manage your interview and record the result.'}</p>}
    {scheduled && interview.scheduledAt && <p className="text-sm font-medium">{new Date(interview.scheduledAt).toLocaleString('en-GB', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi',
    })} PKT</p>}
    {scheduled && /^https?:\/\//i.test(interview.meetingUrl) && <a className={fileButton} href={interview.meetingUrl} target="_blank" rel="noopener noreferrer">Join interview</a>}
  </section>;
}

function Workspace({ owner }) {
  const dispatch = useDispatch();
  const { hash, key } = useLocation();
  const [profile, setProfile] = useState(null);
  const [fields, setFields] = useState(null);
  const [verification, setVerification] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [files, setFiles] = useState({});
  const urls = useRef(new Map());
  const pending = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const settings = profile?.providerProfile;
  const patch = fields ? profilePatch(profileFields(profile), fields) : {};
  const changed = Object.keys(patch).length > 0;
  const issues = {};
  if ('fullName' in patch && patch.fullName.length < 2) issues.fullName = 'Enter at least two characters.';
  if ('phone' in patch && !/^\+?[0-9]{10,15}$/.test(patch.phone)) issues.phone = 'Use 10–15 digits with an optional leading +.';
  const accountIssue = issues.fullName || issues.phone;
  function edit(values) {
    setFields({ ...fields, ...values });
    setError('');
  }
  const dirty = Boolean(changed || Object.keys(files).length);
  const blocked = verification?.verificationState.documentUploadsBlocked;
  const lockedFile = verification?.documents.find(doc => files[doc.documentType] && doc.status === 'APPROVED');
  const valid = !accountIssue && fields?.serviceAreas.length > 0 && !lockedFile && !(blocked && Object.keys(documents).some(type => files[type]));

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([getMyProfile(signal), getTechnicianVerificationStatus()]).then(([{ profile }, { verification }]) => {
      const settings = profile?.providerProfile;
      if (signal.aborted) return;
      if (profile?.id !== owner || profile.role !== 'PROVIDER' || !Array.isArray(settings?.skills) ||
        !Array.isArray(settings.serviceAreas) || !Array.isArray(verification?.documents) ||
        typeof verification.verificationState?.documentUploadsBlocked !== 'boolean') throw new Error();
      setFields(profileFields(profile));
      setProfile(profile);
      setVerification(verification);
    }).catch(() => { if (!signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, [owner, attempt]);
  useEffect(() => {
    const previews = urls.current;
    return () => {
      pending.current?.abort();
      previews.forEach(url => URL.revokeObjectURL(url));
    };
  }, []);
  useEffect(() => {
    if (profile?.id && ['#verification', '#skills', '#interview', '#emergency'].includes(hash)) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    }
  }, [profile?.id, hash, key]);

  const blocker = useBlocker(({ currentLocation: a, nextLocation: b }) =>
    (dirty || saving) && (a.pathname !== b.pathname || a.search !== b.search || a.hash !== b.hash));
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm('You have unsaved changes. Are you sure you want to leave this page?')) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  useEffect(() => {
    if (!dirty && !saving) return;
    function warn(event) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  function select(type, file) {
    setError('');
    if (urls.current.has(type)) URL.revokeObjectURL(urls.current.get(type));
    urls.current.delete(type);
    const draft = file && { file, url: URL.createObjectURL(file), pdf: file.type === 'application/pdf' };
    if (draft) urls.current.set(type, draft.url);
    setFiles(previous => {
      const next = { ...previous };
      if (draft) next[type] = draft;
      else delete next[type];
      return next;
    });
  }

  async function save(event) {
    event.preventDefault();
    if (!dirty || !valid || pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setSaving(true);
    setError('');
    let failed = '';
    let saved = false;
    let step = 'profile';
    try {
      if (changed) {
        const { profile } = await updateMyProfile(patch, signal);
        if (signal.aborted) return;
        setProfile(profile);
        dispatch(syncProfileUser(profile));
        setFields(profileFields(profile));
        saved = true;
      }
      if (files.photo) {
        step = 'profile photo';
        const { profile } = await uploadMyProfilePhoto(files.photo.file, signal);
        if (signal.aborted) return;
        setProfile(profile);
        dispatch(syncProfileUser(profile));
        select('photo', null);
        saved = true;
      }
      for (const [type, title] of Object.entries(documents)) {
        if (!files[type]) continue;
        step = title;
        const { document } = await uploadTechnicianDocument(type, files[type].file);
        if (signal.aborted) return;
        // Each endpoint commits independently. Do not resubmit an accepted replacement on retry.
        setVerification(old => ({ ...old, documents: [...old.documents.filter(item => item.documentType !== type),
          { documentType: type, status: document.status }] }));
        select(type, null);
        saved = true;
      }
    } catch (e) {
      failed = (saved ? 'Some changes were saved. ' : '') + 'Could not save ' + step + '. ' +
        (e.response?.data?.message || 'Please try again.');
    }
    if (signal.aborted) return;
    try {
      const response = await getTechnicianVerificationStatus();
      if (!response.verification?.verificationState) throw new Error();
      if (!signal.aborted) setVerification(response.verification);
    } catch {
      if (!failed) failed = 'Changes saved. Reload to refresh verification details.';
    }
    if (signal.aborted) return;
    pending.current = null;
    setSaving(false);
    if (failed) setError(failed);
  }

  if (!profile) return <div className={card}>
    {loadFailed ? <div role="alert">Unable to load your profile and verification details. <button className={fileButton}
      onClick={() => { setLoadFailed(false); setAttempt(value => value + 1); }}>Retry</button></div>
      : <p role="status">Loading provider profile…</p>}
  </div>;
  const verified = verification.professionalVerification?.isVerified ?? settings.isVerified;
  const missing = [];
  if (!profile.isVerified) missing.push('a verified account');
  if (!verified) missing.push('provider approval');
  if (!settings.skills.some(skill => skill.verificationStatus === 'APPROVED')) missing.push('an approved matching skill');
  if (!Object.hasOwn(areas, settings.serviceCity)) missing.push('a saved service city');
  return <div className="mx-auto max-w-[1160px] space-y-4 text-navy sm:space-y-5 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-4 [&_:focus-visible]:outline-brand [&_button]:scroll-mb-36">
    <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Profile &amp; settings</h1>
    <Banner verified={verified} verification={verification} skills={settings.skills} files={files} />
    <form id="provider-profile" onSubmit={save}>
      <fieldset disabled={saving} className="min-w-0 space-y-4 sm:space-y-5">
        <Account email={profile.email} fields={fields} edit={edit} issues={issues} />
        <Profile profile={profile} fields={fields} photo={files.photo} select={file => select('photo', file)}
          edit={edit} />
        <section id="verification" className={card + ' scroll-mt-24'}>
          <h2 className={heading}>Verification documents</h2>
          <p className="mt-2 flex items-center gap-2 text-sm text-muted">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" />
            </svg>
            Your verification documents are private.
          </p>
          {!blocked && verification.documents.filter(doc => doc.status === 'APPROVED').length < 3 &&
            <p className="mt-1 text-sm text-muted">JPEG, PNG or PDF · Up to 10 MiB each. Files upload when you save changes.</p>}
          <div className="mt-4 divide-y divide-line border-t border-line">
            {Object.entries(documents).map(([type, title]) => <DocumentRow key={type} type={type} title={title}
              saved={verification.documents.find(doc => doc.documentType === type)} blocked={blocked}
              draft={files[type]} select={file => select(type, file)} />)}
          </div>
        </section>
        <Interview interview={verification.interview} />
      </fieldset>
    </form>
    <div id="emergency" className="scroll-mt-24">
      <EmergencyAvailabilitySettings missing={missing} saving={saving} initialValue={settings.emergencyAvailable} />
    </div>
    <div className={'flex flex-wrap items-center justify-between gap-2 py-2 ' + (dirty || saving ? 'sticky bottom-0 z-10 border-t border-line bg-page' : '')}>
      <div className="min-w-0 flex-[1_1_10rem] text-sm [overflow-wrap:anywhere]">
        <p role="status" className={'flex items-center gap-2 font-medium ' + (saving ? 'text-muted' : dirty ? 'text-amber-900' : 'text-emerald-800')}>
          {saving ? 'Saving your changes…' : dirty ? <>
            <span aria-hidden="true" className="size-2 rounded-full bg-amber-500" />Unsaved changes
          </> : <><Check />All changes saved</>}
        </p>
        {dirty && !valid && <p className="text-muted">{accountIssue ? 'Check your personal information.' : !fields.serviceAreas.length ? 'Select a service area to save.' : 'Undo locked document selections to save.'}</p>}
        {error && <p role="alert" className="text-red-800">{error}</p>}
      </div>
      <button type="submit" form="provider-profile" disabled={saving || !dirty || !valid} aria-busy={saving}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brand px-5 text-sm font-semibold text-white hover:bg-navy disabled:cursor-not-allowed disabled:bg-slate-500 max-sm:w-full">
        {saving && <span aria-hidden="true" className="size-4 rounded-full border-2 border-white border-t-transparent motion-safe:animate-spin" />}
        {saving ? 'Saving…' : 'Save changes'}
      </button>
    </div>
  </div>;
}

export default function ProviderOnboardingPage() {
  const user = useSelector(selectCurrentUser);
  return user?.role === 'PROVIDER' && <Workspace key={user.id} owner={user.id} />;
}
