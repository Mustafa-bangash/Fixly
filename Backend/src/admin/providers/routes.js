
import { Router } from "express";
import { PANEL_PERMISSION } from "../auth/service.js";
import { adminSessionCookieName, requireAdminSession, requirePermission, requireAdminOrigin, requireAdminCsrf } from "../middleware/adminAccess.js";
import { createProviderControllers } from "./controllers.js";
import { createProviderRepository } from "./repository.js";
import { createProviderService } from "./service.js";
import { validateList, validateIds, validateHistoryPage, validateReason,
  validateInterviewSchedule, validateInterviewReschedule, validateInterviewResult } from "./validation.js";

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
  const interview = "/:providerId/interview";
  const schedule = "providers:interviews:schedule";
  router.get(interview, access, requirePermission("providers:interviews:read"), validateIds, controllers.interviewDetails);
  router.get(interview + "/eligible-interviewers", access, requirePermission(schedule), validateIds, controllers.interviewLookup);
  router.post(interview + "/schedule", write(schedule), validateInterviewSchedule, controllers.interviewSchedule);
  router.patch(interview + "/reschedule", write(schedule), validateInterviewReschedule, controllers.interviewReschedule);
  router.patch(interview + "/result", write("providers:interviews:review"), validateInterviewResult, controllers.interviewResult);
  router.get(interview + "/history", access, requirePermission("providers:interviews:audit:read"),
    validateIds, validateHistoryPage, controllers.interviewHistory);
  return router;
}
