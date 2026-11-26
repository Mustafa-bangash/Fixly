import api from './axiosInstance.js';
import { stopLocationSharingOnLogout } from './liveLocationApi.js';

/**
 * Centralized Authentication API service for Fixly
 * Customer and legacy provider operations share adapters; pending providers use
 * dedicated cookie-bound operations below.
 * The 'role' parameter ('customer' or 'provider') determines the API route.
 */

/**
 * 1. Sign Up (Customer or Provider)
 * @param {'customer' | 'provider'} role
 * @param {{ fullName: string, email: string, phone: string, password: string }} data
 */
export async function registerUser(role, data) {
  const response = await api.post(`/auth/${role}/signup`, {
    fullName: data.fullName.trim(),
    email: data.email.trim().toLowerCase(),
    phone: data.phone.trim(),
    password: data.password,
  });
  return response.data;
}

/**
 * 2. Sign In / Login (Customer or Provider)
 * @param {'customer' | 'provider'} role
 * @param {{ identifier: string, password: string }} data
 */
export async function loginUser(role, data) {
  const response = await api.post(`/auth/${role}/login`, {
    identifier: data.identifier.trim(),
    password: data.password,
  });
  return response.data;
}

/**
 * 3. Verify Email with 6-digit OTP (Customer or Provider)
 * @param {'customer' | 'provider'} role
 * @param {{ email: string, otp: string }} data
 */
export async function verifyUserEmail(role, data) {
  const response = await api.post(`/auth/${role}/verify-email`, {
    email: data.email.trim().toLowerCase(),
    otp: data.otp.trim(),
  });
  return response.data;
}

/**
 * 4. Resend OTP Verification Code (Customer or Provider)
 * @param {'customer' | 'provider'} role
 * @param {string} email
 */
export async function resendUserOtp(role, email) {
  const response = await api.post(`/auth/${role}/resend-otp`, {
    email: email.trim().toLowerCase(),
  });
  return response.data;
}

/**
 * Logout (Clears auth cookie)
 */
export async function logoutUser() {
  stopLocationSharingOnLogout();
  const response = await api.post('/auth/logout');
  return response.data;
}



/**
 * Restore the currently authenticated user from the JWT cookie.
 */
export async function getCurrentUser() {
  const response = await api.get('/auth/me');
  return response.data;
}

/** Request a recovery code without revealing whether an account exists. */
export async function requestPasswordReset(email) {
  const response = await api.post('/auth/forgot-password', {
    email: email.trim().toLowerCase(),
  });
  return response.data;
}

/** Reset with an emailed OTP; passwords are sent exactly as entered. */
export async function resetPassword({ email, otp, newPassword }) {
  const response = await api.post('/auth/reset-password', {
    email: email.trim().toLowerCase(),
    otp: otp.trim(),
    newPassword,
  });
  return response.data;
}

// Pending registration is a separate cookie-bound flow, never a login session.
export async function getPendingProviderRegistration(signal) {
  const response = await api.get('/auth/provider/pending-registration', { signal });
  return response.data;
}

export async function verifyPendingProviderEmail(otp) {
  const response = await api.post('/auth/provider/verify-email', { otp: otp.trim() });
  return response.data;
}

export async function resendPendingProviderOtp() {
  const response = await api.post('/auth/provider/resend-otp', {});
  return response.data;
}

export async function recoverProviderRegistration(email) {
  const response = await api.post('/auth/provider/recover-registration', {
    email: email.trim().toLowerCase(),
  });
  return response.data;
}

export async function confirmProviderRegistrationRecovery({ recoveryToken, newPassword }) {
  const response = await api.post('/auth/provider/recover-registration/confirm', {
    recoveryToken: recoveryToken.trim(), newPassword,
  });
  return response.data;
}

// Explicit legacy verification is public email+OTP proof. Fetch credentials:omit
// avoids a different/stale pending HttpOnly cookie taking precedence, even when
// frontend and API are same-origin (XHR withCredentials:false cannot do that).
const legacyVerificationOptions = { adapter: 'fetch', withCredentials: false };
export async function verifyLegacyProviderEmail(email, otp) {
  const response = await api.post('/auth/provider/verify-email', {
    email: email.trim().toLowerCase(), otp: otp.trim(),
  }, legacyVerificationOptions);
  return response.data;
}

export async function resendLegacyProviderOtp(email) {
  const response = await api.post('/auth/provider/resend-otp', {
    email: email.trim().toLowerCase(),
  }, legacyVerificationOptions);
  return response.data;
}
