import { randomUUID } from "node:crypto";
import { requireAdminOrigin, requireAdminCsrf, requirePermission } from "../middleware/adminAccess.js";

const actions = {
  restrict: "customers:restrict",
  unrestrict: "customers:restrict",
  suspend: "customers:suspend",
  unsuspend: "customers:suspend",
};

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });

export function registerCustomerModeration(router, access, origin, db) {
  for (const [action, permission] of Object.entries(actions)) {
    router.post(`/:customerId/${action}`, requireAdminOrigin(origin), access,
      requirePermission(permission), requireAdminCsrf, async (req, res) => {
        const { customerId } = req.params;
        if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(customerId)) {
          return fail(res, 400, "INVALID_CUSTOMER_ID", "Invalid customer ID.");
        }
        if (!req.is("application/json")) {
          return fail(res, 415, "INVALID_CONTENT_TYPE", "Use application/json.");
        }
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (Object.keys(req.body ?? {}).length !== 1 ||
            reason.length < 3 || reason.length > 1000 || /[\u0000-\u001f\u007f]/.test(reason)) {
          return fail(res, 400, "INVALID_REASON", "Enter a reason from 3 to 1000 characters.");
        }

        try {
          const { rows: [row] } = await db.query(
            "SELECT public.fixly_admin_moderate_customer($1, $2, $3, $4, $5) AS result",
            [req.admin.staffId, customerId, action, reason, randomUUID()],
          );
          return row.result ? res.json(row.result)
            : fail(res, 404, "CUSTOMER_NOT_FOUND", "Customer not found.");
        } catch (error) {
          if (error?.code === "22023") {
            return fail(res, 400, "INVALID_REASON", "Enter a reason from 3 to 1000 characters.");
          }
          if (error?.code === "P0001" && error.message === "Moderation permission required") {
            return fail(res, 403, "FORBIDDEN", "Access denied.");
          }
          if (error?.code === "42501" || error?.code === "42883") {
            return fail(res, 503, "MODERATION_UNAVAILABLE", "Customer moderation is unavailable.");
          }
          throw error;
        }
      });
  }
}
