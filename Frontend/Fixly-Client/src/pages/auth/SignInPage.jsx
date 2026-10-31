import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { signInSchema, forgotPasswordSchema } from '../../schemas/authSchemas.js';
import { setUser, setPendingAuth } from '../../store/authSlice.js';
import { loginUser } from '../../api/authApi.js';
import { ROUTES } from '../../utils/routes.js';
import { authPath, providerLoginDestination } from '../../utils/authNavigation.js';
import usePendingProviderRegistration from '../../hooks/usePendingProviderRegistration.js';
import AuthLayout from '../../layouts/AuthLayout.jsx';

export default function SignInPage({ role = 'customer' }) {
  const isProvider = role === 'provider';
  const activeRole = isProvider ? 'provider' : 'customer';

  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useDispatch();
  const registration = usePendingProviderRegistration(isProvider);

  const [serverError, setServerError] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const loginRequest = useRef(0);
  const loginPending = useRef(false);

  useEffect(() => () => { loginRequest.current += 1; loginPending.current = false; }, [activeRole]);
  const [showPassword, setShowPassword] = useState(false);

  // Success message if user just verified their email
  const successMessage = location.state?.message || '';

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(signInSchema),
    defaultValues: {
      identifier: '',
      password: '',
    },
  });

  const onSubmit = async (data) => {
    if (loginPending.current) return;
    loginPending.current = true;
    const requestId = ++loginRequest.current;
    try {
      setServerError('');
      setUnverifiedEmail('');
      setNeedsVerification(false);

      // Call the centralized login API with dynamic role
      const result = await loginUser(activeRole, {
        identifier: data.identifier.trim(),
        password: data.password,
      });

      if (requestId !== loginRequest.current) return;
      if (!result.user?.id || result.user.role !== activeRole.toUpperCase()) {
        throw new Error('Invalid login response');
      }
      dispatch(setUser(result.user));


      navigate(
        isProvider ? providerLoginDestination(location.state?.from) :
          ((location.state?.from ? `${location.state.from.pathname}${location.state.from.search || ''}${location.state.from.hash || ''}` : '') || ROUTES.dashboard),
        { replace: true }
      );

    } catch (err) {
      if (requestId !== loginRequest.current) return;
      const status = err.response?.status;
      const message =
        err.response?.data?.message || 'Invalid email or password. Please try again.';

      if (status === 403) {
        // Account not verified yet
        setNeedsVerification(true);
        // A failed phone login returns no trustworthy email. Never reuse another
        // pending account's email; the existing verification form can collect it.
        const email = forgotPasswordSchema.safeParse({ email: data.identifier });
        setUnverifiedEmail(isProvider ? (email.success ? email.data.email.toLowerCase() : '') : data.identifier);
      }
      setServerError(message);
    } finally {
      if (requestId === loginRequest.current) loginPending.current = false;
    }
  };

  const handleGoToVerification = () => {
    dispatch(setPendingAuth({ email: unverifiedEmail, role: activeRole }));
    navigate(authPath(ROUTES.verifyEmail, activeRole), { state: { email: unverifiedEmail, role: activeRole, enterEmail: isProvider && !unverifiedEmail, ...(isProvider ? { legacyVerification: true } : {}) } });
  };

  return (
    <AuthLayout>
      <div className="mb-6">
        {isProvider && (
          <span className="inline-block rounded-full bg-brand-light px-3 py-1 text-xs font-bold text-brand uppercase tracking-wider mb-2">
            Service Provider
          </span>
        )}
        <h1 className="text-[26px] font-bold text-navy leading-tight">
          {isProvider ? 'Provider Sign In' : 'Welcome back'}
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          {isProvider
            ? 'Sign in to your Fixly provider account to view local jobs and submit bids.'
            : 'Sign in to your Fixly customer account to request repairs and track bids.'}
        </p>
      </div>

      {successMessage && (
        <div
          role="status"
          className="mb-4 rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-800 font-medium"
        >
          {successMessage}
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-danger/30 bg-red-50 p-3 text-sm text-danger font-medium"
        >
          {serverError}
          {needsVerification && (
            <div className="mt-2">
              <button
                type="button"
                onClick={handleGoToVerification}
                className="text-xs font-bold underline cursor-pointer text-brand hover:text-navy"
              >
                Click here to verify your email code →
              </button>
            </div>
          )}
        </div>
      )}

      {isProvider && (
        <div className="mb-4 text-sm text-muted">
          {registration.pending && <Link to={authPath(ROUTES.verifyEmail, 'provider')} className="block font-semibold text-brand hover:underline">Continue pending registration</Link>}
          {registration.error && <p role="alert">{registration.error} <button type="button" onClick={registration.retry} className="font-semibold text-brand hover:underline">Check again</button></p>}
          <Link to={ROUTES.providerRegistrationRecovery} className="font-semibold text-brand hover:underline">Recover an interrupted registration</Link>
        </div>
      )}

      <form onSubmit={event => handleSubmit(onSubmit)(event)} className="space-y-4">
        {/* Email or Phone */}
        <div>
          <label
            htmlFor="identifier"
            className="block text-sm font-semibold text-navy"
          >
            Email or mobile number
          </label>
          <input
            id="identifier"
            type="text"
            autoComplete="username"
            placeholder="e.g. name@example.com or 03001234567"
            {...register('identifier')}
            className={`mt-1.5 w-full rounded-lg border px-3.5 py-2.5 text-base text-ink outline-none transition-colors ${
              errors.identifier
                ? 'border-danger focus:border-danger'
                : 'border-line focus:border-brand'
            }`}
          />
          {errors.identifier && (
            <p className="mt-1 text-xs text-danger font-medium">
              {errors.identifier.message}
            </p>
          )}
        </div>

        {/* Password */}
        <div>
          <div className="flex items-center justify-between">
            <label
              htmlFor="password"
              className="block text-sm font-semibold text-navy"
            >
              Password
            </label>
            <Link
              to={authPath(ROUTES.forgotPassword, activeRole)}
              state={isProvider ? { role: activeRole } : undefined}
              className="text-xs font-semibold text-brand hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative mt-1.5">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Your password"
              {...register('password')}
              className={`w-full rounded-lg border px-3.5 py-2.5 pr-14 text-base text-ink outline-none transition-colors ${
                errors.password
                  ? 'border-danger focus:border-danger'
                  : 'border-line focus:border-brand'
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-brand hover:underline"
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          {errors.password && (
            <p className="mt-1 text-xs text-danger font-medium">
              {errors.password.message}
            </p>
          )}
        </div>

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-2 w-full rounded-lg bg-brand py-3 text-center text-base font-semibold text-white transition-colors hover:bg-[#1648a0] disabled:opacity-60 cursor-pointer"
        >
          {isSubmitting ? 'Signing in...' : 'Sign In'}
        </button>
      </form>

      {/* Footer Navigation */}
      <div className="mt-6 border-t border-line pt-4 text-center text-sm text-muted">
        <p>
          {isProvider ? "Don't have a provider account?" : "Don't have an account?"}{' '}
          <Link
            to={isProvider ? ROUTES.providerSignup : ROUTES.signup}
            className="font-semibold text-brand hover:underline"
          >
            {isProvider ? 'Join as a Provider' : 'Join as a Customer'}
          </Link>
        </p>
        <p className="mt-2">
          {isProvider ? 'Looking for repair services?' : 'Are you a service technician?'}{' '}
          <Link
            to={isProvider ? ROUTES.login : ROUTES.providerLogin}
            className="font-semibold text-brand hover:underline"
          >
            {isProvider ? 'Sign in as a Customer' : 'Sign in as a Provider'}
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
