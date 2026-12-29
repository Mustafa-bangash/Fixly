import ServicePhoto from '../../components/common/ServicePhoto.jsx';

import { useEffect, useRef, useState } from 'react';
import {
  createRepairRequestDraft,
  getMyRepairRequest,
  updateDraftServiceLocation,
  getServiceCategories,
  uploadRepairRequestMedia,
  submitRepairRequest,
} from '../../api/repairRequestApi.js';

import { approvedServiceCategories } from '../../utils/serviceCategories.js';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';
import { RepairSteps, RepairSummary, UploadIcon, MediaPreview } from '../../components/repair-requests/RepairRequestUI.jsx';
import ServiceLocationFields from '../../components/location/ServiceLocationFields.jsx';
import { savedServicePoint, serviceLocationPayload } from '../../utils/serviceLocation.js';
import { isProviderRequestId } from '../../api/providerRequestApi.js';
import { getMyProfile } from '../../api/profileApi.js';
import {
  MAX_IMAGES, MAX_FILE_SIZE, MAX_VIDEO_DURATION, EMERGENCY_TYPES,
  categoryFromContext, emergencyFromContext, validateDraft, validateMedia,
  confirmedMedia, confirmedSubmission, readDraftMarker, writeDraftMarker,
} from '../../utils/repairRequest.js';

function getFileExtension(fileName) {
  return fileName.split('.').pop()?.toLowerCase() || '';
}

function isValidImage(file) {
  return (
    ['jpg', 'jpeg', 'png'].includes(getFileExtension(file.name)) &&
    ['image/jpeg', 'image/png'].includes(file.type)
  );
}

function isValidVideo(file) {
  return (
    getFileExtension(file.name) === 'mp4' &&
    file.type === 'video/mp4'
  );
}

function checkVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;
    const timeout = setTimeout(() => finish(reject, new Error('Unable to read the video duration. Try a different file.')), 15000);

    function cleanup() {
      clearTimeout(timeout);
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
    }

    function finish(callback, value) {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    }

    video.preload = 'metadata';

    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration)) {
        finish(reject, new Error('Unable to read the video duration.'));
      } else if (video.duration > MAX_VIDEO_DURATION) {
        finish(reject, new Error('Video duration must not exceed 5 minutes.'));
      } else {
        finish(resolve);
      }
    };

    video.onerror = () => {
      finish(reject, new Error('Unable to read this video file.'));
    };

    video.src = url;
  });
}

export default function CreateRepairRequestPage() {
  const { search } = useLocation();
  const userId = useSelector(selectCurrentUser)?.id;
  const resumeId = new URLSearchParams(search).get('draft');
  return userId && <RepairRequestForm key={`${userId}:${search}`} userId={userId} resumeId={resumeId} />;
}

