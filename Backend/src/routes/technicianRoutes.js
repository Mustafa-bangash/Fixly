
import { Router } from "express";

import {
  requireAuth,
  requireRole,
} from "../middleware/authMiddleware.js";

import { uploadProviderDocument } from "../middleware/providerDocumentUploadMiddleware.js";

import {
  uploadProviderDocumentController,
  getProviderVerificationStatusController,
} from "../controllers/technicianDocumentController.js";

const router = Router();

// TECHNICIAN DOCUMENT UPLOAD
router.post(
  "/me/documents/:documentType",
  requireAuth,
  requireRole("PROVIDER"),
  uploadProviderDocument,
  uploadProviderDocumentController,
);
// GET TECHNICIAN VERIFICATION STATUS
router.get(
  "/me/verification-status",
  requireAuth,
  requireRole("PROVIDER"),
  getProviderVerificationStatusController,
);

export default router;
