
import { Router } from "express";
import { PANEL_PERMISSION } from "../auth/service.js";
import { adminSessionCookieName, requireAdminSession, requirePermission, requireAdminOrigin, requireAdminCsrf } from "../middleware/adminAccess.js";
import { createProviderControllers } from "./controllers.js";
import { createProviderRepository } from "./repository.js";
import { createProviderService } from "./service.js";
import { validateList, validateIds, validateHistoryPage, validateReason } from "./validation.js";

export function providerRoutes({ origin, auth, db, fetchDocument }) {
  const router = Router();
  const controllers = createProviderControllers(createProviderService(createProviderRepository(db), fetchDocument));
  const access = [requireAdminSession(auth, adminSessionCookieName(origin)), requirePermission(PANEL_PERMISSION)];
  const read = requirePermission("providers:read");
  const write = (permission) => [requireAdminOrigin(origin), ...access, requirePermission(permission), requireAdminCsrf, validateIds];
  const review = write("providers:documents:review");

  router.get("/", access, read, validateList, controllers.list);
  router.get("/:providerId", access, read, validateIds, controllers.details);
  router.get("/:providerId/documents/:documentId/preview", access,
    requirePermission("providers:documents:read"), validateIds, controllers.preview);
  router.patch("/:providerId/documents/:documentId/approve", review, controllers.approve);
  router.patch("/:providerId/documents/:documentId/request-correction", review, validateReason, controllers.requestCorrection);
  router.post("/:providerId/document-uploads/unblock", write("providers:documents:unblock"), validateReason, controllers.unblock);
  router.get("/:providerId/document-review-history", access, requirePermission("providers:documents:audit:read"),
    validateIds, validateHistoryPage, controllers.history);
  return router;
}
