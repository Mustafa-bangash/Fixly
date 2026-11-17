import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { listProviderRepairRequestsController } from "../controllers/providerRequestController.js";

const router = Router();

router.get("/requests", requireAuth, requireRole("PROVIDER"), listProviderRepairRequestsController);

export default router;
