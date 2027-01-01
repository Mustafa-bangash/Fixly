import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { getMyProfile, updateMyProfile } from '../../api/profileApi.js';

function AvailabilityForm({ missing = [], saving, initialValue = null }) {
  const [value, setValue] = useState(initialValue);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  useEffect(() => {
    if (typeof initialValue === 'boolean') return;
    const controller = new AbortController();
    getMyProfile(controller.signal).then(({ profile }) => {
      if (typeof profile?.providerProfile?.emergencyAvailable !== 'boolean') throw new Error('Invalid settings');
      if (!controller.signal.aborted) { setValue(profile.providerProfile.emergencyAvailable); setError(''); }
    }).catch(() => { if (!controller.signal.aborted) setError('Unable to load emergency availability.'); });
    return () => controller.abort();
  }, [attempt, initialValue]);
  useEffect(() => () => pending.current?.abort(), []);
  async function change(enabled) {
    if (pending.current || saving || (enabled && missing.length)) return;
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setError('');
    try {
      const { profile } = await updateMyProfile({ emergencyAvailable: enabled }, controller.signal);
      if (typeof profile?.providerProfile?.emergencyAvailable !== 'boolean') throw new Error('Invalid settings');
      if (!controller.signal.aborted) setValue(profile.providerProfile.emergencyAvailable);
    } catch { if (!controller.signal.aborted) setError('Unable to save emergency availability. Please retry.'); }
    finally { if (!controller.signal.aborted) { pending.current = null; setBusy(false); } }
  }
  return <section aria-label="Emergency availability" className="space-y-3 rounded-xl border border-line bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-navy">Emergency availability</h2>
      {value !== null && <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-navy">
        <input className="peer sr-only" type="checkbox" role="switch" aria-label="Emergency availability"
          aria-describedby="availability-info" checked={value} disabled={busy || saving || (!value && missing.length > 0)}
          onChange={e => change(e.target.checked)} />
        <span className="flex h-7 w-12 items-center rounded-full bg-slate-500 p-1 after:size-5 after:rounded-full after:bg-white peer-checked:justify-end peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-brand peer-disabled:opacity-60" />
        {value ? 'On' : 'Off'}
      </label>}
    </div>
    {value === null && !error && <p role="status">Loading emergency availability…</p>}
    <div id="availability-info" className="space-y-1 text-sm text-muted">
      <p>Changes to this setting are saved immediately.</p>
      {missing.length > 0
        ? <p className="font-medium text-amber-900">Emergency requests require {missing[0]}.</p>
        : <p>Requests must match your saved city and an approved skill.</p>}
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-navy hover:text-brand">How emergency availability works</summary>
        <div className="space-y-1">
          {missing.length > 0 && <p>You need a verified account, provider approval, a saved city and an approved skill matching the request.</p>}
          <p>Turning this off stops new emergency bids and revisions. Existing bids and confirmed bookings remain accessible. Ordinary requests are unaffected.</p>
        </div>
      </details>
    </div>
    {busy && <p role="status">Saving emergency availability…</p>}
    {error && <p role="alert">{error} {value === null && <button type="button" onClick={() => setAttempt(n => n + 1)} className="font-semibold text-brand">Retry</button>}</p>}
  </section>;
}
export default function EmergencyAvailabilitySettings(props) {
  const userId = useSelector(selectCurrentUser)?.id;
  return userId && <AvailabilityForm key={userId} {...props} />;
}
