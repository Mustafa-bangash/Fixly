import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { selectCurrentUser } from '../../store/authSlice.js';
import { getMyProfile, updateMyProfile } from '../../api/profileApi.js';

function AvailabilityForm() {
  const [value, setValue] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    getMyProfile(controller.signal).then(({ profile }) => {
      if (typeof profile?.providerProfile?.emergencyAvailable !== 'boolean') throw new Error('Invalid settings');
      if (!controller.signal.aborted) { setValue(profile.providerProfile.emergencyAvailable); setError(''); }
    }).catch(() => { if (!controller.signal.aborted) setError('Unable to load emergency availability.'); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => () => pending.current?.abort(), []);
  async function change(enabled) {
    if (pending.current) return;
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
    <h2 className="text-lg font-bold text-navy">Emergency availability</h2>
    <p className="text-sm text-muted">Choose whether to see and bid on eligible emergency requests in your configured service city. Approved provider verification and an approved matching skill are required. Ordinary requests are unaffected.</p>
    {value === null && !error && <p role="status">Loading emergency availability…</p>}
    {value !== null && <label className="flex items-start gap-3 text-sm font-semibold">
      <input type="checkbox" checked={value} disabled={busy} onChange={e => change(e.target.checked)} className="mt-1 accent-brand" />
      Available for emergency requests
    </label>}
    <p className="text-xs text-muted">Turning this off prevents new emergency bids and revisions. Existing bids and confirmed bookings remain accessible. Arrival times are estimates, not guarantees.</p>
    {busy && <p role="status">Saving emergency availability…</p>}
    {error && <p role="alert">{error} {value === null && <button type="button" onClick={() => setAttempt(n => n + 1)} className="font-semibold text-brand">Retry</button>}</p>}
  </section>;
}
export default function EmergencyAvailabilitySettings() {
  const userId = useSelector(selectCurrentUser)?.id;
  return userId && <AvailabilityForm key={userId} />;
}
