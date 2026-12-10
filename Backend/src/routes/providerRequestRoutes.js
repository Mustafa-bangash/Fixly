import { Router } from "express";
import { createBookingRouter } from "./bookingRoutes.js";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import {
  listProviderRepairRequestsController,
  getProviderRepairRequestController,
  submitProviderBidController,
  listProviderBidsController,
  getProviderBidController,
} from "../controllers/providerRequestController.js";

const router = Router();

router.use("/bookings", createBookingRouter("PROVIDER"));

router.get("/requests", requireAuth, requireRole("PROVIDER"), listProviderRepairRequestsController);
router.get("/requests/:requestId", requireAuth, requireRole("PROVIDER"), getProviderRepairRequestController);
router.post("/requests/:requestId/bids", requireAuth, requireRole("PROVIDER"), submitProviderBidController);
router.put("/requests/:requestId/bids/:bidId", requireAuth, requireRole("PROVIDER"), submitProviderBidController);
router.get("/bids", requireAuth, requireRole("PROVIDER"), listProviderBidsController);
router.get("/bids/:bidId", requireAuth, requireRole("PROVIDER"), getProviderBidController);

export default router;
