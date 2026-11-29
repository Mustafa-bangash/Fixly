import { digest } from "../auth/crypto.js";
import { parsePage } from "../customers/pagination.js";
import { requirePermission } from "../middleware/adminAccess.js";
import { isProviderUuid, validateIds } from "./validation.js";

const TIME_ZONE = "Asia/Karachi";
const DAY = 86_400_000;
const todayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE });
const bidStatuses = ["PENDING", "ACCEPTED", "REJECTED", "WITHDRAWN"];
const jobStatuses = ["CONFIRMED", "IN_PROGRESS", "COMPLETED", "DISPUTED"];
const requestStatuses = ["DRAFT", "OPEN", "BIDDING_CLOSED", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "EXPIRED"];
const statusFilters = {
  summary: {},
  bids: { bidStatus: bidStatuses, requestStatus: requestStatuses },
  jobs: { jobStatus: jobStatuses },
};

function dateValue(value) {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return NaN;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? +date : NaN;
}

export function parseActivityFilters(endpoint, query, now = new Date()) {
  const statuses = statusFilters[endpoint];
  const allowed = ["from", "to", "categoryId", ...Object.keys(statuses)];
  if (endpoint !== "summary") allowed.push("page");
  if (Object.keys(query).some(key => !allowed.includes(key))) return null;

  let { from, to, categoryId } = query;
  if (from === undefined && to === undefined) {
    const parts = Object.fromEntries(todayFormatter.formatToParts(now).map(({ type, value }) => [type, value]));
    const today = dateValue([parts.year, parts.month, parts.day].join("-"));
    from = new Date(today - 29 * DAY).toISOString().slice(0, 10);
    to = new Date(today).toISOString().slice(0, 10);
  }
  const days = (dateValue(to) - dateValue(from)) / DAY + 1;
  if (!(days >= 1 && days <= 365) || (categoryId !== undefined && !isProviderUuid(categoryId))) return null;

  const filters = { from, to, timeZone: TIME_ZONE };
  if (categoryId !== undefined) filters.categoryId = categoryId.toLowerCase();
  for (const [key, values] of Object.entries(statuses)) {
    if (query[key] === undefined) continue;
    if (!values.includes(query[key])) return null;
    filters[key] = query[key];
  }
  if (endpoint !== "summary") {
    const page = parsePage(query.page);
    if (page === null) return null;
    filters.page = page;
  }
  return filters;
}

const dateBasis = {
  submittedBids: "bid.createdAt",
  distinctRequestsBidOn: "bid.createdAt",
  currentBidStatuses: "bid.createdAt",
  confirmedBookings: "job.confirmedAt",
  startedJobs: "job.startedAt",
  recordedCompletions: "job.completedAt",
  currentJobStatuses: "job.confirmedAt",
  currentlyCancelledLinkedRequests: ["bid.createdAt", "job.confirmedAt"],
};

const statusCounts = (statuses, counts) => Object.fromEntries(statuses.map(status => [status, counts?.[status] ?? 0]));


function rawActivityQuery(url) {
  const queryStart = url.indexOf("?");
  const raw = queryStart === -1 ? "" : url.slice(queryStart + 1);
  if (Buffer.byteLength(raw) > 1024) return null;
  const query = Object.create(null);
  if (raw === "") return query;
  const parts = raw.split("&");
  if (parts.length > 6) return null;
  try {
    for (const part of parts) {
      const equals = part.indexOf("=");
      if (equals < 1) return null;
      const key = decodeURIComponent(part.slice(0, equals).replaceAll("+", " "));
      const value = decodeURIComponent(part.slice(equals + 1).replaceAll("+", " "));
      if (!/^[a-zA-Z]+$/.test(key) || /[^\x20-\x7e]/.test(value) || Object.hasOwn(query, key)) return null;
      query[key] = value;
    }
    return query;
  } catch {
    return null;
  }
}

