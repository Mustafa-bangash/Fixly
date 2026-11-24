
import { pipeline } from "node:stream/promises";
import { ProviderReadError } from "./service.js";

function handle(action, review = false) {
  return async (req, res, next) => {
    try {
      await action(req, res);
    } catch (error) {
      if (res.headersSent || res.destroyed) return next(error);
      if (error instanceof ProviderReadError) {
        return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      }
      if (["42501", "42P01", "42883", "42703"].includes(error?.code)) {
        const code = review ? "PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE" : "PROVIDER_READ_UNAVAILABLE";
        return res.status(503).json({ error: { code, message: "Provider review is unavailable." } });
      }
      return next(error);
    }
  };
}

export function createProviderControllers(service) {
  return {
    list: handle(async (_req, res) => res.json(await service.list(res.locals.filters))),
    details: handle(async (req, res) => res.json(await service.details(req.params.providerId))),
    approve: handle(async (req, res) => res.json(await service.review(
      req.params.providerId, req.params.documentId, req.admin.staffId, null,
    )), true),
    requestCorrection: handle(async (req, res) => res.json(await service.review(
      req.params.providerId, req.params.documentId, req.admin.staffId, res.locals.reason,
    )), true),
    unblock: handle(async (req, res) => res.json(await service.unblock(
      req.params.providerId, req.admin.staffId, res.locals.reason,
    )), true),
    history: handle(async (req, res) => res.json(await service.history(req.params.providerId, res.locals.page)), true),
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
