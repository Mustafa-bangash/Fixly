import { Router } from "express";
import { decideIdentityController, getBookingController, listBookingsController, markArrivalController, startBookingController, startJourneyController } from "../controllers/bookingController.js";
import { consentLocation, getLocation, getRoadRoute, locationRateLimit, postLocation } from "../controllers/liveLocationController.js";
import { evidenceUploadRate, readBeforeRepairEvidence, startWithEvidence } from "../controllers/repairEvidenceController.js";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";

export function createBookingRouter(role) {
  const router = Router();
  const access = [requireAuth, requireRole(role)];
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.get("/", ...access, listBookingsController);
  router.get("/:bookingId", ...access, getBookingController);
  router.get("/:bookingId/location", ...access, locationRateLimit, getLocation);
  router.put("/:bookingId/location/sharing", ...access, locationRateLimit, consentLocation);
  router.post("/:bookingId/location", ...access, locationRateLimit, postLocation);
  router.get("/:bookingId/location/route", ...access, locationRateLimit, getRoadRoute);
  if (role === "PROVIDER") {
    router.post("/:bookingId/start", ...access, evidenceUploadRate, startWithEvidence, startBookingController);
    router.get("/:bookingId/before-repair-evidence", ...access, readBeforeRepairEvidence);
    router.post("/:bookingId/start-journey", ...access, startJourneyController);
    router.post("/:bookingId/arrival", ...access, markArrivalController);
  } else {
    router.post("/:bookingId/identity", ...access, decideIdentityController);
  }
  return router;
}
