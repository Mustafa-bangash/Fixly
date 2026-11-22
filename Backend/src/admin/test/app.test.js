import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../../createApp.js";

const origin = "https://admin.example.test";
const marketplace = "https://market.example.test";

async function startApp(t, admin = { origin }) {
  const app = createApp({ clientOrigin: marketplace, admin });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("one Express listener serves Admin health and marketplace auth with separate CORS policies", async (t) => {
  const url = await startApp(t);
  const health = await fetch(url + "/api/admin/health", { headers: { Origin: origin } });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal(health.headers.get("access-control-allow-origin"), origin);
  assert.equal(health.headers.get("x-powered-by"), null);
  assert.deepEqual(await health.json(), { status: "ok" });

  const me = await fetch(url + "/api/auth/me", { headers: { Origin: marketplace } });
  assert.equal(me.status, 401);
  assert.equal(me.headers.get("access-control-allow-origin"), marketplace);
  assert.deepEqual(await me.json(), { message: "Authentication required" });

  const provider = await fetch(url + "/api/provider/requests", { headers: { Origin: marketplace } });
  assert.equal(provider.status, 401);

  const adminOnMarketplace = await fetch(url + "/api/auth/me", { headers: { Origin: origin } });
  assert.notEqual(adminOnMarketplace.headers.get("access-control-allow-origin"), origin);
});

test("Admin CORS permits only the configured origin and supports credentialed, same-site preflight", async (t) => {
  const auth = { session: async () => null };
  const url = await startApp(t, { origin, auth });
  const path = url + "/api/admin/auth/logout";
  const preflight = (source, site) => fetch(path, {
    method: "OPTIONS",
    headers: {
      Origin: source,
      "Sec-Fetch-Site": site,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "x-csrf-token, content-type",
    },
  });
  const allowed = await preflight(origin, "same-site");
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), origin);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");
  assert.match(allowed.headers.get("access-control-allow-headers"), /X-CSRF-Token/i);

  for (const [source, site] of [[marketplace, "same-site"], [origin, "cross-site"]]) {
    const denied = await preflight(source, site);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
  }
});

test("unconfigured Admin sign-in is closed and Admin JSON and errors remain scoped", async (t) => {
  const url = await startApp(t);
  const login = await fetch(url + "/api/admin/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(login.status, 404);
  assert.deepEqual(await login.json(), { error: { code: "NOT_FOUND", message: "Route not found" } });

  const invalid = await fetch(url + "/api/admin/health", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"private-test-input":',
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {
    error: { code: "INVALID_JSON", message: "Request body must be valid JSON" },
  });

  const oversized = await fetch(url + "/api/admin/health", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "a".repeat(17_000) }),
  });
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), {
    error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" },
  });
});
