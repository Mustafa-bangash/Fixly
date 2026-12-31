import CustomerBack from '../../components/common/CustomerBack.jsx';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation } from 'react-router-dom';
import { forgotPasswordSchema } from '../../schemas/authSchemas.js';
import { requestPasswordReset } from '../../api/authApi.js';
import { ROUTES } from '../../utils/routes.js';
import { authPath, authRole } from '../../utils/authNavigation.js';
import { inputStyle, secondaryLink, submitStyle } from '../../components/auth/AuthControls.jsx';
import AuthLayout from '../../layouts/AuthLayout.jsx';

export default function ForgotPasswordPage() {
  const location = useLocation();
  const role = authRole(location);
  const loginRoute = role === 'provider' ? ROUTES.providerLogin : ROUTES.login;
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [serverError, setServerError] = useState('');
  const pending = useRef(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: location.state?.email || '' },
  });

  async function onSubmit(data) {
    if (pending.current) return;
    pending.current = true;
    setServerError('');
    try {
      const result = await requestPasswordReset(data.email);
      if (!result?.message) throw new Error('Invalid recovery response');
      setSubmittedEmail(data.email.trim().toLowerCase());
    } catch (error) {
      if (error.response?.status === 429) {
        setServerError('Too many requests. Please wait before requesting another code.');
      } else if (!error.response && error.request) {
        setServerError('Couldn’t connect to Fixly. Check your connection and try again.');
      } else {
        setServerError('We couldn’t request a reset code right now. Please try again later.');
      }
    } finally {
      pending.current = false;
    }
  }

  return (
    <AuthLayout plain>
      {role === 'customer' && <CustomerBack to={loginRoute} className="mb-4">Back to sign in</CustomerBack>}
      <h1 className="text-[30px] leading-tight font-bold tracking-tight text-navy sm:text-4xl">
        Reset your password
      </h1>
      {submittedEmail ? (
        <div>
          <p role="status" className="mt-2 leading-relaxed text-muted [overflow-wrap:anywhere]">
            If an eligible account exists for <strong className="font-semibold text-ink">{submittedEmail}</strong>, a password reset code will be sent.
          </p>
          <p className="mt-4 leading-relaxed text-muted">Check your inbox and spam folder for the six-digit code.</p>
          <div className="mt-3">
            <Link to={authPath(ROUTES.resetPassword, role)}
              state={{ email: submittedEmail, ...(role === 'provider' ? { role } : {}) }}
              className={`${submitStyle} inline-flex items-center justify-center`}>
              Enter Reset Code
            </Link>
          </div>
          <button type="button" onClick={() => setSubmittedEmail('')}
            className={`${secondaryLink} mt-3 cursor-pointer text-left text-[15px]`}>
            Use another email or request a new code
          </button>
        </div>
      ) : (
        <>
          <p className="mt-2 leading-relaxed text-muted">
            Enter the email address associated with your account. We’ll send you a password reset code.
          </p>
          <form onSubmit={event => handleSubmit(onSubmit, () => setServerError(''))(event)} className="mt-7" noValidate>
            <label htmlFor="email" className="mb-2 block text-[15px] font-semibold text-navy">Email address</label>
            <input id="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
              autoCorrect="off" enterKeyHint="send" placeholder="Enter your email address" required
              disabled={isSubmitting} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined}
              {...register('email')} className={inputStyle} />
            {errors.email && <p id="email-error" role="alert" className="mt-2 text-sm text-danger">{errors.email.message}</p>}
            {serverError && <p role="alert" className="mt-3 text-[15px] text-danger">{serverError}</p>}
            <div className="mt-3">
              <button type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className={submitStyle}>
                <span role="status">{isSubmitting ? 'Requesting code…' : 'Send reset code'}</span>
              </button>
            </div>
          </form>
        </>
      )}
      {role === 'provider' && <Link to={loginRoute} className={`${secondaryLink} mt-4 gap-2 text-[15px]`}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        Back to sign in
      </Link>}
    </AuthLayout>
  );
}
