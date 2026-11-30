import { Router } from "express";
import { PANEL_PERMISSION } from "../auth/service.js";
import { MAX_PAGE, PAGE_SIZE, parsePage } from "../customers/pagination.js";
import {
  adminSessionCookieName, requireAdminCsrf, requireAdminOrigin, requireAdminSession, requirePermission,
} from "../middleware/adminAccess.js";

const statuses = ["ACTIVE", "DISABLED", "ARCHIVED"];
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const unsafeText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const validText = (value, max) => typeof value === "string" && !unsafeText.test(value)
  && [...value].length <= max;
const nonblank = (value, max) => validText(value, max) && Boolean(value.normalize("NFKC").trim());
const validCursor = (value) => typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value)
  && BigInt(value) <= 9223372036854775807n;
const allowedFields = (value, fields) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).every((field) => fields.includes(field));

const databaseErrors = {
  FC400: [400, "INVALID_INPUT", "Invalid catalog input"],
  FC403: [403, "FORBIDDEN", "Access denied"],
  FC404: [404, "NOT_FOUND", "Catalog entry not found"],
  FC409: [409, "INVALID_TRANSITION", "Catalog lifecycle operation is unavailable"],
  FC412: [409, "STALE_REVISION", "Catalog entry has changed"],
  23505: [409, "NAME_RESERVED", "Catalog name is reserved"],
};

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });
const invalid = (res) => fail(res, 400, "INVALID_INPUT", "Invalid catalog input");
const unavailable = (res) => fail(res, 503, "CATALOG_UNAVAILABLE", "Service catalog is unavailable");

export function categoryRoutes({ origin, auth, catalogDb }) {
  const router = Router();
  const cookie = adminSessionCookieName(origin);
  const access = [requireAdminSession(auth, cookie), requirePermission(PANEL_PERMISSION)];
  const read = (permission) => [...access, requirePermission(permission)];
  const write = (operation) => [
    requireAdminOrigin(origin), ...read("categories:" + operation), requireAdminCsrf,
  ];

  const execute = (handler) => async (req, res) => {
    if (Object.values(req.params).some((id) => !idPattern.test(id))) return invalid(res);
    if (!catalogDb) return unavailable(res);
    try {
      return await handler(req, res, req.cookies[cookie]);
    } catch (error) {
      if (Object.hasOwn(databaseErrors, error.code)) return fail(res, ...databaseErrors[error.code]);
      if (["42501", "42883", "42P01", "42704", "57014", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
        "57P01", "57P02", "57P03"].includes(error.code) || error.code?.startsWith("08")) return unavailable(res);
      throw error;
    }
  };

  const get = (subcategory, mode) => execute(async (req, res, token) => {
    const fields = mode === "list" ? ["page", "q", "status"] : mode === "audit" ? ["beforeId"] : [];
    const { page, q, status, beforeId } = req.query;
    const pageNumber = parsePage(page);
    if (!allowedFields(req.query, fields) || pageNumber === null
        || (q !== undefined && !nonblank(q, 120))
        || (status !== undefined && !statuses.includes(status))
        || (beforeId !== undefined && !validCursor(beforeId))) return invalid(res);

    const { rows: [{ result }] } = await catalogDb.query(
      "SELECT public.fixly_admin_catalog_read($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",
      [token, subcategory, req.params.parentId ?? null, req.params.entryId ?? null,
        mode === "audit", q?.trim() ?? null, status ?? null, pageNumber, beforeId ?? null],
    );
    if (mode === "details") return res.json({ item: result });
    const items = result.slice(0, PAGE_SIZE);
    if (mode === "audit") {
      return res.json({ items, pageSize: PAGE_SIZE, nextCursor: result.length > PAGE_SIZE ? items.at(-1).id : null });
    }
    return res.json({ items, page: pageNumber, pageSize: PAGE_SIZE,
      hasMore: result.length > PAGE_SIZE && pageNumber < MAX_PAGE });
  });

  const mutate = (operation) => execute(async (req, res, token) => {
    const creation = operation === "create";
    const editing = operation === "update";
    const lifecycle = !creation && !editing;
    const fields = creation ? ["name", "description"] : editing
      ? ["revision", "name", "description"] : ["revision", "reason"];
    if (!allowedFields(req.body, fields) || Object.keys(req.query).length) return invalid(res);
    const { name, description, revision, reason } = req.body;
    const setDescription = Object.hasOwn(req.body, "description");
    if ((creation || name !== undefined) && !nonblank(name, 120)
        || setDescription && description !== null && !validText(description, 2000)
        || !creation && (!Number.isInteger(revision) || revision < 1 || revision > 2147483647)
        || editing && name === undefined && !setDescription
        || lifecycle && !nonblank(reason, 500)) return invalid(res);

    const { rows: [{ result }] } = await catalogDb.query(
      "SELECT public.fixly_admin_catalog_write($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",
      [token, operation, req.params.parentId ?? null, req.params.entryId ?? null,
        revision ?? null, name?.trim() ?? null, description ?? null, setDescription, reason?.trim() ?? null],
    );
    return res.status(creation ? 201 : 200).json({ item: result });
  });

  for (const [collection, subcategory] of [["", false], ["/:parentId/subcategories", true]]) {
    const entry = collection + "/:entryId";
    router.get(collection || "/", read("categories:read"), get(subcategory, "list"));
    router.post(collection || "/", write("create"), mutate("create"));
    router.get(entry, read("categories:read"), get(subcategory, "details"));
    router.get(entry + "/audit", read("categories:audit:read"), get(subcategory, "audit"));
    router.patch(entry, write("update"), mutate("update"));
    for (const operation of ["disable", "enable", "archive"]) {
      router.patch(entry + "/" + operation, write(operation), mutate(operation));
    }
  }
  return router;
}
