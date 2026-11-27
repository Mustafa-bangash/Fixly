import { AppError } from "../utils/apperror.js";

export function providerAccessDenied(account) {
  return account?.role === "PROVIDER" &&
    ["SUSPENDED", "DEACTIVATED"].includes(account.providerModerationState);
}

export async function lockProviderAccess(tx, providerId, tokenVersion, { update = false, allowHard = false, expiresAt } = {}) {
  const [{ state }] = await tx.$queryRaw`
    SELECT public.fixly_lock_provider_marketplace(${providerId}, ${tokenVersion ?? null}::integer, ${update})::text AS state
  `;
  if (expiresAt !== undefined && expiresAt <= Date.now()) {
    throw new AppError("Authentication required", 401);
  }
  if (!state || (!allowHard && state !== "ACTIVE" && state !== "RESTRICTED")) {
    throw new AppError("Provider access is unavailable", 403);
  }
  return state;
}
