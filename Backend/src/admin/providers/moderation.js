import { parsePage } from "../customers/pagination.js";
import { digest } from "../auth/crypto.js";
import { requirePermission } from "../middleware/adminAccess.js";
import { isProviderUuid, validateHistoryPage, validateIds } from "./validation.js";

const actionPermissions = {
  restrict: "providers:restrict", unrestrict: "providers:restrict",
  suspend: "providers:suspend", unsuspend: "providers:suspend",
  deactivate: "providers:deactivate", reinstate: "providers:deactivate",
};

const failures = {
  "22023": [400, "INVALID_INPUT", "Enter valid moderation fields."],
  FA401: [401, "SESSION_REQUIRED", "Sign in required."],
  FA403: [403, "FORBIDDEN", "Access denied."],
  FA409: [409, "COMMAND_CONFLICT", "This command ID is already in use."],
  FA410: [409, "STALE_REVISION", "The provider changed. Refresh and try again."],
  FA411: [409, "ILLEGAL_TRANSITION", "This action is unavailable for the current state."],
  FA413: [409, "OVERRIDE_REQUIRES_BOOKINGS", "Emergency action requires active bookings."],
  FA414: [409, "OVERRIDE_DISABLED", "Emergency action is disabled."],
  FA415: [409, "INCONSISTENT_BOOKING", "A booking requires operational review."],
  FA412: [409, "ACTIVE_BOOKINGS", "The provider has active bookings."],
};

function reply(res, [status, code, message]) {
  return res.status(status).json({ error: { code, message } });
}

function cleanReason(value) {
  if (typeof value !== "string" || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)) return null;
  const trimmed = value.trim();
  const length = [...trimmed].length;
  return length >= 3 && length <= 1000 ? trimmed : null;
}

export function registerProviderModeration(router, { db, cookieName, access, write }) {
  const base = "/:providerId/moderation";
  const read = [...access, requirePermission("providers:moderation:read"), validateIds];

  function execute(operation) {
    return async (req, res) => {
      let reason = null, overrideReason = null, revision = null, commandId = null;
      let emergencyOverride = false;
      if (Object.hasOwn(actionPermissions, operation)) {
        if (!req.is("application/json") || !req.body || Array.isArray(req.body) ||
            Object.keys(req.query).length || Object.keys(req.body).some(key =>
              !["reason", "emergencyOverride", "overrideReason", "expectedRevision", "commandId"].includes(key))) {
          return reply(res, failures["22023"]);
        }
        ({ expectedRevision: revision, commandId } = req.body);
        reason = cleanReason(req.body.reason);
        const hasOverrideFlag = Object.hasOwn(req.body, "emergencyOverride");
        const hasOverrideReason = Object.hasOwn(req.body, "overrideReason");
        emergencyOverride = req.body.emergencyOverride === true;
        if (hasOverrideReason) overrideReason = cleanReason(req.body.overrideReason);
        if (!reason || !isProviderUuid(commandId) || !Number.isInteger(revision) ||
            revision < 0 || revision >= 2147483647 ||
            (hasOverrideFlag && typeof req.body.emergencyOverride !== "boolean") ||
            emergencyOverride !== hasOverrideReason ||
            (emergencyOverride && (!overrideReason || !["suspend", "deactivate"].includes(operation)))) {
          return reply(res, failures["22023"]);
        }
      } else if (operation === "state" && Object.keys(req.query).length) {
        return reply(res, failures["22023"]);
      }

      try {
        const result = await db.transaction(async client => {
          const { rows: [row] } = await client.query(
            "SELECT public.fixly_admin_provider_moderation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS result",
            [digest(req.cookies[cookieName]), req.admin.staffId, req.params.providerId, operation,
              revision, commandId, reason, emergencyOverride, overrideReason, res.locals.page ?? null],
          );
          return row.result;
        });
        if (!result) return reply(res, [404, "PROVIDER_NOT_FOUND", "Provider not found."]);
        return res.json(result);
      } catch (error) {
        return reply(res, failures[error.code] ?? [503, "MODERATION_UNAVAILABLE", "Provider moderation is temporarily unavailable."]);
      }
    };
  }

  router.get("/moderation/emergency-follow-ups", access, requirePermission("providers:moderation:read"),
    async (req, res) => {
      const { page, providerId, bookingId, ...extra } = req.query;
      const pageNumber = parsePage(page);
      if (Object.keys(extra).length || pageNumber === null) {
        return reply(res, [400, "INVALID_PAGE", "Use a page from 1 to 1000."]);
      }
      if ([providerId, bookingId].some(id => id !== undefined && !isProviderUuid(id))) {
        return reply(res, [400, "INVALID_ID", "Use valid provider and booking IDs."]);
      }
      try {
        const { rows: [row] } = await db.query(
          "SELECT public.fixly_admin_emergency_follow_ups($1,$2,$3,$4,$5) AS result",
          [digest(req.cookies[cookieName]), req.admin.staffId, providerId ?? null, bookingId ?? null, pageNumber],
        );
        return res.json(row.result);
      } catch (error) {
        return reply(res, failures[error.code] ?? [503, "MODERATION_UNAVAILABLE", "Provider moderation is temporarily unavailable."]);
      }
    });

  router.get(base, read, execute("state"));
  router.get(base + "/history", read, validateHistoryPage, execute("history"));
  for (const [action, permission] of Object.entries(actionPermissions)) {
    router.post(base + "/" + action, write(permission), execute(action));
  }
}