const readSql = "SELECT public.fixly_admin_read_provider_activity($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS result";

function iso(value) {
  if (value === null) return null;
  // PostgreSQL uses era notation and unprefixed years beyond four digits.
  const normalized = value.endsWith(" BC")
    ? value.slice(0, -3).replace(/^\d+(?=-)/, year => {
      const isoYear = 1 - Number(year);
      return (isoYear < 0 ? "-" : "+") + String(Math.abs(isoYear)).padStart(6, "0");
    })
    : value.replace(/^\d{5,}(?=-)/, year => "+" + year.padStart(6, "0"));
  const date = new Date(normalized);
  return Number.isFinite(+date) ? date.toISOString() : value;
}

async function readActivity(db, endpoint, providerId, filters, staffId, sessionDigest) {
  const retryUntil = performance.now() + 4000;
  for (;;) {
    try {
      const result = await db.transaction(async client => {
        await client.query("SET LOCAL synchronous_commit = 'on'");
        const { rows: [{ result }] } = await client.query(readSql, [
          sessionDigest, staffId, providerId, endpoint, filters.from, filters.to, filters.categoryId ?? null,
          filters.page ?? null, filters.bidStatus ?? null, filters.requestStatus ?? null, filters.jobStatus ?? null,
        ]);
        return result;
      });
      if (!result) return null;

      result.interval = { from: iso(result.interval.from), to: iso(result.interval.to) };
      if (endpoint === "summary") {
        const metrics = result.metrics;
        result.metrics = Object.fromEntries(Object.entries(dateBasis).map(([key, basis]) => {
          const statuses = key === "currentBidStatuses" ? bidStatuses : key === "currentJobStatuses" ? jobStatuses : null;
          return [key, statuses ? { dateBasis: basis, counts: statusCounts(statuses, metrics[key]) }
            : { dateBasis: basis, count: metrics[key] }];
        }));
      } else {
        const dates = endpoint === "bids" ? ["submittedAt"] : ["confirmedAt", "startedAt", "completedAt"];
        for (const row of result[endpoint]) {
          for (const key of dates) row[key] = iso(row[key]);
        }
      }
      return result;
    } catch (error) {
      // The role-change trigger takes User before AdminStaff. Release our staff lock
      // before retrying, so the role change can finish.
      if (error.code !== "FA503" || performance.now() >= retryUntil) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

export function addProviderActivityRoutes(router, { access, db, cookieName }) {
  const permission = requirePermission("providers:activity:read");
  for (const endpoint of Object.keys(statusFilters)) {
    const path = "/:providerId/activity/" + endpoint;
    router.head(path, (_req, res) => res.set("Allow", "GET").sendStatus(405));
    router.get(path, access, permission, validateIds, async (req, res, next) => {
      const query = rawActivityQuery(req.originalUrl);
      const filters = query && parseActivityFilters(endpoint, query);
      if (!filters) return res.status(400).json({ error: { code: "INVALID_INPUT", message: "Invalid activity dates, filters or page." } });
      try {
        const result = await readActivity(db, endpoint, req.params.providerId.toLowerCase(), filters,
          req.admin.staffId, digest(req.cookies[cookieName]));
        if (!result) return res.status(404).json({ error: { code: "PROVIDER_NOT_FOUND", message: "Provider not found." } });
        return res.json(result);
      } catch (error) {
        if (error?.code === "FA401") {
          return res.status(401).json({ error: { code: "SESSION_REQUIRED", message: "Sign in required" } });
        }
        if (error?.code === "FA403") {
          return res.status(403).json({ error: { code: "FORBIDDEN", message: "Access denied" } });
        }
        if (["42501", "42P01", "42883", "42703", "FA503"].includes(error?.code)) {
          return res.status(503).json({ error: { code: "PROVIDER_ACTIVITY_UNAVAILABLE", message: "Provider activity is unavailable." } });
        }
        return next(error);
      }
    });
  }
}
