import { Router } from "express";
import { getBookingController, listBookingsController, startBookingController, startJourneyController } from "../controllers/bookingController.js";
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
  if (role === "PROVIDER") {
    router.post("/:bookingId/start", ...access, startBookingController);
    router.post("/:bookingId/start-journey", ...access, startJourneyController);
  }
  return router;
}
