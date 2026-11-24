
import { MAX_PAGE, PAGE_SIZE } from "../customers/pagination.js";
import { signProviderDocumentPreview } from "../../utils/providerDocumentPreview.js";

const mediaTypes = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"], ["pdf", "application/pdf"],
]);

export class ProviderReadError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const reviewErrors = new Map([
  ["INVALID_REASON", [400, "Enter a reason."]],
  ["FORBIDDEN", [403, "Access denied."]],
  ["PROVIDER_NOT_FOUND", [404, "Provider not found."]],
  ["DOCUMENT_NOT_FOUND", [404, "Document not found."]],
  ["DOCUMENT_NOT_PENDING", [409, "Only pending documents can be reviewed."]],
  ["DOCUMENT_UPLOADS_BLOCKED", [409, "Document uploads are already blocked."]],
  ["DOCUMENT_UPLOADS_NOT_BLOCKED", [409, "Document uploads are already unblocked."]],
]);

function checkReviewResult(result) {
  if (result === "OK") return;
  const failure = reviewErrors.get(result);
  if (!failure) throw new Error("Unexpected document review result");
  const [status, message] = failure;
  throw new ProviderReadError(status, result, message);
}

export function createProviderService(repository, fetchDocument = fetch) {
  return {
    async review(providerId, documentId, staffId, reason) {
      checkReviewResult(await repository.review(providerId, documentId, staffId, reason));
      return { status: reason === null ? "APPROVED" : "CORRECTION_REQUIRED" };
    },
    async unblock(providerId, staffId, reason) {
      checkReviewResult(await repository.unblock(providerId, staffId, reason));
      return { activeCorrectionCount: 0, documentUploadsBlocked: false };
    },
    async history(providerId, page) {
      const rows = await repository.history(providerId, page);
      if (!rows) throw new ProviderReadError(404, "PROVIDER_NOT_FOUND", "Provider not found.");
      return {
        history: rows.slice(0, PAGE_SIZE),
        pagination: { page, pageSize: PAGE_SIZE, hasNext: page < MAX_PAGE && rows.length > PAGE_SIZE },
      };
    },
    async list({ term, page }) {
      const rows = await repository.list(term, page);
      return {
        providers: rows.slice(0, PAGE_SIZE),
        pagination: { page, pageSize: PAGE_SIZE, hasNext: page < MAX_PAGE && rows.length > PAGE_SIZE },
      };
    },
    async details(providerId) {
      const provider = await repository.details(providerId);
      if (!provider) throw new ProviderReadError(404, "PROVIDER_NOT_FOUND", "Provider not found.");
      return { provider };
    },
    async preview(providerId, documentId) {
      const document = await repository.document(providerId, documentId);
      if (!document) throw new ProviderReadError(404, "DOCUMENT_NOT_FOUND", "Document not found.");

      const contentType = mediaTypes.get(document.format);
      if (!contentType || document.resourceType !== "image") {
        throw new ProviderReadError(409, "PREVIEW_UNAVAILABLE", "This document has no supported preview.");
      }

      try {
        const url = signProviderDocumentPreview(document);
        if (!url) throw new Error("Missing document asset");
        const upstream = await fetchDocument(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
        if (!upstream.ok || !upstream.body ||
            upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== contentType) {
          await upstream.body?.cancel();
          throw new Error("Invalid preview response");
        }
        return { body: upstream.body, contentType };
      } catch {
        throw new ProviderReadError(502, "PREVIEW_FETCH_FAILED", "Document preview is temporarily unavailable.");
      }
    },
  };
}
