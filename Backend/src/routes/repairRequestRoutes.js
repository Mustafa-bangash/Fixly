
import { Router } from "express";

import {
  requireAuth,
  requireRole,
} from "../middleware/authMiddleware.js";

import {
  getMyRepairRequestOffersController,
  listMyRepairRequestsController,
  getMyRepairRequestController,
  createRepairRequestDraftController,
  getServiceCategoriesController,
  submitRepairRequestController,
  cancelRepairRequestController,
} from "../controllers/repairRequestController.js";

const router = Router();

router.post(
  "/drafts",
  requireAuth,
  requireRole("CUSTOMER"),
  createRepairRequestDraftController,
);

router.post(
  "/:requestId/submit",
  requireAuth,
  requireRole("CUSTOMER"),
  submitRepairRequestController,
);

router.post("/:requestId/cancel", requireAuth, requireRole("CUSTOMER"), cancelRepairRequestController);

router.get(
  "/categories",
  getServiceCategoriesController,
);

router.get("/", requireAuth, requireRole("CUSTOMER"), listMyRepairRequestsController);
router.get("/:requestId/offers", requireAuth, requireRole("CUSTOMER"), getMyRepairRequestOffersController);
router.get("/:requestId", requireAuth, requireRole("CUSTOMER"), getMyRepairRequestController);

export default router;
