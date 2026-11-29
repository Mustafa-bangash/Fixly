import { Router } from "express";
import { PANEL_PERMISSION } from "../auth/service.js";
import { adminSessionCookieName, requireAdminSession, requirePermission, requireAdminOrigin, requireAdminCsrf } from "../middleware/adminAccess.js";
import { createProviderControllers } from "./controllers.js";
import { createProviderRepository } from "./repository.js";
import { createProviderService } from "./service.js";
import { registerProviderModeration } from "./moderation.js";
import { addProviderActivityRoutes } from "./activity.js";
import { validateList, validateIds, validateHistoryPage, validateReason,
  validateInterviewSchedule, validateInterviewReschedule, validateInterviewResult,
  validateAssessmentSchedule, validateSkillApproval, validateSkillReason, validateFinalApproval } from "./validation.js";

export function providerRoutes({ origin, auth, db, moderationDb, fetchDocument }) {
  const router = Router();
  const controllers = createProviderControllers(createProviderService(createProviderRepository(db), fetchDocument));
  const cookieName = adminSessionCookieName(origin);
  const access = [requireAdminSession(auth, cookieName), requirePermission(PANEL_PERMISSION)];
  const read = requirePermission("providers:read");
  const write = (permission) => [requireAdminOrigin(origin), ...access, requirePermission(permission), requireAdminCsrf, validateIds];
  const review = write("providers:documents:review");

  if (moderationDb) registerProviderModeration(router, { db: moderationDb, cookieName, access, write });

  router.get("/", access, read, validateList, controllers.list);
  router.get("/:providerId", access, read, validateIds, controllers.details);

  addProviderActivityRoutes(router, { access, db, cookieName });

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

  const skill = "/:providerId/skills/:skillId";
  const approval = "/:providerId/approval";
  const skillReview = write("providers:skills:review");

  router.patch(skill + "/approve", skillReview, validateSkillApproval, controllers.approval("approve"));
  router.patch(skill + "/reject", skillReview, validateSkillReason, controllers.approval("reject"));
  router.patch(skill + "/reopen", write("providers:skills:reopen"), validateSkillReason, controllers.approval("reopen"));
  router.get(approval + "/eligibility", access, requirePermission("providers:approval:read"),
    validateIds, controllers.approval("eligibility"));
  router.post(approval, write("providers:approval:approve"), validateFinalApproval, controllers.approval("final"));
  router.get(approval + "/history", access, requirePermission("providers:approval:audit:read"),
    validateIds, validateHistoryPage, controllers.approval("history"));

  const assessment = skill + "/assessment";
  const assessmentSchedule = "providers:skill-assessments:schedule";

  router.get(assessment, access, requirePermission("providers:skill-assessments:read"),
    validateIds, controllers.approval("details", true));
  router.get(assessment + "/eligible-interviewers", access, requirePermission(assessmentSchedule),
    validateIds, controllers.approval("lookup", true));
  router.post(assessment + "/schedule", write(assessmentSchedule),
    validateAssessmentSchedule, controllers.approval("schedule", true));
  router.patch(assessment + "/reschedule", write(assessmentSchedule),
    validateInterviewReschedule, controllers.approval("reschedule", true));
  router.patch(assessment + "/result", write("providers:skill-assessments:review"),
    validateInterviewResult, controllers.approval("result", true));

  return router;
}