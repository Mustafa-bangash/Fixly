import MaintenancePreferences from '../../components/notifications/MaintenancePreferences.jsx';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { selectCurrentUser, logoutSession } from '../../store/authSlice.js';
import { fetchProfile, saveProfile, submitProfilePhoto, removeProfilePhoto } from '../../store/profileSlice.js';
import { buildProfilePatch } from '../../utils/profileValidation.js';
import ProfilePhotoControl from '../../components/common/ProfilePhotoControl.jsx';
import { ROUTES } from '../../utils/routes.js';

const inputClass = 'mt-1.5 w-full rounded-lg border border-line px-3.5 py-2.5 text-sm text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/10';
const labelClass = 'block text-xs font-semibold text-navy';

function ProfileForm({ profile, busy, error, success }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [fields, setFields] = useState(() => ({
    fullName: profile.fullName,
    phone: profile.phone,
    savedAddressText: profile.customerProfile?.savedAddressText || '',
  }));
  const [clientError, setClientError] = useState('');
  const [operation, setOperation] = useState('');
  const photoPending = useRef(false);

  const changeField = (field, value) => {
    setClientError('');
    setFields(current => ({ ...current, [field]: value }));
  };

  async function handleSaveProfile(event) {
    event.preventDefault();
    if (busy) return;
    setClientError('');
    try {
      const patch = buildProfilePatch(profile, fields);
      if (!Object.keys(patch).length) {
        setClientError('There are no changes to save.');
        return;
      }
      setOperation('save');
      const result = await dispatch(saveProfile(patch)).unwrap();
      setFields({
        fullName: result.profile.fullName,
        phone: result.profile.phone,
        savedAddressText: result.profile.customerProfile?.savedAddressText || '',
      });
    } catch (failure) {
      if (failure instanceof Error) setClientError(failure.message);
      // Server failures are displayed from the profile request state.
    } finally {
      setOperation('');
    }
  }

  async function handlePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy || photoPending.current) return;
    photoPending.current = true;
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
    setClientError('');
    setOperation('remove');
    try {
      await dispatch(removeProfilePhoto());
    } finally {
      photoPending.current = false;
      setOperation('');
    }
  }

  async function handleLogout() {
    try {
      await dispatch(logoutSession()).unwrap();
      navigate(ROUTES.home);
    } catch {
      // Phase 1 preserves the session and displays logout failures in Header.
    }
  }

  return (
    <>
      {(clientError || error) && (
        <div role="alert" className="rounded-xl border border-danger/30 bg-red-50 p-3.5 text-sm text-danger">
          {clientError || error}
        </div>
      )}
      {success && !clientError && !error && (
        <div role="status" className="rounded-xl border border-green-300 bg-green-50 p-3.5 text-sm font-semibold text-green-800">
          ✓ {success}
        </div>
      )}
      <form onSubmit={handleSaveProfile} className="rounded-xl border border-line bg-white p-6 shadow-2xs">
        <fieldset disabled={busy} className="space-y-5 disabled:opacity-70">
          <div className="flex items-center gap-4 border-b border-line pb-5">
            <ProfilePhotoControl
              fullName={profile.fullName}
              photoUrl={profile.profilePhotoUrl}
              disabled={busy}
              pending={busy && (operation === 'photo' || operation === 'remove')}
              onUpload={handlePhoto}
              onRemove={handleRemovePhoto}
            />
            <div className="min-w-0">
              <h2 className="break-words text-lg font-bold text-navy">{profile.fullName}</h2>
              <p className="mt-1 text-xs text-muted">Customer Account <span className={profile.isVerified ? 'ml-2 text-green-700' : 'ml-2'}>{profile.isVerified ? '✓ Verified' : 'Not verified'}</span></p>
            </div>
          </div>

          <div>
            <label htmlFor="name" className={labelClass}>Full Name</label>
            <input id="name" type="text" autoComplete="name" required value={fields.fullName} onChange={event => changeField('fullName', event.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="phone" className={labelClass}>Mobile Number</label>
            <input id="phone" type="tel" autoComplete="tel" required value={fields.phone} onChange={event => changeField('phone', event.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="email" className={labelClass}>Email Address</label>
            <input id="email" type="email" readOnly value={profile.email} className={`${inputClass} bg-gray-50 text-muted`} />
          </div>

          <div>
            <label htmlFor="savedAddress" className={labelClass}>Saved Address</label>
            <textarea id="savedAddress" rows={3} maxLength={1000} value={fields.savedAddressText} onChange={event => changeField('savedAddressText', event.target.value)} placeholder="Enter your address" className={inputClass} />
          </div>

          <div className="flex flex-col gap-3 border-t border-line pt-4 sm:flex-row">
            <button type="submit" className="flex-1 rounded-lg bg-brand py-3 text-center text-sm font-bold text-white transition-colors hover:bg-[#1648a0] disabled:opacity-60">
              {busy && operation === 'save' ? 'Saving...' : 'Save Changes'}
            </button>
            <button type="button" onClick={handleLogout} className="rounded-lg border-2 border-danger px-6 py-3 text-center text-sm font-bold text-danger transition-colors hover:bg-danger hover:text-white">Log Out</button>
          </div>
        </fieldset>
      </form>
      <MaintenancePreferences key={profile.id} />
    </>
  );
}

export default function CustomerProfilePage() {
  const dispatch = useDispatch();
  const user = useSelector(selectCurrentUser);
  const { profile, loading, busy, error, success } = useSelector(state => state.profile);
  const userId = user?.id;

  useEffect(() => {
    const request = dispatch(fetchProfile());
    return () => request.abort();
  }, [dispatch, userId]);

  return (
    <div className="mx-auto max-w-[680px] space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-navy sm:text-3xl">Customer Profile</h1>
        <p className="mt-1 text-sm text-muted">Manage your personal details and account photo.</p>
      </div>
      {loading || !profile || profile.id !== userId ? (
        error ? <div role="alert" className="rounded-xl border border-danger/30 bg-red-50 p-4 text-sm text-danger">
          <p>{error}</p>
          <button type="button" onClick={() => dispatch(fetchProfile())} className="mt-3 font-semibold text-brand hover:underline">Try again</button>
        </div> : <p role="status" className="py-12 text-center text-muted">Loading your profile...</p>
      ) : <ProfileForm key={profile.id} profile={profile} busy={busy} error={error} success={success} />}
    </div>
  );
}
