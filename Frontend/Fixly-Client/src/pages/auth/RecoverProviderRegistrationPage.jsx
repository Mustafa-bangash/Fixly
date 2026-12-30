import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { forgotPasswordSchema, providerRegistrationRecoverySchema } from '../../schemas/authSchemas.js';
import { recoverProviderRegistration, confirmProviderRegistrationRecovery } from '../../api/authApi.js';
import { setPendingAuth } from '../../store/authSlice.js';
import { confirmedAuthResponse, retryAfterSeconds, validPendingRegistration } from '../../utils/pendingRegistration.js';
import { authPath } from '../../utils/authNavigation.js';
import { ROUTES } from '../../utils/routes.js';
import AuthLayout from '../../layouts/AuthLayout.jsx';
import { inputStyle, secondaryLink, submitStyle, PasswordToggle } from '../../components/auth/AuthControls.jsx';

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
  const formRef = useRef(null);
  const focusAfterSwitch = useRef(false);
  useEffect(() => {
    if (focusAfterSwitch.current) {
      formRef.current?.querySelector("input")?.focus();
      focusAfterSwitch.current = false;
    }
  }, [confirming]);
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
    focusAfterSwitch.current = true;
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
        setMessage("If an eligible pending registration exists, check your email for recovery instructions.");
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
      const status = failure.response?.status;
      if (status === 429) setError("Too many attempts. Please wait before trying again.");
      else if (confirming && status === 400) setError("Invalid or expired recovery secret. Check your email or request new instructions.");
      else if (status) setError("Service unavailable. Please try again later.");
      else setError("Unable to recover registration. Please check your connection and try again.");
      if (status === 429) setCooldowns(value => ({ ...value, [confirming ? 'confirm' : 'request']: retryAfterSeconds(failure) }));
    } finally {
      if (generation === operation.current.generation) operation.current.busy = false;
    }
  }

  const fields = confirming ? ['recoveryToken', 'newPassword', 'confirmPassword'] : ['email'];
  const labels = {
    email: 'Email address',
    recoveryToken: 'Recovery secret',
    newPassword: 'New password',
    confirmPassword: 'Confirm password',
  };

  return (
    <AuthLayout plain>
      <h1 className="text-[30px] leading-tight font-bold tracking-tight text-balance text-navy sm:text-4xl">
        Resume provider registration
      </h1>
      <p className="mt-2 leading-relaxed text-muted">
        {confirming
          ? 'Enter the recovery secret from your email within 5 minutes and choose a new password. You’ll use your verification code next.'
          : "Enter the email address you used to register. We'll send you instructions to continue."}
      </p>
      <form ref={formRef} onSubmit={event => handleSubmit(onSubmit, () => setError(''))(event)} className="mt-7" noValidate>
        <fieldset disabled={isSubmitting} className="min-w-0 space-y-5">
          {fields.map(field => {
            const password = field === 'newPassword' || field === 'confirmPassword';
            const hint = field === 'newPassword';
            const description = [hint && 'password-hint', errors[field] && field + '-error'].filter(Boolean).join(' ');
            return (
              <div key={field}>
                <label htmlFor={field} className="mb-2 block text-[15px] font-semibold text-navy">{labels[field]}</label>
                <div className="relative">
                  <input id={field} type={field === 'email' ? 'email' : password && visible ? 'text' : 'password'}
                    autoComplete={field === 'email' ? 'email' : password ? 'new-password' : 'off'}
                    autoCapitalize="none" autoCorrect="off" spellCheck={false} required
                    placeholder={field === 'email' ? 'name@example.com' : undefined}
                    aria-invalid={!!errors[field]} aria-describedby={description || undefined}
                    {...register(field)} className={hint ? `${inputStyle} pr-14` : inputStyle} />
                  {hint && <PasswordToggle visible={visible} label="both passwords" onToggle={() => setVisible(value => !value)} />}
                </div>
                {hint && <p id="password-hint" className="mt-2 text-sm text-muted">Use at least 8 characters, up to 72 UTF-8 bytes.</p>}
                {errors[field] && <p id={field + '-error'} role="alert" className="mt-2 text-sm text-danger">{errors[field].message}</p>}
              </div>
            );
          })}
        </fieldset>
        {error && <p role="alert" className="mt-3 text-[15px] text-danger">{error}</p>}
        <div className="mt-3">
          <button type="submit" disabled={isSubmitting || cooldown > 0} aria-busy={isSubmitting} className={submitStyle}>
            <span role="status">{isSubmitting ? 'Please wait…' : confirming ? 'Continue to verification' : 'Send recovery instructions'}</span>
          </button>
        </div>
      </form>
      {message && <p role="status" className="mt-4 leading-relaxed text-navy">{message}</p>}
      {cooldown > 0 && <p role="timer" className="mt-2 text-sm text-muted">Try again in {cooldown}s.</p>}
      <div className="mt-4 flex flex-col items-center text-center text-[15px] text-muted">
        <button type="button" disabled={isSubmitting} onClick={() => changeStep(!confirming)}
          className={`${secondaryLink} cursor-pointer justify-center disabled:cursor-wait`}>
          {confirming ? 'Request a new recovery email' : 'I already have recovery instructions'}
        </button>
        <p>Remember your password? <Link to={ROUTES.providerLogin} className={secondaryLink}>Sign in</Link></p>
        <Link to={ROUTES.providerSignup} className={secondaryLink}>Start a new registration</Link>
      </div>
    </AuthLayout>
  );
}
