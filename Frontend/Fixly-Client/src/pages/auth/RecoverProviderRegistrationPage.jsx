import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { forgotPasswordSchema, providerRegistrationRecoverySchema } from '../../schemas/authSchemas.js';
import { recoverProviderRegistration, confirmProviderRegistrationRecovery } from '../../api/authApi.js';
import { setPendingAuth } from '../../store/authSlice.js';
import { authErrorMessage, confirmedAuthResponse, retryAfterSeconds, validPendingRegistration } from '../../utils/pendingRegistration.js';
import { authPath } from '../../utils/authNavigation.js';
import { ROUTES } from '../../utils/routes.js';
import AuthLayout from '../../layouts/AuthLayout.jsx';

const emptyFields = { email: '', recoveryToken: '', newPassword: '', confirmPassword: '' };

export default function RecoverProviderRegistrationPage() {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [cooldowns, setCooldowns] = useState({ request: 0, confirm: 0 });
  const cooldown = confirming ? cooldowns.confirm : cooldowns.request;
  const [visible, setVisible] = useState(false);
  const operation = useRef({ busy: false, generation: 0 });
  useEffect(() => () => { operation.current.generation += 1; }, []);
  useEffect(() => {
    if (!cooldowns.request && !cooldowns.confirm) return;
    const timer = setInterval(() => setCooldowns(value => ({ request: Math.max(0, value.request - 1), confirm: Math.max(0, value.confirm - 1) })), 1000);
    return () => clearInterval(timer);
  }, [cooldowns.request, cooldowns.confirm]);
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(confirming ? providerRegistrationRecoverySchema : forgotPasswordSchema),
    defaultValues: emptyFields,
  });

  function changeStep(next) {
    if (operation.current.busy) return;
    reset(emptyFields); // Secrets never enter router/Redux/browser storage.
    setConfirming(next);
    setMessage('');
    setError('');
    setVisible(false);
  }
  async function onSubmit(data) {
    if (operation.current.busy || cooldown > 0) return;
    operation.current.busy = true;
    const generation = operation.current.generation;
    setError('');
    setMessage('');
    try {
      if (!confirming) {
        const result = await recoverProviderRegistration(data.email);
        if (generation !== operation.current.generation) return;
        if (!confirmedAuthResponse(result)) throw new Error('Invalid recovery response');
        setMessage(result.message); // Preserve generic privacy-safe wording verbatim.
        setCooldowns(value => ({ ...value, request: 60 }));
      } else {
        const result = await confirmProviderRegistrationRecovery(data);
        if (generation !== operation.current.generation) return;
        if (!validPendingRegistration(result)) throw new Error('Invalid pending recovery response');
        reset(emptyFields);
        dispatch(setPendingAuth({ email: '', role: 'provider' }));
        navigate(authPath(ROUTES.verifyEmail, 'provider'), {
          replace: true, state: { role: 'provider', pendingRegistration: true, expiresAt: result.expiresAt },
        });
      }
    } catch (failure) {
      if (generation !== operation.current.generation) return;
      setError(authErrorMessage(failure, 'Unable to recover registration. Please check your connection and try again.'));
      if (failure.response?.status === 429) setCooldowns(value => ({ ...value, [confirming ? 'confirm' : 'request']: retryAfterSeconds(failure) }));
    } finally {
      if (generation === operation.current.generation) operation.current.busy = false;
    }
  }
  const inputClass = 'mt-1.5 w-full rounded-lg border border-line px-3.5 py-2.5 text-base text-ink outline-none transition-colors focus:border-brand';
  return (
    <AuthLayout>
      <div className="mb-6">
        <h1 className="text-[26px] font-bold leading-tight text-navy">Resume provider registration</h1>
        <p className="mt-1.5 text-sm text-muted">{confirming
          ? 'Enter the recovery secret from your email and choose a new password. You will still need your email verification code.'
          : 'Request recovery instructions using your registration email.'}</p>
      </div>
      {error && <div role="alert" className="mb-4 rounded-lg border border-danger/30 bg-red-50 p-3 text-sm font-medium text-danger">{error}</div>}
      {message && <div role="status" className="mb-4 rounded-xl border border-brand/20 bg-brand-light p-4 text-sm font-medium leading-relaxed text-navy">{message}</div>}
      <form onSubmit={event => handleSubmit(onSubmit)(event)} className="space-y-4" noValidate>
        <fieldset disabled={isSubmitting} className="space-y-4">
          {confirming ? <>
            <div>
              <label htmlFor="recoveryToken" className="block text-sm font-semibold text-navy">Recovery secret</label>
              <input id="recoveryToken" type="password" autoComplete="off" {...register('recoveryToken')} className={inputClass} aria-invalid={!!errors.recoveryToken} />
              {errors.recoveryToken && <p className="mt-1 text-xs font-medium text-danger">{errors.recoveryToken.message}</p>}
            </div>
            {['newPassword', 'confirmPassword'].map(field => <div key={field}>
              <label htmlFor={field} className="block text-sm font-semibold text-navy">{field === 'newPassword' ? 'New password' : 'Confirm password'}</label>
              <input id={field} type={visible ? 'text' : 'password'} autoComplete="new-password" {...register(field)} className={inputClass} aria-invalid={!!errors[field]} />
              {errors[field] && <p className="mt-1 text-xs font-medium text-danger">{errors[field].message}</p>}
            </div>)}
            <button type="button" onClick={() => setVisible(value => !value)} className="text-xs font-semibold text-brand hover:underline">{visible ? 'Hide passwords' : 'Show passwords'}</button>
            <p className="text-xs text-muted">Use at least 8 characters, up to 72 UTF-8 bytes. Recovery secrets expire in 5 minutes.</p>
          </> : <div>
            <label htmlFor="email" className="block text-sm font-semibold text-navy">Registration email</label>
            <input id="email" type="email" autoComplete="email" {...register('email')} className={inputClass} aria-invalid={!!errors.email} />
            {errors.email && <p className="mt-1 text-xs font-medium text-danger">{errors.email.message}</p>}
          </div>}
          <button type="submit" disabled={isSubmitting || cooldown > 0} className="mt-2 w-full rounded-lg bg-brand py-3 text-center text-base font-semibold text-white transition-colors hover:bg-[#1648a0] disabled:opacity-60">{isSubmitting ? 'Please wait...' : confirming ? 'Continue to verification' : 'Send recovery instructions'}</button>
        </fieldset>
      </form>
      {cooldown > 0 && <p role="status" className="mt-2 text-xs text-muted">Please wait {cooldown}s before submitting again.</p>}
      <div className="mt-6 space-y-3 border-t border-line pt-4 text-center text-sm">
        <button type="button" disabled={isSubmitting} onClick={() => changeStep(!confirming)} className="block w-full font-semibold text-brand hover:underline">{confirming ? 'Request a new recovery email' : 'I already have a recovery secret'}</button>
        <Link to={ROUTES.providerLogin} className="block font-semibold text-brand hover:underline">Back to Provider Sign In</Link>
        <Link to={ROUTES.providerSignup} className="block font-semibold text-brand hover:underline">Start a new registration</Link>
      </div>
    </AuthLayout>
  );
}
