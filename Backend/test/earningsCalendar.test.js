import test from "node:test";
import assert from "node:assert/strict";
import { earningsDayStart, earningsMonth } from "../src/services/earningsCalendar.js";

test("Karachi midnight and inclusive date bounds cross UTC dates", () => {
  const start = earningsDayStart("2026-12-01").getTime();
  const end = earningsDayStart("2026-12-02").getTime();
  assert.equal(new Date(start).toISOString(), "2026-11-30T19:00:00.000Z");
  for (const [instant, included] of [
    ["2026-11-30T18:59:59.999Z", false],
    ["2026-11-30T19:00:00.000Z", true],
    ["2026-12-01T18:59:59.999Z", true],
    ["2026-12-01T19:00:00.000Z", false],
  ]) {
    const value = Date.parse(instant);
    assert.equal(value >= start && value < end, included);
  }
});

test("Karachi settlement month changes at local midnight including year rollover", () => {
  for (const [instant, month] of [
    ["2026-11-30T18:59:59.999Z", "2026-11"],
    ["2026-11-30T19:00:00.000Z", "2026-12"],
    ["2026-12-31T18:59:59.999Z", "2026-12"],
    ["2026-12-31T19:00:00.000Z", "2027-01"],
  ]) assert.equal(earningsMonth(new Date(instant)), month);
});
