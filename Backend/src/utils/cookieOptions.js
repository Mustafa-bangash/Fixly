export const AUTH_COOKIE_NAME = "fixly_token";

export function authCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || process.env.AUTH_COOKIE_SECURE === "true",
    sameSite: "lax",
    path: "/",
  };
}