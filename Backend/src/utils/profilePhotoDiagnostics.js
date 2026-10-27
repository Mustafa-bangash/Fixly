// Never log raw provider/Prisma errors: they may contain credentials or queries.
export function logProfilePhotoFailure(operation, error, context = {}) {
  const cause = error?.error || error;
  const message = typeof cause?.message === "string" ? cause.message : "";
  const code = typeof cause?.code === "string" && /^(?:P[0-9]{4}|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)$/.test(cause.code)
    ? cause.code : undefined;
  const category = /must supply|missing.*(?:key|secret|cloud)/i.test(message) ? "configuration"
    : /signature|api.?key|authentication|unauthorized/i.test(message) ? "authentication"
    : /invalid upload result/i.test(message) ? "unexpected_upload_response"
    : /deletion not confirmed/i.test(message) ? "deletion_not_confirmed"
    : code?.startsWith("P") ? "database"
    : code ? "network" : "unexpected";
  console.error("Profile photo operation failed", {
    operation, category, code,
    httpCode: Number.isInteger(cause?.http_code) ? cause.http_code : undefined,
    ...context,
  });
}
