import CustomerBack from '../../components/common/CustomerBack.jsx';
import { useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { resetPasswordSchema } from '../../schemas/authSchemas.js';
import { resetPassword } from '../../api/authApi.js';
import { clearUser, selectCurrentUser } from '../../store/authSlice.js';
import { ROUTES } from '../../utils/routes.js';
import { authPath, authRole } from '../../utils/authNavigation.js';
import AuthLayout from '../../layouts/AuthLayout.jsx';

export default function ResetPasswordPage() {
  const location = useLocation();
  const role = authRole(location);
  const loginRoute = role === 'provider' ? ROUTES.providerLogin : ROUTES.login;
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const user = useSelector(selectCurrentUser);
  const [serverError, setServerError] = useState('');
  const [visible, setVisible] = useState({ newPassword: false, confirmPassword: false });
  const pending = useRef(false);
  const { register, handleSubmit, control, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { email: location.state?.email || '', otp: '', newPassword: '', confirmPassword: '' },
  });
  const email = useWatch({ control, name: 'email' });

  async function onSubmit(data) {
    if (pending.current) return;
    pending.current = true;
    setServerError('');
    try {
      const result = await resetPassword(data);
      if (!result?.message) throw new Error('Invalid reset response');
      // The backend increments tokenVersion, expiring this account's sessions.
      if (user?.email?.toLowerCase() === data.email.trim().toLowerCase()) dispatch(clearUser());
      reset();
      navigate(loginRoute, { replace: true, state: { message: 'Your password has been reset successfully. Please sign in with your new password.' } });
    } catch (error) {
      setServerError(error.response?.data?.message || 'Unable to reset your password. Please check your connection and try again.');
    } finally {
      pending.current = false;
    }
  }

  const inputClass = field => `mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-base text-ink outline-none transition-colors ${errors[field] ? 'border-danger focus:border-danger' : 'border-line focus:border-brand'}`;
  return (
    <AuthLayout>
      {role === 'customer' && <CustomerBack to={loginRoute} className="mb-4">Back to sign in</CustomerBack>}
      <div className="mb-6">
        <h1 className="text-[26px] font-bold leading-tight text-navy">Choose a new password</h1>
        <p className="mt-1.5 text-sm text-muted">Enter the code from your email and choose a new password. Codes expire after 5 minutes.</p>
      </div>
      {serverError && <div role="alert" className="mb-4 rounded-lg border border-danger/30 bg-red-50 p-3 text-sm font-medium text-danger">{serverError}</div>}
      <form onSubmit={event => handleSubmit(onSubmit)(event)} className="space-y-4" noValidate>
        <fieldset disabled={isSubmitting} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-semibold text-navy">Email address</label>
            <input id="email" type="email" autoComplete="email" {...register('email')} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'email-error' : undefined} className={inputClass('email')} />
            {errors.email && <p id="email-error" className="mt-1 text-xs font-medium text-danger">{errors.email.message}</p>}
          </div>
          <div>
            <label htmlFor="otp" className="block text-sm font-semibold text-navy">6-digit reset code</label>
            <input id="otp" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...register('otp')} aria-invalid={!!errors.otp} aria-describedby={errors.otp ? 'otp-error' : undefined} className={inputClass('otp')} />
            {errors.otp && <p id="otp-error" className="mt-1 text-xs font-medium text-danger">{errors.otp.message}</p>}
          </div>
          {['newPassword', 'confirmPassword'].map(field => (
            <div key={field}>
              <label htmlFor={field} className="block text-sm font-semibold text-navy">{field === 'newPassword' ? 'New password' : 'Confirm password'}</label>
              <div className="relative">
                <input id={field} type={visible[field] ? 'text' : 'password'} autoComplete="new-password" {...register(field)} aria-invalid={!!errors[field]} aria-describedby={errors[field] ? `${field}-error` : undefined} className={`${inputClass(field)} pr-16`} />
                <button type="button" onClick={() => setVisible(current => ({ ...current, [field]: !current[field] }))} aria-label={`${visible[field] ? 'Hide' : 'Show'} ${field === 'newPassword' ? 'new password' : 'confirmed password'}`} className="absolute right-3 top-1/2 mt-0.5 -translate-y-1/2 text-xs font-semibold text-brand hover:underline">{visible[field] ? 'Hide' : 'Show'}</button>
              </div>
              {errors[field] && <p id={`${field}-error`} className="mt-1 text-xs font-medium text-danger">{errors[field].message}</p>}
            </div>
          ))}
          <p className="text-xs text-muted">Use at least 8 characters, up to 72 UTF-8 bytes.</p>
          <button type="submit" disabled={isSubmitting} className="mt-2 w-full rounded-lg bg-brand py-3 text-center text-base font-semibold text-white transition-colors hover:bg-[#1648a0] disabled:opacity-60">{isSubmitting ? 'Resetting password...' : 'Reset Password'}</button>
        </fieldset>
      </form>
      <div className="mt-6 space-y-3 border-t border-line pt-4 text-center text-sm">
        <Link to={authPath(ROUTES.forgotPassword, role)} state={{ email, ...(role === 'provider' ? { role } : {}) }} className="block font-semibold text-brand hover:underline">Request a new code</Link>
        {role === 'provider' && <Link to={loginRoute} className="block font-semibold text-brand hover:underline">Back to Sign In</Link>}
      </div>
    </AuthLayout>
  );
}
