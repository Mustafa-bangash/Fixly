import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { signUpSchema } from '../../schemas/authSchemas.js';
import { setPendingAuth } from '../../store/authSlice.js';
import { registerUser } from '../../api/authApi.js';
import { ROUTES } from '../../utils/routes.js';
import { authPath } from '../../utils/authNavigation.js';
import usePendingProviderRegistration from '../../hooks/usePendingProviderRegistration.js';
import { authErrorMessage, validPendingRegistration } from '../../utils/pendingRegistration.js';
import RegistrationPolicy from '../../components/legal/RegistrationPolicy.jsx';
import AuthLayout from '../../layouts/AuthLayout.jsx';
import { inputStyle, secondaryLink, submitStyle, PasswordToggle } from '../../components/auth/AuthControls.jsx';

function registrationError(error) {
  const status = error.response?.status;
  if (status === 409) return 'This email or mobile number is already registered. Sign in or use different details.';
  if (status === 429) return 'Too many attempts. Please try again later.';
  if (status === 400) return 'Check your name, email, mobile number and password, then try again.';
  if (status === 503) return 'Registration may have started. Check your email or sign in to request a new verification code.';
  if (!status && error.request) return 'Couldn’t connect to Fixly. Check your connection and try again.';
  return 'Fixly couldn’t complete registration. Please try again later.';
}

function RegistrationField({ label, field, error, hint, toggle, ...input }) {
  const id = field.name;
  const description = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-[15px] font-semibold text-navy">{label}</label>
      <div className="relative">
        <input {...field} {...input} id={id} required aria-invalid={!!error} aria-describedby={description}
          className={toggle ? `${inputStyle} pr-14` : inputStyle} />
        {toggle}
      </div>
      {hint && !error && <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-danger">{error.message}</p>}
    </div>
  );
}

