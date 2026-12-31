import MaintenancePreferences from '../../components/notifications/MaintenancePreferences.jsx';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { fetchProfile, saveProfile, submitProfilePhoto, removeProfilePhoto } from '../../store/profileSlice.js';
import { buildProfilePatch } from '../../utils/profileValidation.js';
import ProfilePhotoControl from '../../components/common/ProfilePhotoControl.jsx';

const inputClass = 'mt-2 min-h-12 w-full rounded-lg border border-[#c7d2df] px-3.5 py-3 text-base text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20 sm:text-[15px]';
const labelClass = 'block text-sm font-semibold text-navy';

function savedFields(profile) {
  return {
    fullName: profile.fullName,
    phone: profile.phone,
    savedAddressText: profile.customerProfile?.savedAddressText || '',
  };
}

function ProfileForm({ profile, busy, error, success }) {
  const dispatch = useDispatch();
  const [fields, setFields] = useState(() => savedFields(profile));
  const saved = savedFields(profile);
  const dirty = Object.keys(saved).some(key => fields[key] !== saved[key]);
  const [showResult, setShowResult] = useState(true);
  const saving = useRef(false);
  const [clientError, setClientError] = useState('');
  const [operation, setOperation] = useState('');
  const photoPending = useRef(false);

  const changeField = (field, value) => {
    setClientError('');
    setShowResult(false);
    setFields(current => ({ ...current, [field]: value }));
  };

  async function handleSaveProfile(event) {
    event.preventDefault();
    if (busy || saving.current || !dirty) return;
    saving.current = true;
    setShowResult(true);
    setClientError('');
    try {
      const patch = buildProfilePatch(profile, fields);
      if (!Object.keys(patch).length) {
        setClientError('There are no changes to save.');
        return;
      }
      setOperation('save');
      const result = await dispatch(saveProfile(patch)).unwrap();
      setFields(savedFields(result.profile));
    } catch (failure) {
      if (failure instanceof Error) setClientError(failure.message);
      // Server failures are displayed from the profile request state.
    } finally {
      saving.current = false;
      setOperation('');
    }
  }

  async function handlePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy || photoPending.current) return;
    photoPending.current = true;
    setShowResult(true);
    setClientError('');
    setOperation('photo');
    try {
      await dispatch(submitProfilePhoto(file)).unwrap();
    } catch (failure) {
      if (failure instanceof Error) setClientError(failure.message);
    } finally {
      photoPending.current = false;
      setOperation('');
    }
  }

  async function handleRemovePhoto() {
    if (busy || photoPending.current) return;
    photoPending.current = true;
    setShowResult(true);
    setClientError('');
    setOperation('remove');
    try {
      await dispatch(removeProfilePhoto());
    } finally {
      photoPending.current = false;
      setOperation('');
    }
  }

  function discard() {
    setFields(saved);
    setClientError('');
    setShowResult(false);
  }

  const problem = clientError || (showResult && error);
  return (
    <form onSubmit={handleSaveProfile} className="rounded-2xl border border-line bg-white px-4 py-5 sm:p-7">
      <fieldset disabled={busy} className="min-w-0">
        <div className="border-b border-line pb-4">
          <ProfilePhotoControl fullName={profile.fullName} photoUrl={profile.profilePhotoUrl}
            disabled={busy} pending={busy && (operation === 'photo' || operation === 'remove')}
            onUpload={handlePhoto} onRemove={handleRemovePhoto}>
            <h2 className="text-xl font-semibold text-navy [overflow-wrap:anywhere]">{profile.fullName}</h2>
            {typeof profile.isVerified === 'boolean' && <p className="mt-1 text-sm text-muted">
              {profile.isVerified ? 'Email verified' : 'Email not verified'}
            </p>}
          </ProfilePhotoControl>
        </div>
        <div className="grid gap-5 py-6 sm:grid-cols-2">
          <div>
            <label htmlFor="name" className={labelClass}>Full name</label>
            <input id="name" type="text" autoComplete="name" required value={fields.fullName} onChange={event => changeField('fullName', event.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="phone" className={labelClass}>Mobile number</label>
            <input id="phone" type="tel" autoComplete="tel" required value={fields.phone} onChange={event => changeField('phone', event.target.value)} className={inputClass} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="email" className={labelClass}>Email address</label>
            <input id="email" type="email" readOnly aria-describedby="email-note" value={profile.email} className={`${inputClass} bg-page read-only:text-muted`} />
            <p id="email-note" className="mt-1.5 text-sm text-muted">Your sign-in email cannot be changed here.</p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="savedAddress" className={labelClass}>Saved address</label>
            <textarea id="savedAddress" rows={2} autoComplete="street-address" maxLength={1000} value={fields.savedAddressText} onChange={event => changeField('savedAddressText', event.target.value)} placeholder="Enter your address" className={inputClass} />
          </div>
        </div>
        {problem && <p role="alert" className="mb-4 text-sm font-medium text-danger">{problem}</p>}
        {showResult && success && !problem && <p role="status" className="mb-4 text-sm font-medium text-green-800">{success}</p>}
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t border-line pt-5 text-sm">
          <span role="status" className="mr-auto text-muted empty:hidden max-sm:w-full">
            {operation === 'save' ? 'Saving changes…' : dirty ? 'Unsaved changes' : ''}
          </span>
          {dirty && <button type="button" onClick={discard} className="min-h-11 font-semibold text-navy underline underline-offset-4">Discard changes</button>}
          <button type="submit" disabled={!dirty || busy} className="min-h-11 rounded-lg bg-brand px-3 sm:px-5 font-semibold text-white hover:bg-navy disabled:cursor-not-allowed disabled:bg-[#586e8c]">
            {operation === 'save' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export default function CustomerProfilePage() {
  const dispatch = useDispatch();
  const user = useSelector(selectCurrentUser);
  const { profile, loading, busy, error, success } = useSelector(state => state.profile);
  const userId = user?.id;
  const [params, setParams] = useSearchParams();
  const notifications = params.get('tab') === 'notifications';
  function selectTab(index) {
    const next = new URLSearchParams(params);
    if (index) next.set('tab', 'notifications');
    else next.delete('tab');
    setParams(next, { replace: true, preventScrollReset: true });
  }

  useEffect(() => {
    const request = dispatch(fetchProfile());
    return () => request.abort();
  }, [dispatch, userId]);

  return (
    <div className="mx-auto max-w-[820px] space-y-5 py-1">
      <h1 className="text-2xl font-semibold tracking-tight text-navy sm:text-4xl">My Profile</h1>
      <div role="tablist" aria-label="Profile settings" className="grid w-fit max-w-full grid-cols-[auto_auto] gap-1 rounded-xl bg-navy-light p-1">
        {['Personal information', 'Notifications'].map((label, index) => {
          const selected = notifications === Boolean(index);
          return <button key={label} type="button" role="tab" id={'profile-tab-' + index}
            aria-controls={'profile-panel-' + index} aria-selected={selected} tabIndex={selected ? 0 : -1}
            className="min-h-11 rounded-lg px-2 text-[13px] font-semibold text-muted aria-selected:bg-white aria-selected:text-navy aria-selected:shadow-xs sm:px-5 sm:text-sm"
            onClick={() => selectTab(index)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'End', 'Home'].includes(event.key)) return;
              event.preventDefault();
              const target = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
              event.currentTarget.parentElement.children[target].focus();
              selectTab(target);
            }}>{label}</button>;
        })}
      </div>
      <div id="profile-panel-0" role="tabpanel" aria-labelledby="profile-tab-0" hidden={notifications}>
        {loading || !profile || profile.id !== userId ? (
          error ? <div role="alert" className="rounded-xl border border-danger/30 bg-red-50 p-4 text-sm text-danger">
            <p>{error}</p>
            <button type="button" onClick={() => dispatch(fetchProfile())} className="mt-3 font-semibold text-brand hover:underline">Try again</button>
          </div> : <p role="status" className="py-12 text-center text-muted">Loading your profile...</p>
        ) : <ProfileForm key={profile.id} profile={profile} busy={busy} error={error} success={success} />}
      </div>
      <div id="profile-panel-1" role="tabpanel" aria-labelledby="profile-tab-1" hidden={!notifications}>
        {userId && <MaintenancePreferences key={userId} />}
      </div>
    </div>
  );
}
