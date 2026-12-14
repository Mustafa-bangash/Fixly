import { emergencyTypeLabel } from '../../utils/repairRequest.js';
import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { generatePath, Link, useNavigate, useParams } from 'react-router-dom';
import { isConversationId, openProviderConversation } from '../../api/messagingApi.js';
import { getProviderRequest, isProviderRequestId, submitProviderBid } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs sm:p-6';
const unavailable = 'This repair request is no longer available or cannot be accessed.';
const action = 'rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] disabled:opacity-50';
const field = 'mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink focus-visible:outline-brand';
const bidValidationMessages = new Set([
  'An estimated arrival time is required for emergency bids.',
  'ETA must be a positive integer number of minutes.',
  'Price must be a positive PKR decimal string with up to two fractional digits.',
  'A proposal of 1 to 1000 characters is required.',
  'Contact details and off-platform arrangements cannot be shared before booking. Keep the conversation on Fixly.',
]);

const bidStatuses = {
  PROFILE_VERIFICATION_PENDING: ['◷', 'Verification Pending', 'Your provider profile is awaiting verification.'],
  SKILL_APPROVAL_PENDING: ['◷', 'Skill Approval Pending', 'Your matching skill is awaiting approval.'],
  SKILL_NOT_AVAILABLE: ['ⓘ', 'Skill Not Available', 'You do not have an eligible skill for this job.'],
  BID_SUBMITTED: ['✓', 'Bid Submitted', 'You already sent an offer for this job.'],
  BIDDING_CLOSED: ['◷', 'Bidding Closed', 'This job is no longer accepting offers.'],
  JOB_ALREADY_ASSIGNED: ['ⓘ', 'Job Already Assigned', 'The customer has already selected an offer.'],
  UNAVAILABLE: ['ⓘ', 'Unable to Submit Bid', 'You cannot submit an offer for this job right now.'],
};

function bidBlockReason(request) {
  if (request.bidEligibility?.reason === 'JOB_ALREADY_ASSIGNED' || request.hasAcceptedBid) return 'JOB_ALREADY_ASSIGNED';
  if (request.myBid?.status === 'PENDING') return 'BID_SUBMITTED';
  if (request.status !== 'OPEN' || request.biddingDeadline == null ||
      Date.parse(request.biddingDeadline) <= Date.now()) return 'BIDDING_CLOSED';

  const eligibility = request.bidEligibility;
  if (eligibility?.canSubmit === true && eligibility.reason === null &&
      Number.isFinite(Date.parse(request.biddingDeadline))) return null;
  return typeof eligibility?.reason === 'string' && Object.hasOwn(bidStatuses, eligibility.reason)
    ? eligibility.reason : 'UNAVAILABLE';
}

function mediaUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? value : null;
  } catch {
    return null;
  }
}

