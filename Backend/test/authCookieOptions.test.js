import assert from "node:assert/strict";
import test from "node:test";
import { authCookieOptions } from "../src/utils/cookieOptions.js";

test("auth cookies keep normal development settings and are Secure for opt-in HTTPS or production", t => {
  const keys = ["NODE_ENV", "AUTH_COOKIE_SECURE"];
  const previous = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (previous[index] === undefined) delete process.env[key];
    else process.env[key] = previous[index];
  }));

  process.env.NODE_ENV = "development";
  delete process.env.AUTH_COOKIE_SECURE;
  const options = { httpOnly: true, sameSite: "lax", path: "/" };
  assert.deepEqual(authCookieOptions(), { ...options, secure: false });
  process.env.AUTH_COOKIE_SECURE = "true";
  assert.deepEqual(authCookieOptions(), { ...options, secure: true });

  process.env.NODE_ENV = "production";
  process.env.AUTH_COOKIE_SECURE = "false";
  assert.deepEqual(authCookieOptions(), { ...options, secure: true });
});
