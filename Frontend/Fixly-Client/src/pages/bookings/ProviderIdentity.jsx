import { useState } from 'react';
import ProviderReviewList from '../../components/reviews/ProviderReviewList.jsx';
import ProviderScoreProfile from '../../components/reviews/ProviderScoreProfile.jsx';

export default function ProviderIdentity({ provider, service, showVerification, renderActions, atArrival, travelling, compact }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const [loadedPhoto, setLoadedPhoto] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const photo = provider.profilePhotoUrl;
  const hasPhoto = photo && photo !== failedPhoto;
  const verifying = Boolean(renderActions);
  const verified = provider.administrativelyVerified;
  const compactDetails = verifying || compact;
  const pending = compactDetails && !verified;
  const size = verifying && hasPhoto ? 'size-28 sm:size-36 rounded-xl'
    : verifying ? 'size-[68px] rounded-full' : 'size-14 rounded-full';
  const warning = !hasPhoto
    ? verified ? 'Profile photo unavailable.' : 'Profile photo unavailable. Fixly verification is still pending.'
    : !verified ? 'Fixly hasn’t verified this provider yet.' : null;
  const initials = provider.fullName.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0)).join('').toUpperCase();
  const detailsButton = (
    <button type="button" className={compactDetails ? 'min-h-11 text-left font-semibold text-navy underline underline-offset-4' : 'min-h-11 w-full rounded-lg border border-navy/40 px-3 font-semibold text-navy hover:bg-page'} aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}>{expanded ? 'Hide provider details' : 'View provider details'}</button>
  );
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-line bg-white p-4 text-sm sm:p-5">
      <div>
        <h2 className="text-lg font-bold text-navy">{verifying ? 'Verify your provider' : 'Your provider'}</h2>
        {verifying && <p className="text-ink">{hasPhoto
          ? 'Compare the person who arrived with the name and photo below.'
          : 'Check that the person who arrived is your assigned provider.'}</p>}
      </div>
      <div className={verifying && hasPhoto ? 'flex flex-col items-start gap-3 min-[400px]:flex-row min-[400px]:items-center' : 'flex items-center gap-3'}>
        {hasPhoto
          ? <img src={photo} alt={`Profile photo of ${provider.fullName}`} referrerPolicy="no-referrer"
            className={`${size} shrink-0 object-cover`} onLoad={() => setLoadedPhoto(photo)} onError={() => setFailedPhoto(photo)} />
          : <div className={`${size} grid shrink-0 place-items-center bg-navy text-lg font-bold text-white`} aria-hidden="true">{initials}</div>}
        <div className="min-w-0">
          <p className="text-lg font-bold leading-snug text-navy">{provider.fullName}</p>
          <p className="text-muted">{service}</p>
          {showVerification && <p className={`mt-1 flex items-center gap-1.5 font-medium ${verified ? 'text-navy' : pending ? 'text-amber-800' : 'text-muted'}`}>
            {pending && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-amber-600" />}
            {verified && <svg aria-hidden="true" className="size-4 shrink-0 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" />
            </svg>}{travelling || atArrival || compact
            ? verified ? 'Verified by Fixly' : 'Fixly verification pending'
            : verified ? 'Administratively verified by Fixly' : 'Administrative verification pending'}</p>}
          {compactDetails && detailsButton}
        </div>
      </div>
      {!compactDetails && detailsButton}
      {expanded && <div className="space-y-3 [&_button]:text-navy">
        <ProviderScoreProfile key={provider.id} providerId={provider.id} />
        <h3 className="font-semibold text-navy">Customer reviews</h3>
        <ProviderReviewList key={`${provider.id}-${provider.rating?.count}`} providerId={provider.id} offerDetails />
      </div>}
      {verifying && warning && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 leading-relaxed text-amber-950">
        <p className="font-semibold">{warning}</p>
        <p>If you can’t establish that this is your assigned provider, do not confirm their identity or allow work to begin.</p>
      </div>}
      {verifying && renderActions(Boolean(hasPhoto && loadedPhoto === photo && verified))}
    </section>
  );
}