function RequestMedia({ media, failedMedia, onMediaError }) {
  const attachments = media.filter(item => item?.id && ['PHOTO', 'VIDEO'].includes(item.mediaType));
  return (
    <section className={panel} aria-labelledby="request-media">
      <h2 id="request-media" className="text-lg font-bold text-navy">Photos and videos</h2>
      {attachments.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No photos or videos were provided.</p>
      ) : (
        <ul className="mt-4 grid gap-4 sm:grid-cols-2">
          {attachments.map((item, index) => {
            const video = item.mediaType === 'VIDEO';
            const label = `Repair request ${video ? 'video' : 'photo'} ${index + 1}`;
            const src = mediaUrl(item.fileUrl);
            const preview = 'aspect-video w-full bg-page object-contain';
            const onError = () => onMediaError(item.id);
            return (
              <li key={item.id} className="min-w-0 overflow-hidden rounded-xl border border-line">
                {!src || failedMedia.has(item.id) ? (
                  <p role="status" className="px-4 py-6 text-center text-sm text-muted">{label} is unavailable.</p>
                ) : video ? (
                  <video src={src} controls playsInline preload="metadata" aria-label={label} onError={onError} className={preview} />
                ) : (
                  <a href={src} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label.toLowerCase()} in a new tab`} className="block focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand">
                    <img src={src} alt={label} loading="lazy" onError={onError} className={preview} />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DetailsError({ message, onRetry }) {
  return (
    <section role="alert" className={`${panel} text-center`}>
      <h1 className="text-xl font-bold text-navy">Repair request</h1>
      <p className="mt-2 text-sm text-muted">{message}</p>
      {onRetry && (
        <button type="button" className="mt-4 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0]" onClick={onRetry}>
          Retry
        </button>
      )}
    </section>
  );
}

function RequestDetails({ id, providerId }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const opening = useRef(null);
  const [openingConversation, setOpeningConversation] = useState(false);
  const [conversationError, setConversationError] = useState('');

  useEffect(() => () => opening.current?.abort(), []);

  async function askCustomer(requestId) {
    if (opening.current) return;
    const controller = new AbortController();
    opening.current = controller;
    setOpeningConversation(true);
    setConversationError('');
    try {
      const { conversation } = await openProviderConversation(requestId, controller.signal);
      if (controller.signal.aborted) return;
      if (!isConversationId(conversation?.id) || conversation.requestId !== requestId ||
          conversation.providerId !== providerId) {
        throw new Error('Invalid conversation response');
      }
      await navigate({
        pathname: ROUTES.providerMessages,
        search: new URLSearchParams({ conversationId: conversation.id }).toString(),
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error?.response?.status;
      if (status === 401) {
        setConversationError('Your session could not be confirmed. Please sign in again.');
        dispatch(restoreSession());
      } else {
        setConversationError(status === 403 || status === 404
          ? 'A conversation is unavailable for this repair request.'
          : 'Unable to open the conversation. Please try again.');
      }
    } finally {
      if (!controller.signal.aborted) {
        opening.current = null;
        setOpeningConversation(false);
      }
    }
  }
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [failedMedia, setFailedMedia] = useState(new Set());
  const submission = useRef(null);
  const [formOpen, setFormOpen] = useState(false);
  const [price, setPrice] = useState('');
  const [etaMinutes, setEtaMinutes] = useState('');
  const [warrantyDays, setWarrantyDays] = useState(0);
  const [proposal, setProposal] = useState('');
  const [errors, setErrors] = useState({});
  const [bidError, setBidError] = useState('');
  const [bidSuccess, setBidSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [blockedAttempt, setBlockedAttempt] = useState(null);
  const [expiredDeadline, setExpiredDeadline] = useState(null);
  const refresh = () => setAttempt(value => value + 1);
  const deadline = result?.request?.biddingDeadline ?? null;

  useEffect(() => () => submission.current?.abort(), []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    function reloadOnFocus() {
      if (!submission.current) setAttempt(value => value + 1);
    }
    window.addEventListener('focus', reloadOnFocus);
    return () => window.removeEventListener('focus', reloadOnFocus);
  }, []);

  useEffect(() => {
    const cutoff = Date.parse(deadline);
    if (!Number.isFinite(cutoff)) return;
    let timer;
    function checkDeadline() {
      const remaining = cutoff - Date.now();
      if (remaining <= 0) setExpiredDeadline(deadline);
      else timer = setTimeout(checkDeadline, Math.min(remaining, 2147483647));
    }
    checkDeadline();
    return () => clearTimeout(timer);
  }, [deadline]);

  function closeForm() {
    setFormOpen(false);
    setPrice('');
    setProposal('');
    setErrors({});
    setBidError('');
  }

  async function submitBid(event) {
    event.preventDefault();
    if (submission.current || blockedAttempt === attempt || result?.attempt !== attempt || bidBlockReason(result.request)) return;
    const note = proposal.trim();
    const validation = {};
    if (!/^(?:0|[1-9]\d{0,34})(?:\.\d{1,2})?$/.test(price) || !/[1-9]/.test(price) || /\s/.test(price)) {
      validation.price = 'Enter a positive PKR amount with up to 35 whole digits and two decimal places.';
    }
    if (!note) validation.proposal = 'Enter a proposal.';
    else if (note.length > 1000 || note.includes('\u0000')) validation.proposal = 'Enter a valid proposal of up to 1,000 characters.';
    if ((result.request.isEmergency || etaMinutes !== '') && (!/^[1-9]\d*$/.test(etaMinutes) || Number(etaMinutes) > 2147483647)) {
      validation.etaMinutes = 'Enter an estimated arrival time in whole minutes (1–2147483647).';
    }
    setErrors(validation);
    setBidError('');
    if (Object.keys(validation).length) return;

    const controller = new AbortController();
    submission.current = controller;
    setSubmitting(true);
    try {
      const bid = await submitProviderBid(result.request.id, { price, note, warrantyDays, ...(etaMinutes !== '' ? { etaMinutes: Number(etaMinutes) } : {}) }, controller.signal);
      if (controller.signal.aborted) return;
      if (bid.providerId !== providerId) throw new Error('Invalid bid provider');
      setResult(previous => ({ ...previous, request: { ...previous.request, myBid: { id: bid.id, status: bid.status } } }));
      closeForm();
      setBidSuccess(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      const { status, data } = error?.response ?? {};
      if (status === 400) {
        setBidError(bidValidationMessages.has(data?.message) ? data.message : 'Check your bid amount and proposal and try again.');
      } else if (status === 401) {
        setBlockedAttempt(attempt);
        setBidError('Your session could not be confirmed. Please sign in again.');
        setFormOpen(false);
        dispatch(restoreSession());
      } else if (status === 403 || status === 409) {
        setBidError(bidStatuses.UNAVAILABLE[2]);
        setFormOpen(false);
        refresh();
      } else {
        if (status === 404) setBidError(unavailable);
        else {
          setBidError('We could not confirm whether your bid was submitted. Check the refreshed bid status before trying again.');
        }
        refresh();
      }
    } finally {
      if (!controller.signal.aborted) {
        submission.current = null;
        setSubmitting(false);
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      await Promise.resolve();
      if (signal.aborted) return;
      try {
        const request = await getProviderRequest(id, signal);
        if (!signal.aborted) setResult({ attempt, request });
      } catch (error) {
        if (signal.aborted) return;
        const status = error?.response?.status;
        setResult({ attempt, error: true, status });
        if (status === 401) dispatch(restoreSession());
      }
    }
    load();
    return () => controller.abort();
  }, [id, attempt, dispatch]);

  if (result?.attempt !== attempt) {
    return <p role="status" className={`${panel} text-center text-sm text-muted`}>Loading request details…</p>;
  }

  if (result.error) {
    switch (result.status) {
      case 400: return <DetailsError message="This repair request link is invalid." />;
      case 403:
      case 404: return <DetailsError message={unavailable} />;
      case 401: return <DetailsError message="Your session could not be confirmed. Please sign in again." />;
      default:
        return <DetailsError message="Unable to load request details. Please try again." onRetry={() => setAttempt(value => value + 1)} />;
    }
  }

  const { request } = result;
  const reason = bidBlockReason(request) ?? (expiredDeadline === deadline ? 'BIDDING_CLOSED' : null);
  const canBid = blockedAttempt !== attempt && reason === null;
  const status = reason && bidStatuses[reason];
  const hasBid = request.myBid?.status === 'PENDING';
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="wrap-break-word text-2xl font-bold text-navy sm:text-3xl">{request.category?.name || 'Repair request'}</h1>
        {request.status && <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">{request.status}</span>}
        {request.isEmergency && <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-danger">Emergency · {emergencyTypeLabel(request.emergencyType)}</span>}
        <button type="button" disabled={openingConversation} onClick={() => askCustomer(request.id)}
          className={`${action} sm:ml-auto`}>
          {openingConversation ? 'Opening conversation…' : 'Ask Customer'}
        </button>
        {canBid && !formOpen && <button type="button" className={action} onClick={() => { setBidError(''); setFormOpen(true); }}>Submit Bid</button>}
      </header>
      {status && (
        <section className={`${panel} flex items-start gap-3`} aria-label="Bid status">
          <span aria-hidden="true" className="text-xl text-brand">{status[0]}</span>
          <div>
            <div role="status">
              <h2 className="text-lg font-bold text-navy">{status[1]}</h2>
              <p className="mt-1 text-base text-ink">{status[2]}</p>
            </div>
            {hasBid && isProviderRequestId(request.myBid.id) && (
              <Link to={generatePath(ROUTES.providerBidDetail, { bidId: request.myBid.id })} className="mt-2 inline-block font-semibold text-brand underline">View My Bid</Link>
            )}
          </div>
        </section>
      )}
      {conversationError && <p role="alert" className="text-sm text-danger">{conversationError}</p>}
      {bidSuccess && <p role="status" className="text-sm text-brand">Your bid has been submitted successfully.</p>}
      {bidError && (canBid || blockedAttempt === attempt) && <p role="alert" className="text-sm text-danger">{bidError}</p>}
      {formOpen && canBid && (
        <form className={`${panel} space-y-4`} aria-labelledby="bid-form-title" onSubmit={submitBid} noValidate>
          <h2 id="bid-form-title" className="text-lg font-bold text-navy">Submit a bid</h2>
          <label className="block text-sm font-semibold text-navy">Workmanship warranty (optional)
            <select className={field} value={warrantyDays} onChange={event => setWarrantyDays(Number(event.target.value))} disabled={submitting}>
              {[0, 7, 15, 30, 60, 90].map(days => <option key={days} value={days}>{days ? `${days} days` : 'No Warranty'}</option>)}
            </select>
          </label>
          <div>
            <label htmlFor="bid-price" className="text-sm font-semibold text-navy">Your Bid Amount (PKR)</label>
            <input id="bid-price" type="text" inputMode="decimal" required className={field} value={price}
              onChange={event => setPrice(event.target.value)} disabled={submitting}
              aria-invalid={Boolean(errors.price)} aria-describedby={errors.price ? 'bid-price-error' : undefined} />
            {errors.price && <p id="bid-price-error" className="mt-1 text-sm text-danger">{errors.price}</p>}
          </div>
          <div>
            <label htmlFor="bid-proposal" className="text-sm font-semibold text-navy">Proposal</label>
            <textarea id="bid-proposal" required rows={4} className={field} value={proposal}
              placeholder="Briefly explain how you plan to complete this repair."
              onChange={event => setProposal(event.target.value)} disabled={submitting}
              aria-invalid={Boolean(errors.proposal)} aria-describedby={errors.proposal ? 'bid-privacy bid-proposal-error' : 'bid-privacy'} />
            <p id="bid-privacy" className="mt-1 text-sm text-muted">Keep your proposal within 1,000 characters. Sharing phone numbers, emails, or external contact details before booking is prohibited.</p>
            {errors.proposal && <p id="bid-proposal-error" className="mt-1 text-sm text-danger">{errors.proposal}</p>}
          </div>
          <div>
            <label htmlFor="bid-eta" className="text-sm font-semibold text-navy">Estimated arrival time in minutes {request.isEmergency ? '(required)' : '(optional)'}</label>
            <input id="bid-eta" type="number" min="1" max="2147483647" step="1" required={request.isEmergency} value={etaMinutes} onChange={e => setEtaMinutes(e.target.value)} disabled={submitting} className={field} aria-describedby="bid-eta-help" aria-invalid={Boolean(errors.etaMinutes)} />
            <p id="bid-eta-help" className="text-sm text-muted">This is an estimate, not a guarantee.</p>
            {errors.etaMinutes && <p role="alert" className="text-sm text-danger">{errors.etaMinutes}</p>}
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={submitting} onClick={closeForm} className="rounded-xl border border-line px-5 py-2.5 text-sm font-semibold text-navy disabled:opacity-50">Cancel</button>
            <button type="submit" className={action} disabled={submitting}>{submitting ? 'Submitting bid…' : 'Submit Bid'}</button>
          </div>
        </form>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          <section className={panel} aria-labelledby="request-description">
            <h2 id="request-description" className="text-lg font-bold text-navy">Repair description</h2>
            <p className="mt-3 whitespace-pre-wrap wrap-break-word text-sm leading-relaxed text-ink">{request.description?.trim() || 'No description provided.'}</p>
          </section>
          <RequestMedia media={request.media} failedMedia={failedMedia} onMediaError={id => setFailedMedia(previous => new Set([...previous, id]))} />
        </div>

        <section className={panel} aria-labelledby="request-information">
          <h2 id="request-information" className="text-lg font-bold text-navy">Request information</h2>
          <dl className="mt-4 space-y-4 text-sm">
            <div>
              <dt className="font-semibold text-navy">Service area</dt>
              <dd className="mt-1 wrap-break-word text-muted">{request.serviceArea?.trim() || 'Not provided'}</dd>
            </div>
            <div>
              <dt className="font-semibold text-navy">Date posted</dt>
              <dd className="mt-1 text-muted">{requestDate(request.submittedAt || request.createdAt)}</dd>
            </div>
            <div>
              <dt className="font-semibold text-navy">Bidding deadline</dt>
              <dd className="mt-1 text-muted">{request.biddingDeadline === null ? 'No deadline specified' : requestDate(request.biddingDeadline)}</dd>
            </div>
          </dl>
        </section>
      </div>
    </>
  );
}

export default function ProviderJobDetailPage() {
  const { id } = useParams();
  const providerId = useSelector(selectCurrentUser)?.id;
  return (
    <div className="space-y-6">
      <Link to={ROUTES.providerRequests} className="inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline">
        ← Back to Available Jobs
      </Link>
      {!isProviderRequestId(id)
        ? <DetailsError message="This repair request link is invalid." />
        : providerId && <RequestDetails key={`${providerId}:${id}`} id={id} providerId={providerId} />}
    </div>
  );
}
