import { readBookingAttachment } from "../controllers/bookingAttachmentController.js";
import { readProviderEarnings } from "../controllers/bookingController.js";
import { createBookingReview, readBookingReview, reviewSubmitRate } from "../controllers/reviewController.js";
import { Router } from "express";
import { readCashPayment, changeCashPayment, confirmCompletionController, raiseCompletionConcernController, decideIdentityController, getBookingController, listBookingsController, markArrivalController, startBookingController, startJourneyController } from "../controllers/bookingController.js";
import { consentLocation, getLocation, getRoadRoute, locationRateLimit, postLocation } from "../controllers/liveLocationController.js";
import { evidenceUploadRate, readAfterRepairEvidence, recordServiceOutcome, readBeforeRepairEvidence, startWithEvidence } from "../controllers/repairEvidenceController.js";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";

export function createBookingRouter(role) {
  const router = Router();
  const access = [requireAuth, requireRole(role)];
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.get("/", ...access, listBookingsController);
  if (role === "PROVIDER") router.get("/earnings", ...access, readProviderEarnings);
  router.get("/:bookingId", ...access, getBookingController);
  router.get("/:bookingId/payment", ...access, readCashPayment);
  router.post("/:bookingId/payment", ...access, changeCashPayment);
  router.get("/:bookingId/location", ...access, locationRateLimit, getLocation);
  router.put("/:bookingId/location/sharing", ...access, locationRateLimit, consentLocation);
  router.post("/:bookingId/location", ...access, locationRateLimit, postLocation);
  router.get("/:bookingId/location/route", ...access, locationRateLimit, getRoadRoute);
  if (role === "PROVIDER") {
    router.get("/:bookingId/attachments/:mediaId", ...access, readBookingAttachment);
    router.post("/:bookingId/start", ...access, evidenceUploadRate, startWithEvidence, startBookingController);
    router.post("/:bookingId/service-outcome", ...access, evidenceUploadRate, recordServiceOutcome);
    router.get("/:bookingId/after-repair-evidence", ...access, readAfterRepairEvidence);
    router.get("/:bookingId/before-repair-evidence", ...access, readBeforeRepairEvidence);
    router.post("/:bookingId/start-journey", ...access, startJourneyController);
    router.post("/:bookingId/arrival", ...access, markArrivalController);
  } else {
    router.get("/:bookingId/review", ...access, readBookingReview);
    router.post("/:bookingId/review", ...access, reviewSubmitRate, createBookingReview);
    router.post("/:bookingId/confirm-completion", ...access, confirmCompletionController);
    router.post("/:bookingId/completion-concern", ...access, raiseCompletionConcernController);
    router.post("/:bookingId/identity", ...access, decideIdentityController);
  }
  return router;
}
