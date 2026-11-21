import { Router } from "express";
import { adminSessionCookieName, requireAdminSession, requirePermission } from "../middleware/adminAccess.js";
import { PANEL_PERMISSION } from "../auth/service.js";
import { parsePage } from "./pagination.js";
import { CUSTOMER_READ_PERMISSION, parseSearch, searchCustomers } from "./search.js";
import { registerCustomerModeration } from "./moderation.js";
import { getCustomerDetails, getCustomerActivity } from "./read.js";

async function readProjection(res, read, code, message) {
  try {
    const result = await read();
    if (!result) {
      return res.status(404).json({ error: { code: "CUSTOMER_NOT_FOUND", message: "Customer not found." } });
    }
    return res.json(result);
  } catch (error) {
    if (error?.code !== "42501" && error?.code !== "42P01") throw error;
    return res.status(503).json({ error: { code, message } });
  }
}

export function customerRoutes({ origin, auth, db }) {
  const router = Router();
  const access = [requireAdminSession(auth, adminSessionCookieName(origin)), requirePermission(PANEL_PERMISSION)];
  const requireCustomerRead = [...access, requirePermission(CUSTOMER_READ_PERMISSION)];
  registerCustomerModeration(router, access, origin, db);

  router.get("/", requireCustomerRead, (req, res) => {
    const search = parseSearch(req.query);
    if (!search) {
      return res.status(400).json({
        error: { code: "INVALID_SEARCH", message: "Enter 2 to 100 characters and a page from 1 to 1000." },
      });
    }
    return readProjection(res, () => searchCustomers(db, search), "SEARCH_UNAVAILABLE", "Customer search is unavailable.");
  });

  router.get("/:customerId", requireCustomerRead, (req, res) =>
    readProjection(res, () => getCustomerDetails(db, req.params.customerId),
      "CUSTOMER_DETAILS_UNAVAILABLE", "Customer details are unavailable."));

  router.get("/:customerId/activity", requireCustomerRead, (req, res) => {
    const { page, ...extra } = req.query;
    const pageNumber = parsePage(page);
    if (pageNumber === null || Object.keys(extra).length) {
      return res.status(400).json({
        error: { code: "INVALID_PAGE", message: "Page must be an integer from 1 to 1000." },
      });
    }
    return readProjection(res, () => getCustomerActivity(db, req.params.customerId, pageNumber),
      "CUSTOMER_ACTIVITY_UNAVAILABLE", "Customer activity is unavailable.");
  });

  return router;
}
