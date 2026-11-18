import { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { isConversationId, openProviderConversation } from '../../api/messagingApi.js';
import { getProviderRequest, isProviderRequestId } from '../../api/providerRequestApi.js';
import { restoreSession, selectCurrentUser } from '../../store/authSlice.js';
import { requestDate } from '../../utils/customerRequests.js';
import { ROUTES } from '../../utils/routes.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-5 shadow-2xs sm:p-6';
const unavailable = 'This repair request is no longer available or cannot be accessed.';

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
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="wrap-break-word text-2xl font-bold text-navy sm:text-3xl">{request.category?.name || 'Repair request'}</h1>
        {request.status && <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-semibold text-brand">{request.status}</span>}
        {request.isEmergency && <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-danger">Emergency</span>}
        <button type="button" disabled={openingConversation} onClick={() => askCustomer(request.id)}
          className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1648a0] disabled:opacity-50 sm:ml-auto">
          {openingConversation ? 'Opening conversation…' : 'Ask Customer'}
        </button>
      </header>
      {conversationError && <p role="alert" className="text-sm text-danger">{conversationError}</p>}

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
