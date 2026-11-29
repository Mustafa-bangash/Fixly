export function journeyPreviewEnabled() {
  return process.env.NODE_ENV === "development" && process.env.JOB_JOURNEY_PREVIEW_ENABLED === "true";
}
