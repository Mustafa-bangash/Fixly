import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { uploadProfilePhoto } from "../middleware/profileUploadMiddleware.js";
import {
  getMyProfileController,
  updateMyProfileController,
  changeMyProfilePhotoController,
} from "../controllers/profileController.js";

const router = Router();

router.get("/me", requireAuth, getMyProfileController);

router.patch(
  "/me",
  requireAuth,
  requireRole("CUSTOMER", "PROVIDER"),
  updateMyProfileController
);

router.patch(
  "/me/photo",
  requireAuth,
  requireRole("CUSTOMER", "PROVIDER"),
  uploadProfilePhoto,
  changeMyProfilePhotoController
);

router.delete(
  "/me/photo",
  requireAuth,
  requireRole("CUSTOMER", "PROVIDER"),
  changeMyProfilePhotoController
);

export default router;
