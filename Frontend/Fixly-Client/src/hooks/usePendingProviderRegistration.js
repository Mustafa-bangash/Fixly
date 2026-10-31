import { useEffect, useState } from 'react';
import { getPendingProviderRegistration } from '../api/authApi.js';
import { authErrorMessage, validPendingRegistration } from '../utils/pendingRegistration.js';

// Check once per mounted provider auth entry (or explicit retry), never poll.
// A pending flag is navigation state only; it never enters authenticated Redux state.
export default function usePendingProviderRegistration(enabled) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({ attempt: -1, pending: false, expiresAt: null, error: '' });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    getPendingProviderRegistration(controller.signal).then(response => {
      if (!validPendingRegistration(response)) throw new Error('Invalid pending response');
      if (!controller.signal.aborted) setResult({ attempt, pending: true, expiresAt: response.expiresAt, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setResult({ attempt, pending: false, expiresAt: null, error: error.response?.status === 400
        ? '' : authErrorMessage(error, 'Unable to check your registration. Please check your connection and try again.') });
    });
    return () => controller.abort();
  }, [enabled, attempt]);
  const current = enabled && result.attempt === attempt;
  return {
    checking: enabled && !current,
    pending: current && result.pending,
    expiresAt: current ? result.expiresAt : null,
    error: current ? result.error : '',
    retry: () => setAttempt(value => value + 1),
  };
}
