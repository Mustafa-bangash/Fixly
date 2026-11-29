import { rateLimit } from "express-rate-limit";
import { getLocationSnapshot, recordLocation, setLocationSharing } from "../services/liveLocationService.js";
import { getBookingRoadRoute } from "../services/bookingRouting.js";

export const locationRateLimit = rateLimit({
  windowMs: 60_000, limit: 100, standardHeaders: "draft-8", legacyHeaders: false,
  keyGenerator: req => req.user.id,
  skip: req => req.method === "PUT" && req.body?.enabled === false,
  message: { message: "Too many location requests. Try again shortly." },
});

function endpoint(operation, write = false) {
  return async (req, res) => {
    if (Object.keys(req.query).length || (write && (!req.is("application/json") ||
        !req.body || Buffer.byteLength(JSON.stringify(req.body)) > 1024))) {
      return res.status(400).json({ message: "Invalid location request" });
    }
    try {
      const result = await operation({ ...req.user, ...req.authSession }, req.params.bookingId, req.body);
      if (result.changed) {
        void req.app.locals.publishBookingLocation?.(req.params.bookingId)?.catch(() => {});
      }
      return res.json(result);
    } catch (error) {
      return res.status(error.status ?? 500).json({ message: error.status ? error.message : "Live tracking is unavailable" });
    }
  };
}
export const getLocation = endpoint(getLocationSnapshot);
export const consentLocation = endpoint(setLocationSharing, true);
export const postLocation = endpoint(recordLocation, true);
export const getRoadRoute = endpoint(getBookingRoadRoute);
