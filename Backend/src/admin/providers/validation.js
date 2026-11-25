
import { parsePage } from "../customers/pagination.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isProviderUuid = (value) => typeof value === "string" && uuid.test(value);

export function validateHistoryPage(req, res, next) {
  const { page, ...extra } = req.query;
  const pageNumber = parsePage(page);
  if (Object.keys(extra).length || pageNumber === null) {
    return res.status(400).json({ error: { code: "INVALID_PAGE", message: "Use a page from 1 to 1000." } });
  }
  res.locals.page = pageNumber;
  return next();
}

export function validateReason(req, res, next) {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!reason || reason.includes("\u0000")) {
    return res.status(400).json({ error: { code: "INVALID_REASON", message: "Enter a reason." } });
  }
  res.locals.reason = reason;
  return next();
}

export function validateList(req, res, next) {
  const { q, page, ...extra } = req.query;
  const pageNumber = parsePage(page);
  const term = typeof q === "string" ? q.trim() : "";
  if (Object.keys(extra).length || pageNumber === null ||
      (q !== undefined && (typeof q !== "string" || term.length < 2 || term.length > 100 ||
        /[\u0000-\u001f\u007f]/.test(q)))) {
    return res.status(400).json({
      error: { code: "INVALID_SEARCH", message: "Use a search term of 2 to 100 characters and a page from 1 to 1000." },
    });
  }
  res.locals.filters = { term, page: pageNumber };
  return next();
}

export function validateIds(req, res, next) {
  const { providerId, documentId, skillId } = req.params;
  if (!isProviderUuid(providerId) || (documentId !== undefined && !isProviderUuid(documentId)) ||
      (skillId !== undefined && !isProviderUuid(skillId))) {
    return res.status(400).json({ error: { code: "INVALID_ID", message: "Invalid provider, document or skill ID." } });
  }
  return next();
}

const appointmentFields = ["scheduledAt", "meetingUrl", "adminInterviewerId", "providerInterviewerId"];
const utcDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const meetingLink = /^https:\/\/(?:meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}|(?:[a-z0-9-]+\.)?zoom\.us\/(?:j\/\d{9,11}|my\/[A-Za-z0-9._-]+))(?:\?[A-Za-z0-9._~!$&'()*+,;=:@%/?-]+)?$/;

function invalidInput(res, message) {
  return res.status(400).json({ error: { code: "INVALID_INPUT", message } });
}

function cleanText(value, max) {
  return value.trim().length > 0 && value.trim().length <= max && !value.includes("\u0000");
}

function validDate(value) {
  if (!utcDate.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const canonical = value.length === 20 ? value.replace("Z", ".000Z") : value;
  return new Date(value).toISOString() === canonical;
}

function validateProviderBody(fields, { allowEmpty = false, optionalFields = [], message = "Enter valid interview fields." } = {}) {
  return (req, res, next) => {
    const body = req.body;
    if (allowEmpty && body === undefined && !req.get("Transfer-Encoding") &&
        Number(req.get("Content-Length") ?? 0) === 0) return next();
    const inputFields = fields.concat(optionalFields.filter(field => body && Object.hasOwn(body, field)));
    if (!req.is("application/json") || !body || Array.isArray(body) ||
        Object.keys(body).length !== inputFields.length ||
        inputFields.some(field => !Object.hasOwn(body, field) || (["revision", "skillRevision"].includes(field)
          ? !Number.isInteger(body[field]) || body[field] < 1 || body[field] > 2147483647
          : typeof body[field] !== "string"))) {
      return invalidInput(res, message);
    }
    if (fields.includes("scheduledAt") &&
        (!validDate(body.scheduledAt) || body.meetingUrl.length > 2048 || !meetingLink.test(body.meetingUrl) ||
         /\s/.test(body.meetingUrl) || !isProviderUuid(body.adminInterviewerId) || !isProviderUuid(body.providerInterviewerId))) {
      return invalidInput(res, message);
    }
    if (fields.includes("reason") && !cleanText(body.reason, 1000)) return invalidInput(res, message);
    if (fields.includes("notes") && (!["PASS", "FAIL"].includes(body.status) || !cleanText(body.notes, 4000))) {
      return invalidInput(res, message);
    }
    res.locals.interviewInput = Object.fromEntries(inputFields.map(field => [field, typeof body[field] === "number" ? body[field] : body[field].trim()]));
    return next();
  };
}

export const validateInterviewSchedule = validateProviderBody(appointmentFields);
export const validateInterviewReschedule = validateProviderBody([...appointmentFields, "reason", "revision"]);
export const validateInterviewResult = validateProviderBody(["status", "notes", "revision"]);

export const validateAssessmentSchedule = validateProviderBody([...appointmentFields, "skillRevision"], { optionalFields: ["revision"] });
const skillReviewInput = { message: "Enter a valid skill revision and any required reason." };
export const validateSkillApproval = validateProviderBody(["revision"], skillReviewInput);
export const validateSkillReason = validateProviderBody(["revision", "reason"], skillReviewInput);
export const validateFinalApproval = validateProviderBody([], {
  allowEmpty: true,
  message: "Send an empty approval request.",
});
