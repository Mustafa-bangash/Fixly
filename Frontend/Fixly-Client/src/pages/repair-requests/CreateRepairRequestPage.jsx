import CustomerBack from '../../components/common/CustomerBack.jsx';
import ServicePhoto from '../../components/common/ServicePhoto.jsx';

import { useEffect, useRef, useState } from 'react';
import {
  createRepairRequestDraft,
  getMyRepairRequest,
  updateDraftClassification,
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
  MAX_IMAGES, MAX_FILE_SIZE, MAX_VIDEO_DURATION, EMERGENCY_TYPES, formatMediaSize,
  categoryFromContext, emergencyFromContext, validateDraft, validateMedia,
  confirmedMedia, confirmedSubmission, readDraftMarker, writeDraftMarker,
} from '../../utils/repairRequest.js';

const fileLimit = formatMediaSize(MAX_FILE_SIZE);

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

  const [serviceArea, setServiceArea] = useState('');
  const [detailedAddress, setDetailedAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [point, setPoint] = useState(null);
  const [editingService, setEditingService] = useState(false);
  const [editingLocation, setEditingLocation] = useState(false);
  const editing = editingService || editingLocation;
  const [locationSaving, setLocationSaving] = useState(false);
  const locationWrite = useRef(false);
  const [resumeResult, setResumeResult] = useState(null);
  const [resumeAttempt, setResumeAttempt] = useState(0);
  // The form is keyed by the route search. Clearing the type must never downgrade an emergency.
  const initialEmergency = emergencyFromContext(location.search);
  const isEmergency = Boolean(initialEmergency);
  const [emergencyType, setEmergencyType] = useState(initialEmergency);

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

  const [reviewingFiles, setReviewingFiles] = useState(false);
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
  }, [savedDraft, mediaUploaded, submissionResult, reviewingFiles, editing]);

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
    if (!savedDraft && !draftUncertain && !savingDraft && !description && !detailedAddress && !landmark && !categoryId && !point) return;
    if (submissionResult) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [savedDraft, draftUncertain, savingDraft, submissionResult, description, detailedAddress, landmark, categoryId, point]);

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
        setMediaError(`${file.name} exceeds the ${fileLimit} file-size limit.`);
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
      setMediaError(`The video exceeds the ${fileLimit} file-size limit.`);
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

  function openServiceEditor() {
    setCategoryId(savedDraft.categoryId);
    setSubcategoryId(savedDraft.subcategoryId || '');
    setError('');
    setEditingService(true);
  }

  async function saveService(event) {
    event.preventDefault();
    if (locks.current.draft || expired) return;
    locks.current.draft = true;
    setSavingDraft(true);
    setError('');
    try {
      const { draft } = await updateDraftClassification(savedDraft.id, categoryId, subcategoryId);
      if (draft?.id !== savedDraft.id || draft.status !== 'DRAFT' ||
          draft.categoryId !== categoryId || (draft.subcategoryId || '') !== subcategoryId) {
        throw new Error('Unconfirmed service change');
      }
      setSavedDraft(current => ({ ...current, ...draft }));
      setEditingService(false);
    } catch (failure) {
      if (failure.response?.status === 410) setExpired(true);
      setError('We couldn’t confirm the new service. Check your selection and try again.');
    } finally {
      locks.current.draft = false;
      setSavingDraft(false);
    }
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
      setError(!serviceArea ? 'Select a service area.' : !detailedAddress.trim() ? 'Enter a detailed address.' : 'Confirm the service pin or choose address only.');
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
    if (editing || locationWrite.current) return;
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
      // Validation rejections happen before storage. A lost response may follow a successful write.
      const rejected = [400, 413, 415, 422].includes(err.response?.status);
      setMediaUncertain(!rejected);
      if (rejected) writeDraftMarker(userId, { stage: 'draft', requestId: savedDraft.id });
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
    if (editing || locationWrite.current) return;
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
    setReviewingFiles(false);
    setExpired(false);

    setCategoryId('');
    setSubcategoryId('');
    setDescription('');
    setServiceArea('');
    setDetailedAddress('');
    setLandmark('');
    setPoint(null);
    setEditingLocation(false);
    if (resumeId) navigate(ROUTES.createRepairRequest, { replace: true });
    setEmergencyType(initialEmergency);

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

  const panel = 'min-w-0 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-6 xl:p-7';
  const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand motion-safe:transition-colors';
  const primary = `${focus} min-h-13 w-full rounded-xl bg-brand px-5 py-3 text-base font-semibold text-white shadow-sm enabled:hover:bg-navy disabled:cursor-not-allowed disabled:bg-navy-light disabled:text-muted disabled:shadow-none`;
  const secondary = `${focus} inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-brand hover:border-brand hover:bg-brand-light disabled:opacity-50`;
  const textAction = `${focus} inline-flex min-h-11 items-center rounded-md font-semibold text-brand underline underline-offset-4 hover:text-navy disabled:opacity-50`;
  const mediaAction = `${focus} inline-flex min-h-11 items-center justify-center rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-navy hover:border-navy hover:bg-navy-light disabled:opacity-50`;
  const picker = 'group flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-xl border border-line bg-page p-4 text-center hover:border-navy/50 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 has-disabled:cursor-not-allowed has-disabled:opacity-60';
  const pickerButton = `${mediaAction} gap-2 px-4 group-hover:border-navy`;
  const input = 'mt-2 block min-h-12 w-full min-w-0 max-w-full scroll-mt-24 rounded-xl border border-line bg-white px-3.5 py-3 text-base font-normal text-ink outline-none motion-safe:transition-colors focus:border-brand focus:ring-2 focus:ring-brand/30 aria-invalid:border-danger disabled:bg-page disabled:opacity-60';
  const videoLabel = videoFile ? 'Video added' : 'Add video';
  const mediaLocked = uploadingMedia || mediaUploaded || checkingVideo || submittingRequest || mediaUncertain || expired;
  const selectedCategory = categories.find(item => item.id === (submissionResult?.request.categoryId || savedDraft?.categoryId || categoryId))?.name || savedDraft?.category?.name || 'Selected service';
  const currentStep = submissionResult ? 4 : editing ? 1 : mediaUploaded && !reviewingFiles ? 3 : savedDraft ? 2 : 1;
  const failure = error || (!editing && mediaError);
  const savedPhotos = uploadedMediaResult?.images.length || 0;
  const attachmentCount = (count, video) => [
    count && `${count} ${count === 1 ? 'photo' : 'photos'}`,
    video && '1 video',
  ].filter(Boolean).join(' and ');
  const resumeMessage = resumeId && (!isProviderRequestId(resumeId) ? 'Invalid draft link.'
    : (resumeResult?.id === resumeId && resumeResult.attempt === resumeAttempt ? resumeResult.message : 'Loading saved draft…'));
  // Associate existing validation messages without running a second validator.
  const invalidField = savedDraft && !editingLocation ? undefined : [
    ['categoryId', /service category/i],
    ['pin-choice', /confirm the service pin/i],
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
  const validation = field => invalidField === field &&
    <p role="alert" id="request-error" className="mt-2 text-sm font-medium text-danger">{error}</p>;
  const services = categories.find(category => category.id === categoryId)?.subcategories || [];
  const linkedService = new URLSearchParams(location.search).get('subcategoryId');
  // Keep catalog choices available for reminder links and the existing draft editor.
  const showSpecificService = editingService || services.some(service => service.id === linkedService);
  const serviceFields = (<>
    <fieldset className="min-w-0" disabled={savingDraft}>
      <legend className="text-xl font-bold tracking-tight text-navy">Choose a service *</legend>
      <div className="mt-3 grid gap-3 min-[540px]:grid-cols-2 md:grid-cols-4">
        {categories.map((category, index) => (
          <label key={category.id} className="relative flex min-w-0 cursor-pointer items-center gap-2 rounded-2xl border border-line p-2 hover:border-brand has-checked:border-brand has-checked:bg-brand-light has-checked:ring-1 has-checked:ring-brand focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 md:flex-col md:items-stretch">
            <span aria-hidden="true" className="w-1/3 shrink-0 md:w-full"><ServicePhoto name={category.name} size="tile" /></span>
            <span className="min-w-0 flex-1 text-base font-bold text-navy md:p-1">
              {category.name}
            </span>
            <input id={index ? `category-${index}` : 'categoryId'} name="categoryId" type="radio" required
              {...errorProps('categoryId')} value={category.id} checked={categoryId === category.id}
              onChange={event => { setCategoryId(event.target.value); setSubcategoryId(''); }}
              className="size-5 shrink-0 scroll-mt-36 accent-brand md:absolute md:right-4 md:top-4" />
          </label>
        ))}
      </div>
      {validation('categoryId')}
    </fieldset>
    {showSpecificService && <div>
      <label htmlFor="subcategoryId" className="block min-w-0 text-base font-semibold text-navy">Specific service (optional)
        <select id="subcategoryId" className={input} value={subcategoryId} disabled={savingDraft} onChange={e => setSubcategoryId(e.target.value)}>
          <option value="">General request</option>
          {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
    </div>}
  </>);
  const locationFields = <ServiceLocationFields serviceArea={serviceArea} address={detailedAddress}
    changeAddress={changeAddress} landmark={landmark} setLandmark={setLandmark} point={point} setPoint={setPoint}
    disabled={savingDraft || locationSaving} savedAddress={savedAddress} addressError={addressError} addressValidation={validation('detailedAddress')} pinValidation={validation('pin-choice')} invalid={invalidField === 'detailedAddress'}>
    <div>
      <label htmlFor="serviceArea" className="text-base font-semibold text-navy">Service area <span className="text-danger" aria-hidden="true">*</span></label>
      <select id="serviceArea" {...errorProps('serviceArea')} required disabled={savingDraft || locationSaving}
        value={serviceArea} onChange={event => changeArea(event.target.value)} className={input}>
        <option value="">Select your area</option>
        <option value="Islamabad">Islamabad</option>
        <option value="Rawalpindi">Rawalpindi</option>
      </select>
      {validation('serviceArea')}
    </div>
  </ServiceLocationFields>;


  const fromHistory = location.state?.fromHistory;
  const fromRequests = resumeId || savedDraft || location.state?.requests;
  const parent = initialEmergency ? ROUTES.emergency : fromHistory ? ROUTES.history : fromRequests ? ROUTES.requests : ROUTES.dashboard;
  const parentLabel = initialEmergency ? 'emergency assistance' : fromHistory ? (location.state.repairId ? 'repair details' : 'repair history') : fromRequests ? 'My Requests' : 'home';
  function checkExit(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const unsaved = draftUncertain || mediaUncertain || (!savedDraft && (description || detailedAddress || landmark || point || categoryId || serviceArea))
      || (!mediaUploaded && (imageFiles.length || videoFile));
    if (savingDraft || uploadingMedia || submittingRequest || checkingVideo ||
        (unsaved && !window.confirm('Leave this request? Unsaved changes will be lost.'))) event.preventDefault();
  }

  return (
    <section className={`mx-auto min-w-0 max-w-[1080px] text-ink [overflow-wrap:anywhere] ${submissionResult ? 'space-y-4' : 'space-y-6'}`} aria-labelledby="repair-title">
      {submissionResult ? <CustomerBack to={ROUTES.dashboard}>Back to home</CustomerBack>
        : !editing && (mediaUploaded && !reviewingFiles && !expired
          ? <CustomerBack disabled={submittingRequest} onClick={() => setReviewingFiles(true)}>Back to saved files</CustomerBack>
          : <CustomerBack to={parent} state={initialEmergency ? { emergencyType: initialEmergency } : location.state}
            onClick={checkExit}>Back to {parentLabel}</CustomerBack>)}
      <header className={submissionResult ? 'text-center' : ''}>
        {submissionResult && <span className="mb-3 inline-flex size-16 items-center justify-center rounded-full bg-brand shadow-sm ring-4 ring-brand-light">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10" /></svg>
        </span>}
        <h1 ref={headingRef} tabIndex={-1} id="repair-title" className="scroll-mt-24 outline-none text-2xl font-bold tracking-tight text-navy sm:text-3xl lg:text-4xl">
          {submissionResult ? 'Request submitted successfully!' : editingService ? 'Change your service' : editingLocation ? 'Update your service location' : reviewingFiles ? 'Saved photos and video' : mediaUploaded ? 'Review your request' : savedDraft ? 'Add photos or a video' : 'Request a service'}
        </h1>
        <p className="mt-2 text-base leading-relaxed text-muted">
          {submissionResult ? 'Eligible providers can now review your request and send offers.' : editing ? 'Save your changes to return to your draft.' : reviewingFiles ? 'Uploaded files can no longer be changed.' : mediaUploaded ? 'Check your details before submitting.' : savedDraft ? 'Add at least one photo or video of the problem.' : 'Choose a service and tell us where you need help. Fields marked * are required.'}
        </p>
      </header>
      {!submissionResult && <RepairSteps current={currentStep} />}

      {resumeMessage ? (
        <div className="space-y-3 rounded-xl border border-line bg-white p-5">
          <p role={resumeMessage === 'Loading saved draft…' ? 'status' : 'alert'}>{resumeMessage}</p>
          {resumeMessage.startsWith('Unable') && <button type="button" className={secondary} onClick={() => setResumeAttempt(value => value + 1)}>Retry draft</button>}
          <Link className={textAction} to={ROUTES.createRepairRequest}>Create a new request</Link>
        </div>
      ) : submissionResult ? (
        <div className={`${panel} mx-auto max-w-4xl`}>
          <p role="status" className="sr-only">Submitted successfully</p>
          <RepairSummary photo={<ServicePhoto name={selectedCategory} />} request={{ ...savedDraft, ...submissionResult.request }} categoryName={selectedCategory} submitted compact />
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <button type="button" className={primary} onClick={() => navigate(`${ROUTES.requests}?request=${encodeURIComponent(submissionResult.request.id)}`)}>View request</button>
          </div>
        </div>
      ) : savedDraft ? (
        <div className={editing ? 'space-y-5' : 'grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-6'}>
          <div className={panel}>
            <RepairSummary photo={<ServicePhoto name={selectedCategory} />} request={savedDraft} categoryName={selectedCategory} compact />
            {!editing && !expired && <div className="mt-4 flex flex-wrap gap-2 [&>button]:grow">
              {categories.length > 0 && <button type="button" disabled={uploadingMedia || submittingRequest || checkingVideo} className={mediaAction} onClick={openServiceEditor}>Edit service</button>}
              <button type="button" disabled={uploadingMedia || submittingRequest || checkingVideo} className={mediaAction} onClick={openLocationEditor}>Edit location</button>
            </div>}
          </div>
          <div className={`${panel} space-y-5`} aria-busy={uploadingMedia || submittingRequest}>
            {editingService && <form className="space-y-4" onSubmit={saveService}>
              {serviceFields}
              <button className={primary} disabled={savingDraft || expired}>{savingDraft ? 'Saving service…' : 'Save service'}</button>
              <button type="button" className={secondary} disabled={savingDraft} onClick={() => { setEditingService(false); setError(''); }}>Cancel service edit</button>
            </form>}
            {editingLocation && <form className="space-y-4" onSubmit={saveDraftLocation} onChange={() => { if (invalidField) setError(''); }}>
              {locationFields}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={locationSaving || expired} className={secondary}>{locationSaving ? 'Saving location…' : 'Save service location'}</button>
                <button type="button" disabled={locationSaving} className={secondary} onClick={() => { setEditingLocation(false); setError(''); }}>Cancel location edit</button>
              </div>
            </form>}
            {failure && !(editingLocation && invalidField) && <div role="alert" id="request-error" className="scroll-mt-24 rounded-xl border border-danger/30 bg-red-50 p-4 text-sm text-danger">{failure}</div>}
            {expired && <p role="alert" className="text-sm text-danger">This request has expired. Please start a new request to continue.</p>}
            {!editing && mediaUncertain && !expired && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">We couldn’t confirm that your photos or video were saved. Some files may already be stored. Reopen the draft to check which files were saved before trying again. <Link className={textAction} to={`${ROUTES.createRepairRequest}?draft=${encodeURIComponent(savedDraft.id)}`} reloadDocument={!!resumeId}>Check saved draft</Link></p>}

            {!editing && (!mediaUploaded ? (
              <section aria-label="Repair attachments" className="space-y-4">
                <div className="grid auto-rows-fr gap-3 sm:grid-cols-2">
                  <label className={picker} htmlFor="repairImages">
                    <span className={pickerButton}><UploadIcon />Add photos</span>
                    <span id="photos-help" className="text-sm text-muted">Up to {MAX_IMAGES} photos · JPG, JPEG or PNG</span>
                    <input id="repairImages" aria-label="Add photos" type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" multiple disabled={mediaLocked} onChange={handleImageSelection}
                      aria-describedby={mediaError ? 'photos-help file-limit request-error' : 'photos-help file-limit'} className="sr-only" />
                  </label>
                  <label className={videoFile ? `${picker} has-disabled:opacity-100!` : picker} htmlFor="repairVideo">
                    <span className={pickerButton} role="status">
                      {videoFile ? <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m4 12 5 5L20 6" /></svg> : <UploadIcon video />}
                      {videoLabel}
                    </span>
                    <span id="video-help" className="text-sm text-muted">1 MP4 video · Up to {MAX_VIDEO_DURATION / 60} minutes</span>
                    <input id="repairVideo" aria-label={videoLabel} type="file" accept=".mp4,video/mp4" disabled={mediaLocked || !!videoFile} onChange={handleVideoSelection}
                      aria-describedby={mediaError ? 'video-help file-limit request-error' : 'video-help file-limit'} className="sr-only" />
                  </label>
                </div>
                <div className="space-y-1 text-sm leading-relaxed text-muted">
                  <p id="file-limit">Maximum {fileLimit} per file. Show the area and a close-up of the problem.</p>
                  <p className="font-medium text-ink">You can’t replace files after uploading.</p>
                </div>
                {checkingVideo && <p role="status" className="rounded-xl bg-brand-light p-4 font-medium text-brand">Checking your video…</p>}
                {!!(imageFiles.length || videoFile) && (
                  <div className="space-y-3">
                    <h3 className="text-base font-semibold text-navy">Selected files <span className="font-normal text-muted">({attachmentCount(imageFiles.length, videoFile)})</span></h3>
                    <div className="grid max-h-[30rem] grid-cols-1 gap-3 overflow-y-auto p-1 min-[480px]:grid-cols-2">
                      {imageFiles.map(item => <MediaPreview key={item.id} item={item} onRemove={removeImage} disabled={mediaLocked} />)}
                      {videoFile && <MediaPreview item={videoFile} isVideo onRemove={removeVideo} disabled={mediaLocked} />}
                    </div>

                  </div>
                )}
                {uploadingMedia && (
                  <div role="status" className="space-y-2 rounded-xl bg-brand-light p-4 text-base text-brand">
                    <p>{uploadProgress !== null && uploadProgress >= 100 ? 'Files sent. Finishing up...' : 'Uploading your files...'}</p>
                    <div role="progressbar" aria-label="File upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress ?? undefined} aria-valuetext={uploadProgress === null ? 'Uploading files' : undefined} className="h-2 overflow-hidden rounded-full bg-white">
                      <div className="h-full rounded-full bg-brand" style={{width: `${uploadProgress ?? 0}%`}} />
                    </div>
                    <p className="text-xs">{uploadProgress === null ? 'Please keep this page open.' : `${uploadProgress}% transferred`}</p>
                  </div>
                )}

                <button type="button" className={primary} disabled={editingLocation || mediaLocked || (!imageFiles.length && !videoFile)} onClick={handleMediaUpload}>{uploadingMedia ? 'Uploading...' : 'Upload & continue'}</button>
              </section>
            ) : (
              <section aria-label="Saved attachments and submission" className="space-y-4">
                <h2 className="flex flex-wrap items-baseline gap-x-2 text-xl font-bold tracking-tight text-navy">
                  Attached files
                  <span className="text-sm font-medium tracking-normal text-muted">({attachmentCount(savedPhotos, uploadedMediaResult.video)})</span>
                </h2>
                <div className={`grid gap-3 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-2 ${reviewingFiles ? '' : 'max-h-96 overflow-y-auto'}`}>
                  {[...uploadedMediaResult.images, uploadedMediaResult.video].filter(Boolean).map((item, index) => {
                    const url = item.fileUrl || item.mediaUrl;
                    const video = index === savedPhotos;
                    const label = video ? 'Repair video' : `Repair photo ${index + 1}`;
                    if (!/^https:\/\//i.test(url)) return <p key={index}>{label} preview unavailable</p>;
                    return video
                      ? <video key={index} controls preload="metadata" aria-label={label} src={url} className="h-44 w-full min-w-0 rounded-xl bg-page object-contain" />
                      : <a key={index} href={url} target="_blank" rel="noopener noreferrer" className="min-w-0 rounded-xl bg-page focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
                        <img src={url} alt={label} className="h-44 w-full rounded-xl object-contain" />
                      </a>;
                  })}
                </div>
                {reviewingFiles ? <button type="button" className={primary} onClick={() => setReviewingFiles(false)}>Continue to review</button> : <>
                  <p className="text-sm leading-relaxed text-muted">Once submitted, eligible providers can review your request and send offers.</p>
                  <button type="button" onClick={handleFinalSubmission} disabled={editingLocation || submittingRequest || expired} className={primary}>
                    {submittingRequest ? 'Submitting...' : 'Submit request'}
                  </button>
                </>}
              </section>
            ))}
            {!editing && (expired || mediaUncertain) && <button type="button" onClick={resetForm} disabled={uploadingMedia || submittingRequest || checkingVideo} className={secondary}>Start a new request</button>}
          </div>
        </div>
      ) : (
        <div className={`${panel} space-y-6`}>
          {error && !invalidField && <div role="alert" id="request-error" className="scroll-mt-24 rounded-xl border border-danger/30 bg-red-50 p-4 text-sm text-danger">{error}</div>}
          {interrupted && <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
            {isProviderRequestId(interrupted.requestId)
              ? <Link className={textAction} to={`${ROUTES.createRepairRequest}?draft=${encodeURIComponent(interrupted.requestId)}`}>Reopen saved draft</Link>
              : 'We couldn’t restore your previous request. Please enter the details again. If you already submitted it, it may still be available to providers.'}
          </div>}
          {draftUncertain && <div role="alert" className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p>We couldn’t confirm that your repair details were saved. A request may already exist. Please start a new request if you wish to try again.</p><button type="button" onClick={resetForm} className={secondary}>Start a new request</button></div>}
          {categoryError && <p role="alert" className="text-sm text-danger">{categoryError}</p>}
          {loadingCategories ? <p role="status" className="py-6 text-center text-sm text-muted">Loading service categories...</p> : !categories.length ? (
            <div className="space-y-3 py-6 text-center"><p className="text-sm text-muted">No service categories are currently available. Please try again later.</p><button type="button" onClick={retryCategories} className={secondary}>Reload categories</button></div>
          ) : (
            <form onChange={() => { if (invalidField) setError(''); }} onSubmit={handleSaveDraft} className="space-y-6" aria-busy={savingDraft} noValidate>
              {serviceFields}
              <div>
                <label htmlFor="description" className="text-base font-semibold text-navy">Describe the problem <span className="text-danger" aria-hidden="true">*</span></label>
                <textarea id="description" required disabled={savingDraft} rows={4} maxLength={5000} value={description} onChange={event => setDescription(event.target.value)} placeholder="For example, the pipe under my kitchen sink leaks when I turn on the tap." aria-invalid={invalidField === 'description'} aria-describedby={invalidField === 'description' ? 'description-count request-error' : 'description-count'} className={input} />
                <p id="description-count" className="mt-1 flex flex-wrap justify-between gap-2 text-sm text-muted">Include what’s wrong, when it started and what you’ve tried. <span>{description.length}/5000</span></p>
                {validation('description')}
              </div>
              {isEmergency && <div>
                <label htmlFor="emergencyType" className="text-base font-semibold text-navy">Emergency type <span aria-hidden="true" className="text-danger">*</span></label>
                <select id="emergencyType" {...errorProps('emergencyType')} required disabled={savingDraft}
                  value={emergencyType} onChange={event => setEmergencyType(event.target.value)} className={input}>
                  <option value="">Select an emergency type</option>
                  {EMERGENCY_TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
                </select>
                {validation('emergencyType')}
              </div>}
              {locationFields}
              <div className="grid items-center gap-4 border-t border-line pt-6 md:grid-cols-[1fr_16rem]">
                <p className="text-sm leading-relaxed text-muted">You can’t edit the description{isEmergency && ' or emergency type'} after saving.</p>
                <button type="submit" disabled={savingDraft || loadingCategories || draftUncertain} className={primary}>{savingDraft ? 'Saving your details...' : 'Save & Continue'}</button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
