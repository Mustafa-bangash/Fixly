import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import {
  listProviderRepairRequestsController,
  getProviderRepairRequestController,
  submitProviderBidController,
} from "../controllers/providerRequestController.js";

const router = Router();

router.get("/requests", requireAuth, requireRole("PROVIDER"), listProviderRepairRequestsController);
router.get("/requests/:requestId", requireAuth, requireRole("PROVIDER"), getProviderRepairRequestController);
router.post("/requests/:requestId/bids", requireAuth, requireRole("PROVIDER"), submitProviderBidController);

export default router;
