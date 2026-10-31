import { signupPendingProvider, verifyPendingProvider, resendPendingProvider, resumePendingProvider, recoverPendingProvider, redeemPendingProvider } from "../services/pendingProviderService.js";
import {
  signupUser,
  loginUser,
  verifyUserEmail,
  resendUserVerificationOtp,
  getCurrentUser,
  requestPasswordReset,
  resetUserPassword,
} from "../services/authService.js";
import { validateSignupInput } from "../utils/validators.js";
import { AUTH_COOKIE_NAME, authCookieOptions } from "../utils/cookieOptions.js";
import { AppError } from "../utils/apperror.js";

const PENDING_COOKIE = "fixly_pending_provider";
const pendingCookieOptions = () => ({ ...authCookieOptions(), path: "/api/auth/provider" });
function setPendingCookie(res, result) {
  res.cookie(PENDING_COOKIE, result.token, { ...pendingCookieOptions(), maxAge: Math.max(0, new Date(result.expiresAt).getTime() - Date.now()) });
}
export function pendingProviderController(action) {
  return async (req, res) => {
    try {
      let result;
      if (action === "resume") result = await resumePendingProvider(req.cookies?.[PENDING_COOKIE]);
      if (action === "recover") result = await recoverPendingProvider(req.body?.email);
      if (action === "redeem") {
        const recovered = await redeemPendingProvider(req.body);
        setPendingCookie(res, recovered);
        result = { pending: true, expiresAt: recovered.expiresAt };
      }
      return res.status(200).json(result);
    } catch (error) { return handleError(res, error); }
  };
}





function handleError(res, error) {
  if (error instanceof AppError) {
    return res.status(error.status).json({ message: error.message });
  }
  // Two signups at the same moment can both pass the duplicate check; the database still blocks the second
  if (error?.code === "P2002") {
    return res.status(409).json({ message: "Email or phone number is already registered" });
  }
  const code = typeof error?.code === "string" && /^P[0-9]{4}$/.test(error.code)
    ? error.code : undefined;
  console.error("Authentication operation failed", { code });
  return res.status(500).json({ message: "Something went wrong. Please try again." });
}

export async function customerSignup(req, res) {
  try {
    const errors = validateSignupInput(req.body);
    if (errors.length) {
      return res.status(400).json({ message: "Invalid input", errors });
    }
    const user = await signupUser(req.body, "CUSTOMER");
    return res.status(201).json({
      message: "Account created. Please verify your account to continue.",
      user,
    });

    
  } catch (error) {
    return handleError(res, error);
  }
}


export async function providerSignup(req, res) {
  try {
    // Reuse the same validation as customer signup.
    const errors = validateSignupInput(req.body);

    if (errors.length) {
      return res.status(400).json({
        message: "Invalid input",
        errors,
      });
    }

    const result = await signupPendingProvider(req.body);
    setPendingCookie(res, result);
    return res.status(result.deliverySucceeded ? 201 : 503).json({
      message: result.deliverySucceeded
        ? "Registration pending. Please verify your email."
        : "Registration pending, but email delivery failed. Please request a new code later.",
      pending: true,
      expiresAt: result.expiresAt,
    });
  } catch (error) {
    return handleError(res, error);
  }
}



export function loginController(expectedRole) {
  return async (req, res) => {
    try {
      const { identifier, password } = req.body ?? {};

      if (typeof identifier !== "string" || !identifier.trim() ||
          typeof password !== "string" || !password) {
        return res.status(400).json({
          message: "Email or phone, and password are required",
        });
      }

      const { token, tokenExpiresAt, user } = await loginUser({
        identifier,
        password,
        expectedRole,
      });

      res.cookie(AUTH_COOKIE_NAME, token, {
        ...authCookieOptions(),
        maxAge: tokenExpiresAt - Date.now(),
      });

      return res.status(200).json({ user });
    } catch (error) {
      return handleError(res, error);
    }
  };
}





export function verifyEmailController(expectedRole) {
  return async (req, res) => {
    try {
      const { email, otp } = req.body ?? {};

      if (expectedRole === "PROVIDER" && req.cookies?.[PENDING_COOKIE]) {
        const result = await verifyPendingProvider(req.cookies[PENDING_COOKIE], otp);
        res.clearCookie(PENDING_COOKIE, pendingCookieOptions());
        return res.status(200).json(result);
      }

      const result = await verifyUserEmail(
        { email, otp },
        expectedRole
      );

      return res.status(200).json(result);
    } catch (error) {
      return handleError(res, error);
    }
  };
}




export function resendOtpController(expectedRole) {
  return async (req, res) => {
    try {
      const { email } = req.body ?? {};

      if (expectedRole === "PROVIDER" && req.cookies?.[PENDING_COOKIE]) {
        return res.status(200).json(await resendPendingProvider(req.cookies[PENDING_COOKIE]));
      }

      const result = await resendUserVerificationOtp(
        email,
        expectedRole
      );

      return res.status(200).json(result);
    } catch (error) {
      return handleError(res, error);
    }
  };
}





export function logout(req, res) {
  res.clearCookie(AUTH_COOKIE_NAME, authCookieOptions());
  return res.status(200).json({ message: "Logged out" });
}




export async function getCurrentUserController(req, res) {
  try {
    const user = await getCurrentUser(req.user.id);

    return res.status(200).json({ user });
  } catch (error) {
    return handleError(res, error);
  }
}

/**
 * Handle forgot password requests.
 */
export async function forgotPasswordController(req, res) {
  try {
    const { email } = req.body ?? {};

    const result = await requestPasswordReset(email);

    return res.status(200).json(result);
  } catch (error) {
    // Avoid revealing account existence through OTP rate-limit errors.
    if (error instanceof AppError && error.status === 429) {
      return res.status(200).json({
        message:
          "If an eligible account exists with this email, a password reset code will be sent.",
      });
    }

    return handleError(res, error);
  }
}


/**
 * Handle password reset requests.
 */
export async function resetPasswordController(req, res) {
  try {
    const { email, otp, newPassword } = req.body ?? {};

    const result = await resetUserPassword({
      email,
      otp,
      newPassword,
    });

    return res.status(200).json(result);
  } catch (error) {
    return handleError(res, error);
  }
}