import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const opaqueToken = () => randomBytes(32).toString("base64url");
export const digest = (value) => createHash("sha256").update(value).digest("hex");

export function equalText(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createAuthCrypto(key) {
  const macKey = hkdfSync("sha256", key, "", "fixly-admin-mac-v1", 32);
  function keyedDigest(purpose, value) {
    return createHmac("sha256", macKey).update(purpose).update("\0").update(value).digest("hex");
  }

  return {
    csrf: (token) => keyedDigest("admin-csrf", token),
    throttleKey: (value) => keyedDigest("admin-throttle", value),
  };
}
