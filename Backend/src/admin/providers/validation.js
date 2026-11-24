
import { parsePage } from "../customers/pagination.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const { providerId, documentId } = req.params;
  if (!uuid.test(providerId) || (documentId !== undefined && !uuid.test(documentId))) {
    return res.status(400).json({ error: { code: "INVALID_ID", message: "Invalid provider or document ID." } });
  }
  return next();
}
