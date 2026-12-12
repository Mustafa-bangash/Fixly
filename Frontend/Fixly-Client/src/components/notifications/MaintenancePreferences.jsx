import { useEffect, useState } from 'react';
import { getMaintenancePreferences, saveMaintenancePreferences } from '../../api/maintenanceApi.js';
import { maintenanceLabels, maintenancePreferencePatch } from '../../utils/maintenanceNotifications.js';
export default function MaintenancePreferences() {
  const [preferences, setPreferences] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    getMaintenancePreferences(controller.signal).then(data => { if (!controller.signal.aborted) { setPreferences(data.preferences); setError(''); } })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load preferences.'); });
    return () => controller.abort();
  }, [attempt]);
  async function change(kind, channel, enabled) {
    setBusy(true); setError('');
    try {
      const data = await saveMaintenancePreferences(maintenancePreferencePatch(kind, channel, enabled, consent[kind]));
      setPreferences(data.preferences); setConsent({});
    } catch { setError('Unable to save preferences. Please retry.'); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-xl border border-line bg-white p-6" aria-label="Maintenance notification preferences">
    <h2 className="text-lg font-bold">Maintenance notifications</h2>
    <p className="text-sm text-muted">Choose each channel independently. Email reminders are sent when delivery is enabled and capacity is available. You can unsubscribe from each email type using its email link. Essential account, booking and dispute alerts are unaffected.</p>
    {error && <p role="alert">{error} <button type="button" onClick={() => setAttempt(n => n + 1)}>Reload preferences</button></p>}
    {!preferences && !error && <p role="status">Loading preferences…</p>}
    {preferences && Object.entries(maintenanceLabels).map(([kind, label]) => <fieldset key={kind} disabled={busy} className="space-y-3 border-t border-line py-3">
      <legend className="font-semibold">{label}</legend>
      <label className="flex items-center gap-3"><input type="checkbox" checked={preferences[kind].inApp} onChange={e => change(kind, 'inApp', e.target.checked)} />In-app</label>
      {!preferences[kind].email && <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={!!consent[kind]} onChange={e => setConsent({ ...consent, [kind]: e.target.checked })} />I explicitly consent to receive {label.toLowerCase()} emails.</label>}
      <label className="flex items-center gap-3"><input type="checkbox" checked={preferences[kind].email} disabled={!preferences[kind].email && !consent[kind]} onChange={e => change(kind, 'email', e.target.checked)} />Email</label>
    </fieldset>)}
    {busy && <p role="status">Saving preferences…</p>}
  </section>;
}
