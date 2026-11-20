import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { submitProviderBid } from "../src/services/providerBidService.js";

const input = { price: "2500.00", note: "I can inspect the leaking pipe." };
const submit = (overrides, args = {}) => submitProviderBid({
  userId: "provider", requestId: randomUUID(), input: { ...input, ...overrides }, ...args,
});

test("submission requires a provider identity and a valid request UUID", async () => {
  await assert.rejects(submit({}, { userId: null }), { status: 401 });
  await assert.rejects(submit({}, { requestId: "invalid" }), { status: 400 });
});

test("rejects missing, nonpositive, noncanonical and out-of-range monetary values", async () => {
  for (const price of [
    undefined, null, 5, NaN, Infinity, "NaN", "Infinity", "0", "0.00", "-1", "+1",
    "1e3", "x", "1.001", " 1", "1\n", "9".repeat(36), "1,000",
  ]) {
    await assert.rejects(submit({ price }), { status: 400 }, String(price));
  }
});

test("rejects invalid proposal and ETA data and all server-owned fields", async () => {
  for (const note of [undefined, null, 1, [], "  ", "x".repeat(1001), "A\u0000B"]) {
    await assert.rejects(submit({ note }), { status: 400 });
  }
  for (const etaMinutes of [null, "30", 0, -1, 1.5, 2147483648]) {
    await assert.rejects(submit({ etaMinutes }), { status: 400 });
  }
  for (const field of ["id", "providerId", "customerId", "requestId", "status", "createdAt", "accepted", "jobId", "currency"]) {
    await assert.rejects(submit({ [field]: "override" }), { status: 400 });
  }
  for (const malformed of [null, [], "quote"]) {
    await assert.rejects(submit({}, { input: malformed }), { status: 400 });
  }
});

test("blocks pre-booking contact details and off-platform instructions in proposals", async () => {
  for (const note of [
    "Call 0301 234 5678.", "Use tech@example.invalid.", "Message me on WhatsApp.",
    "Please call me.", "Go to https://wa.me/example", "Contact me via https://example.invalid/contact",
    "zero three zero one two three four five six seven eight",
  ]) {
    await assert.rejects(submit({ note }), { status: 400, message: /cannot be shared before booking/ });
  }
});
