import { AppError } from "../utils/apperror.js";

export const serviceAreas = ["Islamabad", "Rawalpindi"];

export const serviceLocationSelect = {
  serviceArea: true,
  detailedAddress: true,
  landmark: true,
  latitude: true,
  longitude: true,
  locationSource: true,
};

export function validateServiceLocation(input) {
  const { serviceArea, detailedAddress, landmark, locationSource, latitude, longitude } = input ?? {};
  if (typeof serviceArea !== "string" || !serviceArea.trim()) throw new AppError("Service area is required", 400);
  const area = serviceAreas.find(value => value.toLowerCase() === serviceArea.trim().toLowerCase());
  if (!area) throw new AppError("Service area must be Islamabad or Rawalpindi", 400);
  if (typeof detailedAddress !== "string" || !detailedAddress.trim()) throw new AppError("Detailed address is required", 400);
  const address = detailedAddress.trim();
  if (address.length > 500) throw new AppError("Detailed address cannot exceed 500 characters", 400);
  if (landmark != null && (typeof landmark !== "string" || landmark.trim().length > 200)) {
    throw new AppError("Landmark must be text up to 200 characters", 400);
  }

  // Older clients submit a manual address without a locationSource.
  const source = locationSource === undefined ? "MANUAL" : locationSource;
  if (!["MANUAL", "MAP_PIN", "GPS"].includes(source)) throw new AppError("Invalid location source", 400);
  if (source === "MANUAL" ? latitude != null || longitude != null
    : !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new AppError("Provide a valid coordinate pair for a map or GPS location, or use a manual address", 400);
  }
  return {
    serviceArea: area, detailedAddress: address, landmark: landmark?.trim() || null,
    latitude: latitude ?? null, longitude: longitude ?? null, locationSource: source,
  };
}
