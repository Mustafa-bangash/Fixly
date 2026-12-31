import CustomerBack from '../../components/common/CustomerBack.jsx';
import { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { otpSchema, pendingProviderOtpSchema } from '../../schemas/authSchemas.js';
import {
  selectPendingEmail,
  selectPendingRole,
  setPendingAuth,
  clearPendingAuth,
} from '../../store/authSlice.js';
import { verifyUserEmail, resendUserOtp, verifyPendingProviderEmail, resendPendingProviderOtp, verifyLegacyProviderEmail, resendLegacyProviderOtp } from '../../api/authApi.js';
import usePendingProviderRegistration from '../../hooks/usePendingProviderRegistration.js';
import { authErrorMessage, confirmedAuthResponse, retryAfterSeconds } from '../../utils/pendingRegistration.js';
import { ROUTES } from '../../utils/routes.js';
import { authRole } from '../../utils/authNavigation.js';
import AuthLayout from '../../layouts/AuthLayout.jsx';

export default function VerifyEmailPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();

  const reduxPendingEmail = useSelector(selectPendingEmail);
  const reduxPendingRole = useSelector(selectPendingRole);

  const hasRoleContext = location.state?.role || new URLSearchParams(location.search).get('role');
  const activeRole = hasRoleContext ? authRole(location) : (reduxPendingRole === 'provider' ? 'provider' : 'customer');
  const isProvider = activeRole === 'provider';
  const [legacyRequested, setLegacyRequested] = useState(location.state?.legacyVerification === true);
  const registration = usePendingProviderRegistration(isProvider && !legacyRequested);
  const pendingMode = isProvider && registration.pending && !legacyRequested;
  const legacyMode = isProvider && legacyRequested;
  const canVerify = !isProvider || pendingMode || legacyMode;
  const operation = useRef({ busy: false, generation: 0 });
  useEffect(() => () => { operation.current.generation += 1; operation.current.busy = false; }, [activeRole, location.key, legacyRequested]);

  // An explicit empty address is intentional after phone login. Do not fall
  // back to a stale pending email or to a different role's account.
  const emailFromState = typeof location.state?.email === 'string'
    ? location.state.email : (reduxPendingRole === activeRole ? reduxPendingEmail : '');

  const [email, setEmail] = useState(emailFromState);
  const [serverError, setServerError] = useState(location.state?.deliveryFailed ? location.state.message : '');
  const [successMessage, setSuccessMessage] = useState('');
  const [resendCooldown, setResendCooldown] = useState(location.state?.enterEmail ? 0 : 60);
  const [isResending, setIsResending] = useState(false);
  const [verifyCooldown, setVerifyCooldown] = useState(0);
  const [needsFreshCode, setNeedsFreshCode] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(pendingMode ? pendingProviderOtpSchema : otpSchema),
    defaultValues: {
      email: emailFromState,
      otp: '',
    },
  });

  // Sync email into form
  useEffect(() => {
    if (email) {
      setValue('email', email);
    }
  }, [email, setValue]);

  // Resend cooldown timer countdown
  useEffect(() => {
    if (resendCooldown <= 0 && verifyCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      setVerifyCooldown(prev => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown, verifyCooldown]);

  function registrationStillActive() {
    if (pendingMode && Date.parse(registration.expiresAt) <= Date.now()) {
      setServerError('Your pending registration has expired. Start again or recover a valid registration.');
      registration.retry();
      return false;
    }
    return true;
  }

  const onSubmit = async (data) => {
    if (!canVerify || operation.current.busy || needsFreshCode || verifyCooldown > 0 || !registrationStillActive()) return;
    operation.current.busy = true;
    const generation = operation.current.generation;
    try {
      setServerError('');
      setSuccessMessage('');
      const result = pendingMode
        ? await verifyPendingProviderEmail(data.otp)
        : legacyMode ? await verifyLegacyProviderEmail(data.email, data.otp)
          : await verifyUserEmail(activeRole, { email: data.email, otp: data.otp });
      if (generation !== operation.current.generation) return;
      if (!confirmedAuthResponse(result)) throw new Error('Invalid verification response');
      dispatch(clearPendingAuth());
      navigate(isProvider ? ROUTES.providerLogin : ROUTES.login, {
        state: { verifiedSuccess: true, message: 'Your email has been verified successfully. Please sign in.' },
      });
    } catch (err) {
      if (generation !== operation.current.generation) return;
      setServerError(authErrorMessage(err, 'Verification failed. The code may be incorrect or expired.'));
      if (err.response?.status === 429) {
        if (err.response.headers?.['retry-after']) setVerifyCooldown(retryAfterSeconds(err));
        else setNeedsFreshCode(true);
      }
    } finally {
      if (generation === operation.current.generation) operation.current.busy = false;
    }
  };

  const handleResendOtp = async () => {
    if (!canVerify || resendCooldown > 0 || operation.current.busy || !registrationStillActive()) return;
    const parsedEmail = pendingMode ? null : otpSchema.shape.email.safeParse(email);
    if (!pendingMode && !parsedEmail.success) {
      setServerError('Enter your registered email address to request a code.');
      return;
    }
    operation.current.busy = true;
    const generation = operation.current.generation;
    try {
      setIsResending(true);
      setServerError('');
      setSuccessMessage('');
      const result = pendingMode ? await resendPendingProviderOtp()
        : legacyMode ? await resendLegacyProviderOtp(parsedEmail.data) : await resendUserOtp(activeRole, parsedEmail.data);
      if (generation !== operation.current.generation) return;
      if (!confirmedAuthResponse(result)) throw new Error('Invalid resend response');
      setSuccessMessage(result.message);
      setNeedsFreshCode(false);
      setValue('otp', '');
      setResendCooldown(60);
    } catch (err) {
      if (generation !== operation.current.generation) return;
      setServerError(authErrorMessage(err, 'Failed to resend code. Please wait a moment and try again.'));
      if ([429, 503].includes(err.response?.status)) setResendCooldown(retryAfterSeconds(err));
    } finally {
      if (generation === operation.current.generation) {
        operation.current.busy = false;
        setIsResending(false);
      }
    }
  };

  return (
    <AuthLayout>
      {!isProvider && <CustomerBack to={ROUTES.signup} className="mb-4">Back to sign up</CustomerBack>}
      <div className="mb-6">
        {isProvider && (
          <span className="inline-block rounded-full bg-brand-light px-3 py-1 text-xs font-bold text-brand uppercase tracking-wider mb-2">
            Provider Verification
          </span>
        )}
        <h1 className="text-[26px] font-bold text-navy leading-tight">
          Check your email
        </h1>
        <p className="mt-2 text-sm text-muted">
          Use a 6-digit verification code for{' '}
          <b className="text-navy">{(pendingMode && !location.state?.pendingRegistration ? '' : email) || 'your registered email address'}</b>.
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
        </div>
      )}

      {isProvider && !canVerify && (
        <div className="mb-4 text-sm text-muted" role={registration.error ? 'alert' : 'status'}>
          <p>{registration.checking ? 'Checking your pending registration...' : registration.error ||
            'No valid pending registration was found. It may have expired, or this browser may not have its cookie. Start again or recover your registration.'}</p>
          {!registration.checking && <>
            {registration.error && <button type="button" onClick={registration.retry} className="font-semibold text-brand hover:underline">Check again</button>}
            <Link to={ROUTES.providerRegistrationRecovery} className="block font-semibold text-brand hover:underline">Recover registration</Link>
          </>}
        </div>
      )}
      {needsFreshCode && <p role="alert" className="mb-4 text-sm text-danger">Request a fresh code before trying again.</p>}
      {verifyCooldown > 0 && <p role="status" className="mb-4 text-sm text-muted">Try verification again in {verifyCooldown}s.</p>}

      <form onSubmit={event => handleSubmit(onSubmit)(event)} className="space-y-4">
        {/* Email is needed only for customers and legacy permanent accounts. */}
        {!pendingMode && <div>
          <label htmlFor="email" className="block text-sm font-semibold text-navy">
            Email address
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setValue('email', e.target.value);
              dispatch(setPendingAuth({ email: e.target.value, role: activeRole }));
            }}
            placeholder="name@example.com"
            className="mt-1.5 w-full rounded-lg border border-line px-3.5 py-2.5 text-base text-ink outline-none focus:border-brand transition-colors"
          />
          {errors.email && (
            <p className="mt-1 text-xs text-danger font-medium">
              {errors.email.message}
            </p>
          )}
        </div>}

        {/* OTP Code */}
        <div>
          <label htmlFor="otp" className="block text-sm font-semibold text-navy">
            6-digit verification code
          </label>
          <input
            id="otp"
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder="123456"
            {...register('otp')}
            className={`mt-1.5 w-full rounded-lg border px-3.5 py-3 text-center text-2xl font-bold tracking-[8px] text-navy outline-none transition-colors ${
              errors.otp
                ? 'border-danger focus:border-danger'
                : 'border-line focus:border-brand'
            }`}
          />
          {errors.otp && (
            <p className="mt-1 text-xs text-danger font-medium text-center">
              {errors.otp.message}
            </p>
          )}
          <p className="mt-2 text-xs text-muted text-center">
            The code expires in 5 minutes.
          </p>
        </div>

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isSubmitting || isResending || !canVerify || needsFreshCode || verifyCooldown > 0}
          className="mt-2 w-full rounded-lg bg-brand py-3 text-center text-base font-semibold text-white transition-colors hover:bg-[#1648a0] disabled:opacity-60 cursor-pointer"
        >
          {isSubmitting ? 'Verifying code...' : 'Verify Code'}
        </button>
      </form>

      {/* Resend Code Section */}
      <div className="mt-5 text-center text-sm">
        {resendCooldown > 0 ? (
          <p className="text-muted">
            You can request a new code in{' '}
            <span className="font-semibold text-navy">{resendCooldown}s</span>
          </p>
        ) : (
          <button
            type="button"
            disabled={isResending || isSubmitting || !canVerify}
            onClick={handleResendOtp}
            className="font-semibold text-brand hover:underline cursor-pointer disabled:opacity-50"
          >
            {isResending ? 'Sending...' : 'Resend verification code'}
          </button>
        )}
      </div>

      <div className="mt-6 border-t border-line pt-4 text-center text-sm text-muted">
        {isProvider && <Link to={ROUTES.providerSignup} className="text-brand hover:underline">← Back to Provider Sign Up</Link>}
        {isProvider && <button type="button" disabled={isSubmitting || isResending} onClick={() => setLegacyRequested(value => !value)} className="block w-full font-semibold text-brand hover:underline">{legacyRequested ? 'Continue pending registration' : 'Verify an existing provider account'}</button>}
        {isProvider && <Link to={ROUTES.providerRegistrationRecovery} className="block font-semibold text-brand hover:underline">Recover an interrupted registration</Link>}
      </div>
    </AuthLayout>
  );
}
