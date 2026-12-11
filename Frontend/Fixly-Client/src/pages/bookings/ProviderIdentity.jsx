import { useState } from 'react';
import ProviderReviewList from '../../components/reviews/ProviderReviewList.jsx';
import ProviderScoreProfile from '../../components/reviews/ProviderScoreProfile.jsx';

export default function ProviderIdentity({ provider, showVerification }) {
  const [failedPhoto, setFailedPhoto] = useState(null);
  const [showReviews, setShowReviews] = useState(false);
  const photo = provider.profilePhotoUrl;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 border-t border-line pt-4">
        {photo && photo !== failedPhoto
          ? <img src={photo} alt={`Profile photo of ${provider.fullName}`} referrerPolicy="no-referrer"
            className="size-16 shrink-0 rounded-full object-cover" onError={() => setFailedPhoto(photo)} />
          : <div className="grid size-16 shrink-0 place-items-center rounded-full bg-navy-light text-xl font-bold text-navy" aria-hidden="true">
            {provider.fullName.trim().slice(0, 1).toUpperCase()}
          </div>}
        <div className="min-w-0 text-sm">
          <p className="wrap-break-word font-semibold text-navy">{provider.fullName}</p>
          {showVerification && <p>{provider.administrativelyVerified ? 'Administratively verified by Fixly' : 'Administrative verification pending'}</p>}
          <ProviderScoreProfile key={provider.id} providerId={provider.id} />
          {showVerification && (!photo || photo === failedPhoto) && <p className="text-muted">Profile photo unavailable</p>}
        </div>
      </div>
      <button type="button" className="text-sm font-semibold text-brand" aria-expanded={showReviews}
        onClick={() => setShowReviews(value => !value)}>{showReviews ? 'Hide Customer Reviews' : 'View Customer Reviews'}</button>
      {showReviews && <ProviderReviewList key={`${provider.id}-${provider.rating?.count}`} providerId={provider.id} />}
    </div>
  );
}
