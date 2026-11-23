import { pipeline } from "node:stream/promises";
import { ProviderReadError } from "./service.js";

function handle(read) {
  return async (req, res, next) => {
    try {
      await read(req, res);
    } catch (error) {
      if (res.headersSent || res.destroyed) return next(error);
      if (error instanceof ProviderReadError) {
        return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      }
      if (["42501", "42P01", "42883"].includes(error?.code)) {
        return res.status(503).json({ error: { code: "PROVIDER_READ_UNAVAILABLE", message: "Provider review is unavailable." } });
      }
      return next(error);
    }
  };
}

export function createProviderControllers(service) {
  return {
    list: handle(async (_req, res) => res.json(await service.list(res.locals.filters))),
    details: handle(async (req, res) => res.json(await service.details(req.params.providerId))),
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