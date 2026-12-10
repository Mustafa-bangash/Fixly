import { getLocationSnapshot } from "./liveLocationService.js";

const cache = new Map();
const valueIn = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const distance = (a, b) => {
  const radians = degrees => degrees * Math.PI / 180;
  const latitude = radians(b.latitude - a.latitude);
  const longitude = radians(b.longitude - a.longitude);
  const haversine = Math.sin(latitude / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitude / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, haversine)));
};

// A local planar distance is sufficient for detecting deviation from city road geometry.
function offRoute(point, geometry) {
  if (!geometry) return false;
  const longitudeScale = 111_320 * Math.max(0.1, Math.cos(point.latitude * Math.PI / 180));
  const project = ([longitude, latitude]) => [
    (longitude - point.longitude) * longitudeScale,
    (latitude - point.latitude) * 111_320,
  ];
  let previous = project(geometry.coordinates[0]);
  for (let index = 1; index < geometry.coordinates.length; index++) {
    const current = project(geometry.coordinates[index]);
    const dx = current[0] - previous[0];
    const dy = current[1] - previous[1];
    const fraction = Math.max(0, Math.min(1, -(previous[0] * dx + previous[1] * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(previous[0] + fraction * dx, previous[1] + fraction * dy) <= 45) return false;
    previous = current;
  }
  return true;
}

export async function requestRoadRoute(endpoint, origin, destination, fetchRoute = fetch) {
  try {
    const base = new URL(endpoint);
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) return null;
    const pair = [origin, destination].map(point => `${point.longitude},${point.latitude}`).join(";");
    const url = new URL(`${base.pathname.replace(/\/$/, "")}/route/v1/driving/${pair}`, base.origin);
    url.search = new URLSearchParams({ overview: "full", geometries: "geojson", steps: "false", radiuses: "100;100" });
    const response = await fetchRoute(url, { signal: AbortSignal.timeout(3500), redirect: "error" });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 512_000) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const data = JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
    const route = data.code === "Ok" && data.routes?.[0];
    const geometry = route?.geometry;
    if (geometry?.type !== "LineString" || !Array.isArray(geometry.coordinates) ||
        geometry.coordinates.length < 2 || geometry.coordinates.length > 16000 ||
        !geometry.coordinates.every(point => Array.isArray(point) && point.length === 2 &&
          Number.isFinite(point[0]) && Math.abs(point[0]) <= 180 && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90) ||
        !valueIn(route.distance, 5_000_000) || !valueIn(route.duration, 259200)) return null;
    return { geometry: { type: "LineString", coordinates: geometry.coordinates },
      distanceMetres: route.distance, durationSeconds: route.duration };
  } catch {
    return null;
  }
}

export function pruneBookingRoutes(now = Date.now()) {
  for (const [key, entry] of cache) if (now - entry.at >= 35_000) cache.delete(key);
}

export function clearBookingRoute(bookingId) {
  cache.delete(bookingId);
}

export const getBookingRoadRoute = (actor, bookingId) => getRoadRouteFor(actor, bookingId, getLocationSnapshot);

// Same OSRM validation, cache limits and privacy recheck for isolated journey types.
export async function getRoadRouteFor(actor, bookingId, getLocationSnapshot, cacheKey = bookingId) {
  const snapshot = await getLocationSnapshot(actor, bookingId, { rejectAfterArrival: true });
  const endpoint = process.env.BOOKING_OSRM_URL?.trim();
  const provider = snapshot.participants.find(person => person.role === "PROVIDER");
  const origin = provider?.position;
  const destination = snapshot.destination;
  if (!endpoint || !destination || !origin || origin.freshUntil <= Date.now() || origin.accuracy > 100) {
    cache.delete(cacheKey);
    return { route: null };
  }

  const now = Date.now();
  pruneBookingRoutes(now);
  let entry = cache.get(cacheKey);
  const sameDestination = entry && entry.sharingStartedAt === provider.sharingStartedAt && distance(entry.destination, destination) < 1;
  const moved = sameDestination ? distance(entry.origin, origin) : Infinity;
  if (!entry || !sameDestination || (!entry.pending && now - entry.at >= 12_000 &&
      (moved >= 25 || offRoute(origin, entry.route?.geometry)))) {
    if (cache.size >= 256 && !cache.has(cacheKey)) return { route: null };
    entry = { origin, destination, sharingStartedAt: provider.sharingStartedAt, at: now, pending: true };
    cache.set(cacheKey, entry);
    entry.result = requestRoadRoute(endpoint, origin, destination).then(route => {
      entry.pending = false;
      entry.route = route;
      return route;
    });
  }
  const route = await entry.result;
  const latest = await getLocationSnapshot(actor, bookingId, { rejectAfterArrival: true });
  if (!route || cache.get(cacheKey) !== entry) return { route: null };
  const currentProvider = latest.participants.find(person => person.role === "PROVIDER");
  const current = currentProvider?.position;
  if (!current || currentProvider.sharingStartedAt !== entry.sharingStartedAt || current.freshUntil <= Date.now() || current.accuracy > 100 ||
      distance(entry.origin, current) > 120 || !latest.destination || distance(entry.destination, latest.destination) >= 1) {
    return { route: null };
  }
  return { route: { ...route, calculatedAt: entry.at, originCapturedAt: entry.origin.capturedAt } };
}
