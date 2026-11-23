import { Router } from "express";
import { PANEL_PERMISSION } from "../auth/service.js";
import { adminSessionCookieName, requireAdminSession, requirePermission } from "../middleware/adminAccess.js";
import { createProviderControllers } from "./controllers.js";
import { createProviderRepository } from "./repository.js";
import { createProviderService } from "./service.js";
import { validateList, validateIds } from "./validation.js";

export function providerRoutes({ origin, auth, db, fetchDocument }) {
  const router = Router();
  const controllers = createProviderControllers(createProviderService(createProviderRepository(db), fetchDocument));
  const access = [requireAdminSession(auth, adminSessionCookieName(origin)), requirePermission(PANEL_PERMISSION)];
  const read = requirePermission("providers:read");

  router.get("/", access, read, validateList, controllers.list);
  router.get("/:providerId", access, read, validateIds, controllers.details);
  router.get("/:providerId/documents/:documentId/preview", access,
    requirePermission("providers:documents:read"), validateIds, controllers.preview);
  return router;
}