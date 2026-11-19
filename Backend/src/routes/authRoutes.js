import { Router } from "express";
import {
  customerSignup,
  pendingProviderController,
  loginController,
  logout,
  verifyEmailController,
  resendOtpController,
  providerSignup,
  getCurrentUserController,
   forgotPasswordController,
     resetPasswordController,
} from "../controllers/authControllers.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import {
  otpRequestLimiter,
  otpVerifyLimiter,
  pendingRegistrationStatusLimiter,
    signupLimiter,
    loginLimiter,
} from "../middleware/rateLimitMiddleware.js";


const router = Router();

router.post("/customer/signup",signupLimiter, customerSignup);
router.post("/customer/login", loginLimiter,loginController("CUSTOMER"));
router.post("/customer/verify-email",otpVerifyLimiter,verifyEmailController("CUSTOMER"));
router.post("/customer/resend-otp" ,otpRequestLimiter,resendOtpController("CUSTOMER"));

router.get("/provider/pending-registration", pendingRegistrationStatusLimiter, pendingProviderController("resume"));
router.post("/provider/recover-registration", otpRequestLimiter, pendingProviderController("recover"));
router.post("/provider/recover-registration/confirm", otpVerifyLimiter, pendingProviderController("redeem"));

router.post("/provider/login", loginLimiter,loginController("PROVIDER"));
router.post("/provider/resend-otp",otpRequestLimiter,resendOtpController("PROVIDER"));
router.post("/provider/signup",signupLimiter, providerSignup);
router.post("/provider/verify-email",otpVerifyLimiter,verifyEmailController("PROVIDER"));

router.post("/admin/login", loginLimiter,loginController("ADMIN"));
router.post("/forgot-password",otpRequestLimiter, forgotPasswordController);
router.post("/reset-password", otpVerifyLimiter, resetPasswordController);


router.get("/me", requireAuth, getCurrentUserController);
router.post("/logout", logout);





export default router;
