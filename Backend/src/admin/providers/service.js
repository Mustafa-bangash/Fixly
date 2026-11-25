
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

const interviewErrors = {
  INVALID_INPUT: [400, "Enter valid interview fields."],
  FORBIDDEN: [403, "Access denied."],
  PROVIDER_NOT_FOUND: [404, "Provider not found."],
  INTERVIEW_INELIGIBLE: [409, "Approve all required documents and unblock uploads before scheduling."],
  INTERVIEWER_INELIGIBLE: [409, "Choose eligible interviewers."],
  INTERVIEW_ALREADY_SCHEDULED_OR_PASSED: [409, "The interview is already scheduled or passed."],
  INTERVIEW_NOT_SCHEDULED: [409, "The interview must be scheduled."],
  INTERVIEW_STALE_REVISION: [409, "The interview changed. Refresh and try again."],
  INTERVIEW_NOT_STARTED: [409, "The interview has not started."],
  INTERVIEW_DATE_NOT_FUTURE: [400, "Choose a future interview date and time."],
};

const approvalErrors = {
  ...interviewErrors,
  INVALID_INPUT: [400, "Enter valid approval or assessment fields."],
  SKILL_NOT_FOUND: [404, "Active provider skill not found."],
  SKILL_STALE_REVISION: [409, "The skill changed. Refresh and try again."],
  SKILL_NOT_PENDING: [409, "Only pending skills can be reviewed."],
  SKILL_NOT_REJECTED: [409, "Only rejected skills can be reopened."],
  SKILL_APPROVAL_INELIGIBLE: [409, "Approve the required documents, unblock uploads and pass the provider interview first."],
  SKILL_ASSESSMENT_REQUIRED: [409, "The skill assessment must pass before approval."],
  SKILL_ASSESSMENT_INELIGIBLE: [409, "The skill must be pending and require assessment."],
  PROVIDER_ALREADY_APPROVED: [409, "The provider is already professionally verified."],
  PROVIDER_APPROVAL_INELIGIBLE: [409, "The provider does not meet the final approval requirements."],
};

export function createProviderService(repository, fetchDocument = fetch) {
  return {
    async approval(providerId, skillId, staffId, operation, input, assessment) {
      const result = await repository.approval(providerId, skillId, staffId, operation, input, assessment);
      if (result.error) {
        if (assessment && operation === "result" && result.error === "INTERVIEWER_INELIGIBLE") {
          throw new ProviderReadError(409, result.error, "Reschedule the assessment with eligible interviewers before submitting a result.");
        }
        const failure = approvalErrors[result.error];
        if (!failure) throw new Error("Unexpected provider approval result");
        throw new ProviderReadError(failure[0], result.error, failure[1]);
      }
      if (operation !== "history") return result;
      const { page } = input;
      return {
        history: result.history.slice(0, PAGE_SIZE),
        pagination: { page, pageSize: PAGE_SIZE, hasNext: page < MAX_PAGE && result.history.length > PAGE_SIZE },
      };
    },
    async interview(providerId, staffId, operation, input) {
      const result = await repository.interview(providerId, staffId, operation, input);
      if (result.error) {
        const failure = interviewErrors[result.error];
        if (!failure) throw new Error("Unexpected interview result");
        throw new ProviderReadError(failure[0], result.error, failure[1]);
      }
      if (operation !== "history") return result;
      const { page } = input;
      return {
        history: result.history.slice(0, PAGE_SIZE),
        pagination: { page, pageSize: PAGE_SIZE, hasNext: page < MAX_PAGE && result.history.length > PAGE_SIZE },
      };
    },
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