function RepairRequestForm({ userId, resumeId }) {
  const location = useLocation();
  const navigate = useNavigate();
  const initialContext = useRef(location.search);
  const locks = useRef({ draft: false, upload: false, submit: false, video: false, draftDone: false, mediaDone: false, submitted: false });
  const headingRef = useRef(null);
  const [categoryAttempt, setCategoryAttempt] = useState(0);
  const [categoryError, setCategoryError] = useState('');
  const [savedAddress, setSavedAddress] = useState('');
  const [addressError, setAddressError] = useState('');
  const [interrupted, setInterrupted] = useState(() => readDraftMarker(userId));
  const [draftUncertain, setDraftUncertain] = useState(false);
  const [mediaUncertain, setMediaUncertain] = useState(false);
  const [expired, setExpired] = useState(false);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [isComplexJob, setIsComplexJob] = useState(false);

  const [serviceArea, setServiceArea] = useState('');
  const [detailedAddress, setDetailedAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [point, setPoint] = useState(null);
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationSaving, setLocationSaving] = useState(false);
  const locationWrite = useRef(false);
  const [resumeResult, setResumeResult] = useState(null);
  const [resumeAttempt, setResumeAttempt] = useState(0);
  const [isEmergency, setIsEmergency] = useState(() => !!emergencyFromContext(location.search));
  const [emergencyType, setEmergencyType] = useState(() => emergencyFromContext(location.search));

  const [loadingCategories, setLoadingCategories] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [submittingRequest, setSubmittingRequest] = useState(false);

  const [error, setError] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [savedDraft, setSavedDraft] = useState(null);
  const [submissionResult, setSubmissionResult] = useState(null);

  const [imageFiles, setImageFiles] = useState([]);
  const [videoFile, setVideoFile] = useState(null);
  const [checkingVideo, setCheckingVideo] = useState(false);

  const [mediaUploaded, setMediaUploaded] = useState(false);
  const [uploadedMediaResult, setUploadedMediaResult] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);

  useEffect(() => {
    if (!resumeId || !userId || !isProviderRequestId(resumeId)) return;
    const controller = new AbortController();
    async function resume() {
      try {
        const { request } = await getMyRepairRequest(resumeId, controller.signal);
        if (controller.signal.aborted) return;
        if (request?.id !== resumeId || request.status !== 'DRAFT') {
          setResumeResult({ id: resumeId, attempt: resumeAttempt, message: 'This draft is no longer available to edit.' });
          return;
        }
        const media = Array.isArray(request.media) ? request.media : [];
        const images = media.filter(item => item.mediaType === 'PHOTO');
        const video = media.find(item => item.mediaType === 'VIDEO') ?? null;
        setEditingLocation(false);
        setSavedDraft(request);
        locks.current.draftDone = true;
        locks.current.mediaDone = Boolean(images.length || video);
        setUploadedMediaResult({ images, video });
        setMediaUploaded(locks.current.mediaDone);
        setResumeResult({ id: resumeId, attempt: resumeAttempt });
        writeDraftMarker(userId, { stage: locks.current.mediaDone ? 'media' : 'draft', requestId: request.id });
      } catch (failure) {
        if (!controller.signal.aborted) setResumeResult({
          id: resumeId, attempt: resumeAttempt,
          message: [403, 404].includes(failure.response?.status) ? 'This draft could not be found or accessed.' : 'Unable to load the draft. Please try again.',
        });
      }
    }
    resume();
    return () => controller.abort();
  }, [resumeAttempt, resumeId, userId]);

  useEffect(() => {
    headingRef.current?.focus();
  }, [savedDraft, mediaUploaded, submissionResult]);

  useEffect(() => {
    let cancelled = false;

    async function loadCategories() {
      try {
        const result = await getServiceCategories();

        if (!cancelled) {
          if (!Array.isArray(result.categories)) throw new Error('Invalid category response');
          const approved = approvedServiceCategories(result.categories);
          setCategories(approved);
          const selected = categoryFromContext(approved, initialContext.current);
          setCategoryId(current => current || selected);
          const service = new URLSearchParams(initialContext.current).get('subcategoryId');
          setSubcategoryId(approved.find(c => c.id === selected)?.subcategories?.find(s => s.id === service)?.id || '');
        }
      } catch (err) {
        if (!cancelled) {
          setCategoryError(err.response?.data?.message || 'Unable to load service categories. Please try again.');
        }
      } finally {
        if (!cancelled) {
          setLoadingCategories(false);
        }
      }
    }

    loadCategories();

    return () => {
      cancelled = true;
    };
  }, [categoryAttempt]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    getMyProfile().then(result => {
      if (active && result.profile?.id === userId) setSavedAddress(result.profile.customerProfile?.savedAddressText || '');
    }).catch(() => {
      if (active) setAddressError('Saved address unavailable. Enter the repair address below.');
    });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!savedDraft && !draftUncertain && !savingDraft) return;
    if (submissionResult) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [savedDraft, draftUncertain, savingDraft, submissionResult]);

  function retryCategories() {
    setCategoryError('');
    setLoadingCategories(true);
    setCategoryAttempt(value => value + 1);
  }

  async function handleImageSelection(event) {
    if (locks.current.upload || locks.current.mediaDone || locks.current.submit || mediaUploaded || mediaUncertain || expired) return;
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    setMediaError('');

    if (imageFiles.length + selectedFiles.length > MAX_IMAGES) {
      setMediaError('You can select a maximum of 10 images.');
      return;
    }

    for (const file of selectedFiles) {
      if (!isValidImage(file)) {
        setMediaError('Only JPG, JPEG, and PNG images are allowed.');
        return;
      }

      if (!file.size) { setMediaError('This photo is empty. Please choose another file.'); return; }
      if (file.size > MAX_FILE_SIZE) {
        setMediaError(`${file.name} exceeds the 100 MB file-size limit.`);
        return;
      }
    }

    const newItems = selectedFiles.map((file, index) => ({
      id: `${Date.now()}-${index}-${Math.random()}`,
      file,
    }));

    setImageFiles((current) => [...current, ...newItems]);
  }

  async function handleVideoSelection(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setMediaError('');

    if (!file || locks.current.video || locks.current.upload || locks.current.mediaDone || locks.current.submit || mediaUploaded || mediaUncertain || expired) return;
    if (!file.size) { setMediaError('This video is empty. Please choose another file.'); return; }

    if (videoFile) {
      setMediaError('Only one video is allowed. Remove the current video first.');
      return;
    }

    if (!isValidVideo(file)) {
      setMediaError('Only MP4 videos are allowed.');
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      setMediaError('The video exceeds the 100 MB file-size limit.');
      return;
    }

    locks.current.video = true;
    setCheckingVideo(true);

    try {
      await checkVideoDuration(file);

      setVideoFile({
        id: `${Date.now()}-${Math.random()}`,
        file,
      });
    } catch (err) {
      setMediaError(err.message || 'Unable to validate the video.');
    } finally {
      locks.current.video = false;
      setCheckingVideo(false);
    }
  }

  function removeImage(id) {
    if (locks.current.upload || locks.current.mediaDone || locks.current.submit || mediaUploaded || mediaUncertain || expired) return;
    setImageFiles((current) => current.filter((item) => item.id !== id));
  }

  function removeVideo(id) {
    if (locks.current.upload || locks.current.mediaDone || locks.current.submit || mediaUploaded || mediaUncertain || expired) return;
    setVideoFile((current) => (current?.id === id ? null : current));
  }

  function changeAddress(value) {
    if (value !== detailedAddress) setPoint(null);
    setDetailedAddress(value);
  }

  function changeArea(value) {
    if (value !== serviceArea) setPoint(null);
    setServiceArea(value);
  }

  function openLocationEditor() {
    setServiceArea(savedDraft.serviceArea || '');
    setDetailedAddress(savedDraft.detailedAddress || '');
    setLandmark(savedDraft.landmark || '');
    setPoint(savedServicePoint(savedDraft));
    setError('');
    setEditingLocation(true);
  }

  async function saveDraftLocation(event) {
    event.preventDefault();
    if (locationWrite.current || locks.current.submit || locks.current.upload || expired) return;
    if (!detailedAddress.trim() || !serviceArea || (point && !point.confirmed)) {
      setError('Enter the service area and address, then confirm the pin or choose address only.');
      return;
    }
    locationWrite.current = true;
    setLocationSaving(true);
    setError('');
    try {
      const { draft } = await updateDraftServiceLocation(savedDraft.id, serviceLocationPayload({ serviceArea, detailedAddress, landmark, point }));
      if (draft?.id !== savedDraft.id || draft.status !== 'DRAFT') throw new Error('Unconfirmed location update');
      setSavedDraft(current => current?.id === draft.id ? { ...current, ...draft } : current);
      setEditingLocation(false);
    } catch (failure) {
      if (failure.response?.status === 410) setExpired(true);
      setError('Unable to save the service location. The last saved location is still shown in the draft summary.');
    } finally {
      locationWrite.current = false;
      setLocationSaving(false);
    }
  }

  async function handleSaveDraft(event) {
    event.preventDefault();
    setError('');

    if (savingDraft || savedDraft || locks.current.draft || locks.current.draftDone || draftUncertain) return;
    if (point && !point.confirmed) { setError('Confirm the service pin or choose address only.'); return; }
    try { validateDraft({ categoryId, description, serviceArea, detailedAddress, isEmergency, emergencyType }, categories); }
    catch (failure) { setError(failure.message); return; }

    locks.current.draft = true;
    setSavingDraft(true);
    writeDraftMarker(userId, { stage: 'creating' });

    try {
      const result = await createRepairRequestDraft({
        categoryId,
        subcategoryId: subcategoryId || null,
        description: description.trim(),
        isComplexJob,
        isEmergency,
        emergencyType: isEmergency ? emergencyType : null,
        ...serviceLocationPayload({ serviceArea, detailedAddress, landmark, point }),
      });

      const draft = result?.draft;

      if (!draft?.id || draft.status !== 'DRAFT') {
        throw new Error(
          'We couldn’t confirm that your repair details were saved.',
        );
      }

      locks.current.draftDone = true;
      setSavedDraft(draft);
      writeDraftMarker(userId, { stage: 'draft', requestId: draft.id });
    } catch (err) {
      const uncertain = !err.response || err.response.status >= 500;
      setDraftUncertain(uncertain);
      if (!uncertain) writeDraftMarker(userId, null);
      setError(
        err.response?.data?.message ||
          err.message ||
          'Unable to save your draft. Please try again.',
      );
    } finally {
      locks.current.draft = false;
      setSavingDraft(false);
    }
  }

  async function handleMediaUpload() {
    if (editingLocation || locationWrite.current) return;
    if (!savedDraft?.id) {
      setMediaError('Please save the repair-request draft first.');
      return;
    }

    if (imageFiles.length === 0 && !videoFile) {
      setMediaError('Please select at least one image or one video.');
      return;
    }

    if (mediaUploaded || uploadingMedia || checkingVideo || locks.current.upload || locks.current.mediaDone || mediaUncertain || expired) return;
    try { validateMedia(imageFiles, videoFile); }
    catch (failure) { setMediaError(failure.message); return; }
    locks.current.upload = true;
    writeDraftMarker(userId, { stage: 'uploading', requestId: savedDraft.id });

    setMediaError('');
    setUploadProgress(null);
    setUploadingMedia(true);

    try {
      const result = await uploadRepairRequestMedia(
        savedDraft.id,
        imageFiles,
        videoFile,
        setUploadProgress,
      );

      if (!confirmedMedia(result, savedDraft.id, imageFiles.length, !!videoFile)) {
        throw new Error('We couldn’t confirm that your photos or video were saved.');
      }

      locks.current.mediaDone = true;
      setUploadedMediaResult(result.data);
      setMediaUploaded(true);
      setUploadProgress(100);
      writeDraftMarker(userId, { stage: 'media', requestId: savedDraft.id });
    } catch (err) {
      setMediaUncertain(true);
      if (err.response?.status === 410) setExpired(true);
      setMediaError(
        err.response?.data?.message ||
          err.message ||
          'Unable to upload media. Please try again.',
      );
    } finally {
      locks.current.upload = false;
      setUploadingMedia(false);
    }
  }

  async function handleFinalSubmission() {
    if (editingLocation || locationWrite.current) return;
    if (!savedDraft?.id || !mediaUploaded || submittingRequest || locks.current.submit || locks.current.submitted || expired) return;
    locks.current.submit = true;

    setError('');
    setSubmittingRequest(true);

    try {
      const result = await submitRepairRequest(savedDraft.id);

      if (!confirmedSubmission(result, savedDraft.id)) {
        throw new Error(
          'We couldn’t confirm your submission. Please try submitting again.',
        );
      }

      locks.current.submitted = true;
      setSubmissionResult(result);
      writeDraftMarker(userId, null);
    } catch (err) {
      if (err.response?.status === 410) setExpired(true);
      setError(
        !err.response || err.response.status >= 500
          ? 'We couldn’t confirm your submission. Your request may already be available to providers. You can safely try submitting again without uploading your files again.'
          : err.response.data?.message || 'Unable to submit this draft. Please review the details.',
      );
    } finally {
      locks.current.submit = false;
      setSubmittingRequest(false);
    }
  }

  function resetForm() {
    if ((savedDraft || draftUncertain) && !submissionResult && !window.confirm('Start a new request? This clears the details on this page. Any earlier request will not be deleted.')) return;
    writeDraftMarker(userId, null);
    locks.current.draftDone = false;
    locks.current.mediaDone = false;
    locks.current.submitted = false;
    setInterrupted(null);
    setDraftUncertain(false);
    setMediaUncertain(false);
    setExpired(false);

    setCategoryId('');
    setSubcategoryId('');
    setDescription('');
    setIsComplexJob(false);
    setServiceArea('');
    setDetailedAddress('');
    setLandmark('');
    setPoint(null);
    setEditingLocation(false);
    if (resumeId) navigate(ROUTES.createRepairRequest, { replace: true });
    setIsEmergency(false);
    setEmergencyType('');

    setSavedDraft(null);
    setSubmissionResult(null);
    setImageFiles([]);
    setVideoFile(null);
    setMediaError('');
    setError('');
    setMediaUploaded(false);
    setUploadedMediaResult(null);
    setUploadProgress(null);
    setSavingDraft(false);
    setUploadingMedia(false);
    setSubmittingRequest(false);
    setCheckingVideo(false);
  }

  const primary = 'min-h-12 w-full rounded-xl bg-brand px-5 py-3 text-sm font-semibold text-white outline-none motion-safe:transition-colors hover:bg-[#1648a0] focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
  const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg px-2 py-2 text-sm font-semibold text-brand outline-none hover:bg-brand-light focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50';
  const input = 'mt-2 block min-h-12 w-full min-w-0 max-w-full scroll-mt-24 rounded-xl border border-line bg-white px-3.5 py-3 text-base font-normal text-ink outline-none motion-safe:transition-colors focus:border-brand focus:ring-2 focus:ring-brand/30 aria-invalid:border-danger disabled:bg-page disabled:opacity-60';
  const mediaLocked = uploadingMedia || mediaUploaded || checkingVideo || submittingRequest || mediaUncertain || expired;
  const selectedCategory = categories.find(item => item.id === (submissionResult?.request.categoryId || savedDraft?.categoryId || categoryId))?.name || 'Selected service';
  const currentStep = submissionResult ? 4 : mediaUploaded ? 3 : savedDraft ? 2 : 1;
  const failure = error || mediaError;
  const savedPhotos = uploadedMediaResult?.images.length || 0;
  const attachmentCount = (count, video) => [
    count && `${count} ${count === 1 ? 'photo' : 'photos'}`,
    video && '1 video',
  ].filter(Boolean).join(' and ');
  const resumeMessage = resumeId && (!isProviderRequestId(resumeId) ? 'Invalid draft link.'
    : (resumeResult?.id === resumeId && resumeResult.attempt === resumeAttempt ? resumeResult.message : 'Loading saved draft…'));
  // Associate existing validation messages without running a second validator.
  const invalidField = [
    ['categoryId', /service category/i],
    ['description', /describe the repair/i],
    ['serviceArea', /service area/i],
    ['detailedAddress', /detailed address/i],
    ['emergencyType', /emergency type/i],
  ].find(([, pattern]) => pattern.test(error))?.[0];
  useEffect(() => {
    if (!failure || typeof document === 'undefined') return;
    const field = invalidField && document.getElementById?.(invalidField);
    if (field) field.focus();
    else document.getElementById?.('request-error')?.scrollIntoView({ block: 'nearest' });
  }, [failure, invalidField]);
  const errorProps = field => invalidField === field
    ? { 'aria-invalid': true, 'aria-describedby': 'request-error' }
    : {};
  const locationFields = <ServiceLocationFields serviceArea={serviceArea} address={detailedAddress}
    changeAddress={changeAddress} landmark={landmark} setLandmark={setLandmark} point={point} setPoint={setPoint}
    disabled={savingDraft || locationSaving} savedAddress={savedAddress} addressError={addressError} invalid={invalidField === 'detailedAddress'} />;


  return (
    <section className="mx-auto min-w-0 max-w-3xl space-y-5 [overflow-wrap:anywhere]" aria-labelledby="repair-title">
      <header>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-brand">Request a service · {submissionResult ? 'Complete' : `Step ${currentStep} of 3`}</p>
        <h1 ref={headingRef} tabIndex={-1} id="repair-title" className="scroll-mt-24 outline-none text-2xl font-bold tracking-tight text-navy sm:text-3xl">
          {submissionResult ? 'Your repair request has been submitted!' : mediaUploaded ? 'Review your request' : savedDraft ? 'Your repair details are saved!' : 'Tell us what needs repairing'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {submissionResult ? 'Your request is now ready for service providers to review.' : mediaUploaded ? 'Check the service and address before sending.' : savedDraft ? 'Add a photo or video before the final review.' : 'Choose a service and tell us where you need help. Fields marked * are required.'}
        </p>
      </header>
      <RepairSteps current={currentStep} />

      {resumeMessage ? (
        <div className="space-y-3 rounded-xl border border-line bg-white p-5">
          <p role={resumeMessage === 'Loading saved draft…' ? 'status' : 'alert'}>{resumeMessage}</p>
          {resumeMessage.startsWith('Unable') && <button type="button" className={secondary} onClick={() => setResumeAttempt(value => value + 1)}>Retry draft</button>}
          <Link className={secondary} to={ROUTES.createRepairRequest}>Create a new request</Link>
        </div>
      ) : submissionResult ? (
        <div className="space-y-6 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-7">
          <p role="status" className="sr-only">Submitted successfully</p>
          <RepairSummary photo={<ServicePhoto name={selectedCategory} />} request={submissionResult.request} categoryName={selectedCategory} submitted />
          <button type="button" className={primary} onClick={() => navigate(ROUTES.dashboard)}>Go to Dashboard</button>
        </div>
      ) : savedDraft ? (
        <div className="space-y-6 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-7" aria-busy={uploadingMedia || submittingRequest}>
          <RepairSummary photo={<ServicePhoto name={selectedCategory} />} request={savedDraft} categoryName={selectedCategory} />
          {!editingLocation && !expired && <button type="button" disabled={uploadingMedia || submittingRequest} className={secondary} onClick={openLocationEditor}>Edit service location</button>}
          {editingLocation && <form className="space-y-4" onSubmit={saveDraftLocation}>
            <label className="block text-sm font-semibold text-navy">Service area
              <select required className={input} disabled={locationSaving} value={serviceArea} onChange={event => changeArea(event.target.value)}>
                <option value="">Select your area</option><option value="Islamabad">Islamabad</option><option value="Rawalpindi">Rawalpindi</option>
              </select>
            </label>
            {locationFields}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={locationSaving || expired} className={secondary}>{locationSaving ? 'Saving location…' : 'Save service location'}</button>
              <button type="button" disabled={locationSaving} className={secondary} onClick={() => { setEditingLocation(false); setError(''); }}>Cancel location edit</button>
            </div>
          </form>}
          {!expired && <p className="text-sm text-muted">You can reopen this draft while it is active.</p>}
          {failure && <div role="alert" id="request-error" className="scroll-mt-24 rounded-xl border border-danger/30 bg-red-50 p-4 text-sm text-danger">{failure}</div>}
          {expired && <p role="alert" className="text-sm text-danger">This request has expired. Please start a new request to continue.</p>}
          {mediaUncertain && !expired && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">We couldn’t confirm that your photos or video were saved. Some files may already be stored. To avoid adding them twice, please start a new request instead of uploading again.</p>}

          {!mediaUploaded ? (
            <section aria-labelledby="media-title" className="space-y-5">
              <div>
                <h2 id="media-title" className="text-lg font-bold text-navy">Show us the problem</h2>
                <p className="mt-1 text-sm text-muted">Add at least one photo or video. You can use both.</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 rounded-xl border border-dashed border-brand/50 bg-page p-4 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand">
                  <span className="mb-3 inline-flex rounded-lg bg-brand-light p-2 text-brand"><UploadIcon /></span>
                  <label htmlFor="repairImages" className="block text-sm font-semibold text-navy">Add photos</label>
                  <p id="photos-help" className="mt-1 text-xs leading-relaxed text-muted">JPG, JPEG or PNG · Up to 10 photos · 100 MB each</p>
                  <input id="repairImages" type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" multiple disabled={mediaLocked} onChange={handleImageSelection} aria-describedby={mediaError ? 'photos-help request-error' : 'photos-help'} className="mt-4 block w-full min-w-0 rounded text-xs text-muted outline-none file:mr-2 file:rounded-lg file:border-0 file:bg-brand-light file:px-3 file:min-h-11 file:cursor-pointer file:py-3 file:font-semibold file:text-brand focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50" />
                </div>
                <div className="min-w-0 rounded-xl border border-dashed border-brand/50 bg-page p-4 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand">
                  <span className="mb-3 inline-flex rounded-lg bg-brand-light p-2 text-brand"><UploadIcon video /></span>
                  <label htmlFor="repairVideo" className="block text-sm font-semibold text-navy">Add a video</label>
                  <p id="video-help" className="mt-1 text-xs leading-relaxed text-muted">One MP4 · Up to 5 minutes · 100 MB maximum</p>
                  <input id="repairVideo" type="file" accept=".mp4,video/mp4" disabled={mediaLocked || !!videoFile} onChange={handleVideoSelection} aria-describedby={mediaError ? 'video-help request-error' : 'video-help'} className="mt-4 block w-full min-w-0 rounded text-xs text-muted outline-none file:mr-2 file:rounded-lg file:border-0 file:bg-brand-light file:px-3 file:min-h-11 file:cursor-pointer file:py-3 file:font-semibold file:text-brand focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50" />
                </div>
              </div>
              {checkingVideo && <p role="status" className="text-sm text-muted">Checking your video...</p>}
              {!!(imageFiles.length || videoFile) && (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-navy">Selected files <span className="font-normal text-muted">({attachmentCount(imageFiles.length, videoFile)})</span></h3>
                  <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3">
                    {imageFiles.map(item => <MediaPreview key={item.id} item={item} onRemove={removeImage} disabled={mediaLocked} />)}
                    {videoFile && <MediaPreview item={videoFile} isVideo onRemove={removeVideo} disabled={mediaLocked} />}
                  </div>
                  <p className="text-xs text-muted">Choose Upload &amp; Continue to save these files.</p>
                </div>
              )}
              {uploadingMedia && (
                <div role="status" className="space-y-2 rounded-xl bg-brand-light p-4 text-sm text-brand">
                  <p>{uploadProgress !== null && uploadProgress >= 100 ? 'Files sent. Finishing up...' : 'Uploading your files...'}</p>
                  <div role="progressbar" aria-label="File upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress ?? undefined} aria-valuetext={uploadProgress === null ? 'Uploading files' : undefined} className="h-2 overflow-hidden rounded-full bg-white">
                    <div className="h-full rounded-full bg-brand" style={{width: `${uploadProgress ?? 0}%`}} />
                  </div>
                  <p className="text-xs">{uploadProgress === null ? 'Please keep this page open.' : `${uploadProgress}% transferred`}</p>
                </div>
              )}
              <button type="button" className={primary} disabled={editingLocation || mediaLocked || (!imageFiles.length && !videoFile)} onClick={handleMediaUpload}>{uploadingMedia ? 'Uploading...' : 'Upload & Continue'}</button>
            </section>
          ) : (
            <section aria-labelledby="submit-title" className="space-y-4">
              <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm font-medium text-green-800">Your files are saved: {attachmentCount(savedPhotos, uploadedMediaResult?.video)}.</div>
              <h2 id="submit-title" className="text-lg font-bold text-navy">Ready to send your request?</h2>
              <p className="text-sm leading-relaxed text-muted">Providers can review your request once you submit it.</p>
              <button type="button" onClick={handleFinalSubmission} disabled={editingLocation || submittingRequest || expired} className={primary}>{submittingRequest ? 'Submitting...' : 'Submit Request'}</button>
            </section>
          )}
          {(expired || mediaUncertain) && <button type="button" onClick={resetForm} disabled={uploadingMedia || submittingRequest || checkingVideo} className={secondary}>Start a new request</button>}
        </div>
      ) : (
        <div className="space-y-5 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-7">
          {error && <div role="alert" id="request-error" className="scroll-mt-24 rounded-xl border border-danger/30 bg-red-50 p-4 text-sm text-danger">{error}</div>}
          {interrupted && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
            {isProviderRequestId(interrupted.requestId)
              ? <Link className={secondary} to={`${ROUTES.createRepairRequest}?draft=${encodeURIComponent(interrupted.requestId)}`}>Reopen saved draft</Link>
              : 'We couldn’t restore your previous request. Please enter the details again. If you already submitted it, it may still be available to providers.'}
          </div>}
          {draftUncertain && <div role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p>We couldn’t confirm that your repair details were saved. A request may already exist. Please start a new request if you wish to try again.</p><button type="button" onClick={resetForm} className={secondary}>Start a new request</button></div>}
          {categoryError && <p role="alert" className="text-sm text-danger">{categoryError}</p>}
          {loadingCategories ? <p role="status" className="py-6 text-center text-sm text-muted">Loading service categories...</p> : !categories.length ? (
            <div className="space-y-3 py-6 text-center"><p className="text-sm text-muted">No service categories are currently available. Please try again later.</p><button type="button" onClick={retryCategories} className={secondary}>Reload categories</button></div>
          ) : (
            <form onSubmit={handleSaveDraft} className="space-y-5" aria-busy={savingDraft} noValidate>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-navy">Service details</h2>
                <ServicePhoto name={selectedCategory} />
              </div>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="categoryId" className="text-sm font-semibold text-navy">Service category <span className="text-danger" aria-hidden="true">*</span></label>
                  <select id="categoryId" {...errorProps('categoryId')} required disabled={savingDraft} value={categoryId} onChange={event => { setCategoryId(event.target.value); setSubcategoryId(''); }} className={input}>
                    <option value="">Select a service</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                  </select>
                  {categoryError && <button type="button" onClick={retryCategories} className={secondary}>Reload categories</button>}
                </div>
                <label htmlFor="subcategoryId" className="block min-w-0 text-sm font-semibold text-navy">Specific service (optional)
                  <select id="subcategoryId" className={input} value={subcategoryId} disabled={savingDraft} onChange={e => setSubcategoryId(e.target.value)}>
                    <option value="">General request</option>
                    {categories.find(c => c.id === categoryId)?.subcategories?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
              </div>
              <div>
                <label htmlFor="description" className="text-sm font-semibold text-navy">Describe the problem <span className="text-danger" aria-hidden="true">*</span></label>
                <textarea id="description" required disabled={savingDraft} rows={4} maxLength={5000} value={description} onChange={event => setDescription(event.target.value)} placeholder="For example, the pipe under my kitchen sink leaks when I turn on the tap." aria-invalid={invalidField === 'description'} aria-describedby={invalidField === 'description' ? 'description-count request-error' : 'description-count'} className={input} />
                <p id="description-count" className="mt-1 text-right text-xs text-muted">{description.length}/5000</p>
              </div>
              <div className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="serviceArea" className="text-sm font-semibold text-navy">Service area <span className="text-danger" aria-hidden="true">*</span></label>
                  <select id="serviceArea" {...errorProps('serviceArea')} required disabled={savingDraft} value={serviceArea} onChange={event => changeArea(event.target.value)} className={input}><option value="">Select your area</option><option value="Islamabad">Islamabad</option><option value="Rawalpindi">Rawalpindi</option></select>
                </div>
                <fieldset className="min-w-0">
                  <legend className="px-1 text-sm font-semibold text-navy">Is this urgent?</legend>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-sm font-semibold text-ink">
                    <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line has-checked:border-brand has-checked:bg-brand-light has-checked:text-brand"><input type="radio" name="isEmergency" checked={!isEmergency} disabled={savingDraft} onChange={() => {setIsEmergency(false);setEmergencyType('');}} className="size-4 accent-brand" />No</label>
                    <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line has-checked:border-brand has-checked:bg-brand-light has-checked:text-brand"><input type="radio" name="isEmergency" checked={isEmergency} disabled={savingDraft} onChange={() => setIsEmergency(true)} className="size-4 accent-brand" />Yes</label>
                  </div>
                </fieldset>
              </div>
              {isEmergency && <div><label htmlFor="emergencyType" className="text-sm font-semibold text-navy">Emergency type <span aria-hidden="true" className="text-danger">*</span></label><select id="emergencyType" {...errorProps('emergencyType')} required disabled={savingDraft} value={emergencyType} onChange={event => setEmergencyType(event.target.value)} className={input}><option value="">Select an emergency type</option>{EMERGENCY_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}</select></div>}
              {locationFields}
              <label className="flex items-start gap-3 rounded-xl bg-page p-4"><input type="checkbox" checked={isComplexJob} disabled={savingDraft} onChange={event => setIsComplexJob(event.target.checked)} className="mt-1 size-5 shrink-0 accent-brand" /><span><span className="block text-sm font-semibold text-navy">This may be a complex repair</span><span className="mt-1 block text-xs text-muted">It may need several steps or specialist work.</span></span></label>
              <button type="submit" disabled={savingDraft || loadingCategories || draftUncertain} className={primary}>{savingDraft ? 'Saving your details...' : 'Save & Continue'}</button>
              <p className="text-center text-sm text-muted">Next, add at least one photo or video. You’ll review the request before submitting.</p>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
