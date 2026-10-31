import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation } from 'react-router-dom';
import { forgotPasswordSchema } from '../../schemas/authSchemas.js';
import { requestPasswordReset } from '../../api/authApi.js';
import { ROUTES } from '../../utils/routes.js';
import { authPath, authRole } from '../../utils/authNavigation.js';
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
      setServerError(error.response?.data?.message || 'Unable to request a reset code. Please check your connection and try again.');
    } finally {
      pending.current = false;
    }
  }

  return (
    <AuthLayout>
      <div className="mb-6">
        <h1 className="text-[26px] font-bold leading-tight text-navy">Reset your password</h1>
        <p className="mt-1.5 text-sm text-muted">Enter your email address to request a password reset code.</p>
      </div>
      {serverError && <div role="alert" className="mb-4 rounded-lg border border-danger/30 bg-red-50 p-3 text-sm font-medium text-danger">{serverError}</div>}
      {submittedEmail ? (
        <div className="space-y-4">
          <div role="status" className="rounded-xl border border-brand/20 bg-brand-light p-4 text-sm font-medium leading-relaxed text-navy">
            If an eligible account exists for <b>{submittedEmail}</b>, a password reset code will be sent.
          </div>
          <p className="text-xs text-muted">Check your inbox and spam folder, then enter the six-digit code.</p>
          <Link to={authPath(ROUTES.resetPassword, role)} state={{ email: submittedEmail, ...(role === 'provider' ? { role } : {}) }} className="inline-flex w-full items-center justify-center rounded-lg bg-brand py-3 text-base font-semibold text-white transition-colors hover:bg-[#1648a0]">Enter Reset Code</Link>
          <button type="button" onClick={() => setSubmittedEmail('')} className="w-full text-center text-sm font-semibold text-brand hover:underline">Use another email or request a new code</button>
          <Link to={loginRoute} className="block text-center text-sm font-semibold text-brand hover:underline">Back to Sign In</Link>
        </div>
      ) : (
        <form onSubmit={event => handleSubmit(onSubmit)(event)} className="space-y-4" noValidate>
          <div>
            <label htmlFor="email" className="block text-sm font-semibold text-navy">Email address</label>
            <input id="email" type="email" autoComplete="email" placeholder="name@example.com" disabled={isSubmitting} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined} {...register('email')}
              className={`mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-base text-ink outline-none transition-colors ${errors.email ? 'border-danger focus:border-danger' : 'border-line focus:border-brand'}`} />
            {errors.email && <p id="email-error" className="mt-1 text-xs font-medium text-danger">{errors.email.message}</p>}
          </div>
          <button type="submit" disabled={isSubmitting} className="mt-2 w-full rounded-lg bg-brand py-3 text-center text-base font-semibold text-white transition-colors hover:bg-[#1648a0] disabled:opacity-60">{isSubmitting ? 'Requesting code...' : 'Send Reset Code'}</button>
          <div className="pt-3 text-center"><Link to={loginRoute} className="text-sm font-semibold text-brand hover:underline">← Back to Sign In</Link></div>
        </form>
      )}
    </AuthLayout>
  );
}
