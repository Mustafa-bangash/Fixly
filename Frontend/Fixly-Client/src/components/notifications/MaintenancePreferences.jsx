import { useEffect, useRef, useState } from 'react';
import { getMaintenancePreferences, saveMaintenancePreferences } from '../../api/maintenanceApi.js';
import { maintenancePreferencePatch } from '../../utils/maintenanceNotifications.js';

const categories = {
  DIRECT: ['Maintenance reminders', 'Reminders when a service you’ve used is due again.', 'maintenance reminders'],
  RELATED: ['Related services', 'Optional promotions for services related to past repairs.', 'related service promotions'],
  SEASONAL: ['Seasonal recommendations', 'Optional promotions for services suited to the season.', 'seasonal service promotions'],
};

function Channel({ label, checked, disabled, busy, description, onChange }) {
  return <button type="button" role="switch" aria-checked={checked} aria-describedby={description}
    disabled={disabled} aria-disabled={busy || disabled} onClick={() => { if (!busy) onChange(!checked); }}
    className="flex min-h-11 w-full items-center gap-2 rounded-md text-left text-sm font-medium text-ink disabled:cursor-not-allowed disabled:text-muted">
    {label}
    <span aria-hidden="true" className="ml-auto text-xs text-muted">{checked ? 'On' : 'Off'}</span>
    <span aria-hidden="true" className={'flex h-6 w-11 shrink-0 items-center rounded-full p-1 ' +
      (checked ? 'justify-end bg-brand' : disabled ? 'bg-slate-300' : 'bg-slate-500')}>
      <span className="size-4 rounded-full bg-white" />
    </span>
  </button>;
}

export default function MaintenancePreferences() {
  const [preferences, setPreferences] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState({});
  const [feedback, setFeedback] = useState('');
  const [changedKind, setChangedKind] = useState('');
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    getMaintenancePreferences(controller.signal).then(data => {
      if (!controller.signal.aborted) { setPreferences(data.preferences); setError(''); }
    }).catch(() => {
      if (!controller.signal.aborted) setError('Unable to load preferences.');
    });
    return () => controller.abort();
  }, [attempt]);

  async function change(kind, channel, enabled) {
    if (pending.current) return;
    pending.current = true;
    setChangedKind(kind);
    setBusy(true);
    setError('');
    setFeedback('Saving preference…');
    try {
      const patch = maintenancePreferencePatch(kind, channel, enabled, consent[kind]);
      const data = await saveMaintenancePreferences(patch);
      setPreferences(data.preferences);
      if (channel === 'email') setConsent(current => ({ ...current, [kind]: false }));
      setFeedback(categories[kind][0] + ' preference saved.');
    } catch {
      setFeedback('');
      setError('Unable to save this preference. Please try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section className="rounded-2xl border border-line bg-white px-4 py-5 text-sm sm:p-7" aria-labelledby="preferences-title">
    <h2 id="preferences-title" className="text-xl font-semibold text-navy">Notification preferences</h2>
    <p className="mt-1 mb-5 text-muted">Choose which optional updates you want to receive.</p>
    {!preferences && !error && <p role="status" className="mt-4">Loading preferences…</p>}
    {!preferences && error && <p role="alert" className="mt-3 text-danger">{error}{' '}
      <button type="button" className="min-h-10 font-semibold text-navy underline underline-offset-4" onClick={() => {
        setError(''); setAttempt(n => n + 1);
      }}>Reload preferences</button>
    </p>}
    {preferences && Object.entries(categories).map(([kind, [title, description, purpose]]) => {
      const { email, inApp } = preferences[kind];
      const locked = !email && !consent[kind];
      return <fieldset key={kind} className="min-w-0 border-t border-line py-4">
        <legend className="sr-only">{title}</legend>
        <div className="grid items-start gap-x-8 gap-y-2 sm:grid-cols-[1fr_15rem]">
          <div className="sm:pt-2">
            <h3 className="text-base font-semibold text-navy">{title}</h3>
            <p className="mt-1 leading-5 text-muted">{description}</p>
          </div>
          <div>
            <Channel busy={busy} label="In-app notifications" checked={inApp} onChange={value => change(kind, 'inApp', value)} />
            <Channel busy={busy} label="Email notifications" checked={email} disabled={locked}
              description={locked ? 'consent-' + kind : undefined} onChange={value => change(kind, 'email', value)} />
          </div>
        </div>
        {!email && <label id={'consent-' + kind} className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2 text-muted">
          <input type="checkbox" disabled={busy} className="mt-0.5 size-4 shrink-0 accent-brand" checked={Boolean(consent[kind])}
            onChange={event => {
              setConsent({ ...consent, [kind]: event.target.checked });
              setFeedback('');
            }} />
          <span>I consent to receive {purpose} by email. {locked && 'Required to enable email.'}</span>
        </label>}
        <div role="status" className="font-medium text-navy">{changedKind === kind && feedback}</div>
        {changedKind === kind && error && <p role="alert" className="text-danger">{error}</p>}
      </fieldset>;
    })}
    <div className="space-y-1 border-t border-line pt-4 text-[13px] leading-5 text-muted">
      <p>Essential account, booking and dispute notifications are unaffected by these preferences.</p>
      <p>Email depends on delivery availability and capacity. Unsubscribe by turning off email here or using the link in each email.</p>
    </div>
  </section>;
}
