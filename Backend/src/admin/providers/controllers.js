
import { pipeline } from "node:stream/promises";
import { ProviderReadError } from "./service.js";

function handle(action, unavailable = "PROVIDER_READ_UNAVAILABLE") {
  return async (req, res, next) => {
    try {
      await action(req, res);
    } catch (error) {
      if (res.headersSent || res.destroyed) return next(error);
      if (error instanceof ProviderReadError) {
        return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      }
      if (error?.code === "P4302" && error.message === "FIXLY_MARKETPLACE_SERVICE_UNAVAILABLE") {
        return res.status(409).json({ error: {
          code: "SKILL_CATEGORY_UNAVAILABLE", message: "New assessments require an available service category.",
        } });
      }
      if (["42501", "42P01", "42883", "42703"].includes(error?.code)) {
        const message = unavailable === "PROVIDER_INTERVIEW_UNAVAILABLE"
          ? "Provider interview management is unavailable."
          : "Provider review is unavailable.";
        return res.status(503).json({ error: { code: unavailable, message } });
      }
      return next(error);
    }
  };
}

export function createProviderControllers(service) {
  const interview = (operation) => handle(async (req, res) => res.json(await service.interview(
    req.params.providerId, req.admin.staffId, operation,
    operation === "history" ? { page: res.locals.page } : res.locals.interviewInput ?? {},
  )), "PROVIDER_INTERVIEW_UNAVAILABLE");

  const approval = (operation, assessment = false) => handle(async (req, res) => res.json(await service.approval(
    req.params.providerId, req.params.skillId ?? null, req.admin.staffId, operation,
    operation === "history" ? { page: res.locals.page } : res.locals.interviewInput ?? {}, assessment,
  )), "PROVIDER_APPROVAL_UNAVAILABLE");

  return {
    approval,
    interviewDetails: interview("details"),
    interviewLookup: interview("lookup"),
    interviewSchedule: interview("schedule"),
    interviewReschedule: interview("reschedule"),
    interviewResult: interview("result"),
    interviewHistory: interview("history"),
    list: handle(async (_req, res) => res.json(await service.list(res.locals.filters))),
    details: handle(async (req, res) => res.json(await service.details(req.params.providerId))),
    approve: handle(async (req, res) => res.json(await service.review(
      req.params.providerId, req.params.documentId, req.admin.staffId, null,
    )), "PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE"),
    requestCorrection: handle(async (req, res) => res.json(await service.review(
      req.params.providerId, req.params.documentId, req.admin.staffId, res.locals.reason,
    )), "PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE"),
    unblock: handle(async (req, res) => res.json(await service.unblock(
      req.params.providerId, req.admin.staffId, res.locals.reason,
    )), "PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE"),
    history: handle(async (req, res) => res.json(await service.history(req.params.providerId, res.locals.page)), "PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE"),
    preview: handle(async (req, res) => {
      const { body, contentType } = await service.preview(req.params.providerId, req.params.documentId);
      res.set({
        "Content-Type": contentType,
        "Content-Disposition": "inline",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      });
      if (req.method === "HEAD") {
        await body.cancel();
        return res.end();
      }
      await pipeline(body, res);
    }),
  };
}