export default function SignUpPage({ role = 'customer' }) {
  const isProvider = role === 'provider';
  const activeRole = isProvider ? 'provider' : 'customer';

  const navigate = useNavigate();
  const location = useLocation();
  const policy = location.state?.registrationPolicy;

  function openPolicy(event, name) {
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    // Same URL, separate history entry. The form stays mounted on Back/Forward.
    const { pathname, search, hash } = location;
    navigate({ pathname, search, hash }, { state: { registrationPolicy: name } });
  }

  const dispatch = useDispatch();
  const registration = usePendingProviderRegistration(isProvider);
  const operation = useRef({ busy: false, generation: 0 });
  useEffect(() => () => { operation.current.generation += 1; operation.current.busy = false; }, [activeRole]);
  const [serverError, setServerError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(signUpSchema),
    defaultValues: {
      fullName: '',
      email: '',
      phone: '',
      password: '',
      confirmPassword: '',
      agreeToTerms: false,
    },
  });

  const onSubmit = async (data) => {
    if (operation.current.busy) return;
    operation.current.busy = true;
    const generation = operation.current.generation;
    const goToVerification = (result, deliveryFailed = false, message = '') => {
      const email = data.email.trim().toLowerCase();
      dispatch(setPendingAuth({ email, role: activeRole }));
      navigate(authPath(ROUTES.verifyEmail, activeRole), {
        state: { email, role: activeRole, ...(isProvider ? {
          pendingRegistration: true, expiresAt: result.expiresAt, deliveryFailed, message,
        } : {}) },
      });
    };
    try {
      setServerError('');
      const result = await registerUser(activeRole, {
        fullName: data.fullName, email: data.email, phone: data.phone, password: data.password,
      });
      if (generation !== operation.current.generation) return;
      if (isProvider && !validPendingRegistration(result)) throw new Error('Invalid pending signup response');
      goToVerification(result);
    } catch (err) {
      if (generation !== operation.current.generation) return;
      const message = authErrorMessage(err, 'Failed to create account. Please check your details and try again.');
      if (isProvider && err.response?.status === 503 && validPendingRegistration(err.response.data)) {
        goToVerification(err.response.data, true, message);
      } else {
        setServerError(isProvider ? message : registrationError(err));
      }
    } finally {
      if (generation === operation.current.generation) operation.current.busy = false;
    }
  };

  return (
    <AuthLayout plain portrait>
      <h1 className="text-[30px] leading-tight font-bold tracking-tight text-balance text-navy sm:text-4xl">
        {isProvider ? 'Create your provider account' : 'Create your customer account'}
      </h1>
      <p className="mt-2 leading-relaxed text-muted">
        {isProvider
          ? 'Verify your email first. After signing in, complete identity and skill verification.'
          : 'We’ll email you a six-digit code to verify your account.'}
      </p>

      <form noValidate className="mt-6 space-y-4" onSubmit={event => handleSubmit(onSubmit, () => setServerError(''))(event)}>
        <RegistrationField label="Full name" field={register('fullName')} error={errors.fullName}
          type="text" autoComplete="name" placeholder="Enter your full name" />
        <RegistrationField label="Email address" field={register('email')} error={errors.email}
          type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="name@example.com" />
        <RegistrationField label="Mobile number" field={register('phone')} error={errors.phone}
          type="tel" autoComplete="tel" placeholder="03001234567" />
        <RegistrationField label="Password" field={register('password')} error={errors.password}
          type={showPassword ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" spellCheck={false}
          placeholder="Create a password" hint="Use at least 8 characters."
          toggle={<PasswordToggle visible={showPassword} onToggle={() => setShowPassword(value => !value)} />} />
        <RegistrationField label="Confirm password" field={register('confirmPassword')} error={errors.confirmPassword}
          type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" spellCheck={false}
          placeholder="Re-enter your password"
          toggle={<PasswordToggle label="confirmation password" visible={showConfirmPassword} onToggle={() => setShowConfirmPassword(value => !value)} />} />

        <div>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-[15px] leading-relaxed text-ink">
            <input type="checkbox" required {...register('agreeToTerms')} aria-invalid={!!errors.agreeToTerms}
              aria-describedby={errors.agreeToTerms ? 'consent-error' : undefined}
              className="mt-0.5 size-5 shrink-0 cursor-pointer accent-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy" />
            <span className="[&_a]:font-semibold [&_a]:text-navy [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-brand">
              I agree to the{' '}
              <Link to={authPath(ROUTES.terms, activeRole)} aria-haspopup="dialog" onClick={event => openPolicy(event, 'terms')}>Terms &amp; Conditions</Link>
              {' '}and{' '}
              <Link to={ROUTES.privacy} aria-haspopup="dialog" onClick={event => openPolicy(event, 'privacy')}>Privacy Policy</Link>
            </span>
          </label>
          {errors.agreeToTerms && <p id="consent-error" role="alert" className="text-sm text-danger">{errors.agreeToTerms.message}</p>}
        </div>

        {serverError && <p role="alert" className="text-[15px] text-danger">{serverError}</p>}
        <button type="submit" disabled={isSubmitting} aria-busy={isSubmitting} className={submitStyle}>
          <span role="status">{isSubmitting ? 'Creating account…' : 'Create account'}</span>
        </button>
      </form>

      <div className={`mt-4 text-center text-[15px] text-muted ${isProvider ? '[&_a]:font-medium' : ''}`}>
        <p>
          Already have an account?{' '}
          <Link to={isProvider ? ROUTES.providerLogin : ROUTES.login} className={secondaryLink}>Sign in</Link>
        </p>
        {isProvider && (
          <>
            <p>
              Already started registering?{' '}
              <Link to={ROUTES.providerRegistrationRecovery} className={secondaryLink}>Recover registration</Link>
            </p>
            {registration.pending && (
              <Link to={authPath(ROUTES.verifyEmail, activeRole)} className={secondaryLink}>Continue pending registration</Link>
            )}
            {registration.error && (
              <p role="alert" className="text-danger">
                Couldn’t check your registration.{' '}
                <button type="button" onClick={registration.retry} className={`${secondaryLink} cursor-pointer`}>Check again</button>
              </p>
            )}
          </>
        )}
      </div>
      {(policy === 'terms' || policy === 'privacy') && <RegistrationPolicy policy={policy} role={activeRole} />}
    </AuthLayout>
  );
}
