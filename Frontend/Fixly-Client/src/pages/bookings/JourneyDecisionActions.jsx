import { useEffect, useRef, useState } from 'react';
import { confirmCompletion, decideIdentity, markArrival, raiseCompletionConcern } from '../../api/bookingApi.js';

const actions = {
  complete: {
    label: 'Confirm Completion',
    title: 'Confirm service completion?',
    description: 'Confirming completion acknowledges that the service has ended. The problem may still be partially resolved or unresolved.',
    submit: 'Confirm Completion',
  },
  concern: {
    label: 'Raise a Concern',
    title: 'Raise a concern about this service?',
    description: 'Your concern will be saved and completion will be blocked while it is open.',
    submit: 'Submit Concern',
  },
  arrival: {
    label: "I've Arrived",
    title: 'Confirm your arrival?',
    description: 'Both participants will stop sharing live location and the customer can verify your identity.',
    submit: 'Confirm Arrival',
  },
  confirm: {
    label: 'Confirm identity',
    title: 'Confirm the provider’s identity?',
    description: 'Confirm that the person who arrived is the assigned provider. This decision is final.',
    submit: 'Confirm Identity',
  },
  mismatch: {
    label: 'Report mismatch',
    title: 'Report an identity mismatch?',
    description: 'This sends a report to Fixly and blocks repair start for this booking.',
    submit: 'Submit Report',
  },
};

export default function JourneyDecisionActions({ bookingId, role, button, onSuccess, onFailure, completion = false, identityReady }) {
  const dialog = useRef(null);
  const request = useRef(null);
  const [action, setAction] = useState(completion ? 'complete' : role === 'provider' ? 'arrival' : 'confirm');
  const [pending, setPending] = useState(false);
  const identity = !completion && role === 'customer';
  const choice = 'min-h-12 rounded-lg border px-3 py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2';
  const confirmStyle = identityReady ? 'border-brand bg-brand text-white hover:bg-navy' : 'border-navy/40 text-navy hover:bg-page';
  const copy = actions[action];
  const needsReason = action === 'mismatch' || action === 'concern';
  useEffect(() => () => request.current?.abort(), []);

  function open(next) {
    setAction(next);
    dialog.current?.showModal();
  }

  async function submit(event) {
    event.preventDefault();
    if (request.current) return;
    const fields = event.currentTarget.elements;
    const details = needsReason ? { reason: fields.reason.value, description: fields.description.value } : {};
    if (needsReason && !details.reason.trim()) {
      fields.reason.setCustomValidity('Enter a reason for the report.');
      fields.reason.reportValidity();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const booking = action === 'arrival' ? await markArrival(bookingId, controller.signal)
        : action === 'complete' ? await confirmCompletion(bookingId, controller.signal)
          : action === 'concern' ? await raiseCompletionConcern(bookingId, details, controller.signal)
            : await decideIdentity(bookingId, { decision: action === 'mismatch' ? 'MISMATCH' : 'CONFIRMED', ...details }, controller.signal);
      if (!controller.signal.aborted) {
        dialog.current?.close();
        onSuccess(booking);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        dialog.current?.close();
        onFailure(error.response?.status);
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div className={identity || completion ? 'grid gap-3 sm:grid-cols-2' : 'flex flex-wrap gap-2'}>
      {(completion ? ['complete', 'concern'] : role === 'provider' ? ['arrival'] : ['confirm', 'mismatch']).map(key =>
        <button key={key} type="button" className={identity
          ? `${choice} ${key === 'mismatch' ? 'border-danger text-danger hover:bg-page' : confirmStyle}`
          : key === 'complete' ? `${choice} border-brand bg-brand text-white hover:bg-navy`
            : key === 'concern' ? `${choice} border-navy/40 text-navy hover:bg-page` : button} onClick={() => open(key)}>{actions[key].label}</button>)}
      <dialog ref={dialog} aria-labelledby="journey-decision-title"
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-white p-5 text-ink backdrop:bg-black/50"
        onCancel={event => { if (request.current) event.preventDefault(); }}>
        <form className="space-y-3" onSubmit={submit} aria-busy={pending}>
          <h3 id="journey-decision-title" className="text-lg font-bold text-navy">{copy.title}</h3>
          <p className="text-sm">{copy.description}</p>
          {needsReason && <>
            <label className="block text-sm font-semibold">Reason
              <input className="mt-1 w-full rounded-lg border border-line p-2" name="reason" required maxLength={120}
                onInput={event => event.currentTarget.setCustomValidity('')} />
            </label>
            <label className="block text-sm font-semibold">Description (optional)
              <textarea className="mt-1 w-full rounded-lg border border-line p-2" name="description" maxLength={1000} rows={3} />
            </label>
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={button} disabled={pending} onClick={() => dialog.current?.close()}>Go Back</button>
            <button type="submit" className={button} disabled={pending}>{pending ? 'Saving…' : copy.submit}</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
