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
import { inputStyle, secondaryLink, submitStyle, PasswordToggle } from '../../components/auth/AuthControls.jsx';

function loginError(error, isProvider) {
  const status = error.response?.status;
  if (status === 403) return 'Verify your email to finish signing in.';
  if (status === 429) return 'Too many sign-in attempts. Please try again later.';
  if (status === 401) return 'Check your email or mobile number and password, then try again.';
  if (status === 400) return 'Check your email or mobile number and password.';
  if (isProvider && !status && !error.request) return 'Invalid email or password. Please try again.';
  if (!status && error.request) return 'Couldn’t connect to Fixly. Check your connection and try again.';
  return 'Fixly couldn’t sign you in right now. Please try again later.';
}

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

      if (status === 403) {
        // Account not verified yet
        setNeedsVerification(true);
        // A failed phone login returns no trustworthy email. Never reuse another
        // pending account's email; the existing verification form can collect it.
        const email = forgotPasswordSchema.safeParse({ email: data.identifier });
        setUnverifiedEmail(isProvider ? (email.success ? email.data.email.toLowerCase() : '') : data.identifier);
      }
      setServerError(loginError(err, isProvider));
    } finally {
      if (requestId === loginRequest.current) loginPending.current = false;
    }
  };

  const handleGoToVerification = () => {
    dispatch(setPendingAuth({ email: unverifiedEmail, role: activeRole }));
    navigate(authPath(ROUTES.verifyEmail, activeRole), { state: { email: unverifiedEmail, role: activeRole, enterEmail: isProvider && !unverifiedEmail, ...(isProvider ? { legacyVerification: true } : {}) } });
  };

  return (
    <AuthLayout plain>
      <h1 className="text-[30px] leading-tight font-bold tracking-tight text-navy sm:text-4xl">
        {isProvider ? 'Provider sign in' : 'Customer sign in'}
      </h1>
      <p className="mt-2 leading-relaxed text-muted">
        {isProvider ? 'Welcome back. Sign in to manage your jobs and offers.' : 'Welcome back. Sign in to manage your repairs.'}
      </p>

      {successMessage && !serverError && <p role="status" className="mt-4 text-base text-navy">{successMessage}</p>}
      {serverError && (
        <div role="alert" className="mt-4 text-[15px] text-danger">
          <p>{serverError}</p>
          {needsVerification && (
            <button type="button" onClick={handleGoToVerification} className={`${secondaryLink} cursor-pointer`}>
              {isProvider ? 'Click here to verify your email' : 'Verify your email'}
            </button>
          )}
        </div>
      )}

      <form onSubmit={event => handleSubmit(onSubmit, () => setServerError(''))(event)} noValidate className="mt-7">
        <label htmlFor="identifier" className="mb-2 block text-[15px] font-semibold text-navy">Email or mobile number</label>
        <input id="identifier" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
          autoCorrect="off" enterKeyHint="next" placeholder="Enter email or mobile number"
          aria-invalid={!!errors.identifier} aria-describedby={errors.identifier ? 'identifier-error' : undefined}
          {...register('identifier')} className={inputStyle} />
        {errors.identifier && <p id="identifier-error" role="alert" className="mt-2 text-sm text-danger">{errors.identifier.message}</p>}

        <label htmlFor="password" className="mt-5 mb-2 block text-[15px] font-semibold text-navy">Password</label>
        <div className="relative">
          <input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
            autoCapitalize="none" spellCheck={false} autoCorrect="off" enterKeyHint="go" placeholder="Enter your password"
            aria-invalid={!!errors.password} aria-describedby={errors.password ? 'password-error' : undefined}
            {...register('password')} className={`${inputStyle} pr-14`} />
          <PasswordToggle visible={showPassword} onToggle={() => setShowPassword(value => !value)} />
        </div>
        {errors.password && <p id="password-error" role="alert" className="mt-2 text-sm text-danger">{errors.password.message}</p>}
        <div className="text-right text-[15px]">
          <Link to={authPath(ROUTES.forgotPassword, activeRole)} state={isProvider ? { role: activeRole } : undefined} className={secondaryLink}>Forgot password?</Link>
        </div>
        <button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}
          className={submitStyle}>
          <span role="status">{isSubmitting ? 'Signing in…' : 'Sign in'}</span>
        </button>
      </form>

      <div className={`mt-4 text-[15px] text-muted ${isProvider ? 'grid gap-4 text-left [&_a]:min-h-0' : 'text-center'}`}>
        {isProvider ? (
          <>
            <p>New to Fixly?{' '}<Link to={ROUTES.providerSignup} className={secondaryLink}>Become a provider</Link></p>
            {registration.pending && (
              <p><Link to={authPath(ROUTES.verifyEmail, activeRole)} className={secondaryLink}>Continue pending registration</Link></p>
            )}
            {registration.error && (
              <p role="alert" className="text-danger">
                Couldn’t check your registration.{' '}
                <button type="button" onClick={registration.retry} className={`${secondaryLink} cursor-pointer`}>Check again</button>
              </p>
            )}
            <p>Already started registering?{' '}
              <Link to={ROUTES.providerRegistrationRecovery} className={secondaryLink}>Recover registration</Link>
            </p>
            <p className="border-t border-line pt-4">Looking for repair services?{' '}
              <Link to={ROUTES.login} className={secondaryLink}>Customer sign in</Link>
            </p>
          </>
        ) : (
          <>
            <p>New to Fixly?{' '}<Link to={ROUTES.signup} className={secondaryLink}>Create an account</Link></p>
            <p className="mt-4 border-t border-line pt-4">Are you a service provider?{' '}
              <Link to={ROUTES.providerLogin} className={secondaryLink}>Provider sign in</Link>
            </p>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
