import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import { createAdminApp } from "../app.js";

const origin = "http://127.0.0.1:5174";
const cookie = "fixly_admin_session=fixture";
const csrf = "catalog-csrf";

async function serve(t, options) {
  const app = express();
  app.use(cookieParser());
  app.use("/api/admin", createAdminApp({ origin, ...options }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  return (path, method = "GET", body, headers = {}) => fetch(
    `http://127.0.0.1:${server.address().port}/api/admin${path}`,
    {
      method,
      headers: { Cookie: cookie, Origin: origin, "X-CSRF-Token": csrf, "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
}

test("catalog requires a session, panel access, action permission and verified writes", async (t) => {
  let permissions = ["admin:access"];
  const calls = [];
  const request = await serve(t, {
    auth: { session: async (token) => token === "fixture" ? { role: "ADMIN", permissions, csrfToken: csrf } : null },
    catalogDb: { query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ result: params[4] === true || params[3] === null && params[1] === false ? [] : {} }] };
    } },
  });
  const path = "/categories";
  assert.equal((await request(path, "GET", undefined, { Cookie: "" })).status, 401);
  permissions = ["categories:read"];
  assert.equal((await request(path)).status, 403);

  for (const [action, method, suffix, body, success] of [
    ["read", "GET", "", undefined, 200],
    ["audit:read", "GET", "/cat/audit", undefined, 200],
    ["create", "POST", "", { name: "Paint" }, 201],
    ["update", "PATCH", "/cat", { revision: 1, description: null }, 200],
    ["disable", "PATCH", "/cat/disable", { revision: 1, reason: "Retire" }, 200],
    ["enable", "PATCH", "/cat/enable", { revision: 2, reason: "Return" }, 200],
    ["archive", "PATCH", "/cat/archive", { revision: 2, reason: "Retire" }, 200],
  ]) {
    permissions = ["admin:access"];
    const count = calls.length;
    assert.equal((await request(path + suffix, method, body)).status, 403);
    permissions.push("categories:" + action);
    if (method !== "GET") {
      assert.equal((await request(path + suffix, method, body, { Origin: "" })).status, 403);
      assert.equal((await request(path + suffix, method, body, { Origin: "https://other.example" })).status, 403);
      assert.equal((await request(path + suffix, method, body, { "X-CSRF-Token": "wrong" })).status, 403);
    }
    assert.equal(calls.length, count);
    assert.equal((await request(path + suffix, method, body)).status, success);
    assert.equal(calls.at(-1).params[0], "fixture");
  }

  permissions = ["admin:access", "categories:read", "categories:create", "categories:update", "categories:disable"];
  const count = calls.length;
  for (const [method, suffix, body] of [
    ["GET", "?page=0"], ["GET", "?page=1&page=2"], ["GET", "?status=DELETED"], ["GET", "?extra=true"],
    ["GET", "/bad%20id"], ["POST", "", { name: " ", description: null }],
    ["POST", "", { name: "Paint", description: 12 }], ["POST", "", { name: "Paint", actor: "forged" }],
    ["PATCH", "/cat", { revision: "1", name: "Paint" }],
    ["PATCH", "/cat/subcategories/child", { revision: 1, categoryId: "other" }],
    ["PATCH", "/cat/disable", { revision: 1, reason: " " }],
  ]) assert.equal((await request(path + suffix, method, body)).status, 400);
  assert.equal(calls.length, count);
  assert.equal((await request(path + "/cat", "DELETE")).status, 404);
});

test("missing catalog provisioning stays isolated from Admin health", async (t) => {
  const request = await serve(t, {
    auth: { session: async () => ({ role: "ADMIN", permissions: ["admin:access", "categories:read"] }) },
  });
  assert.equal((await request("/categories")).status, 503);
  assert.equal((await request("/health")).status, 200);
});
