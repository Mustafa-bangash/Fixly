import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { listProviderRepairRequestsController, getProviderRepairRequestController } from "../controllers/providerRequestController.js";

const router = Router();

router.get("/requests", requireAuth, requireRole("PROVIDER"), listProviderRepairRequestsController);
router.get("/requests/:requestId", requireAuth, requireRole("PROVIDER"), getProviderRepairRequestController);

export default router;
