import assert from "node:assert/strict";
import test from "node:test";
import { SERVICE_CATEGORIES, categorySeedTarget } from "../prisma/seedCategories.js";

test("seed contains the eight canonical names", () => {
  assert.deepEqual(SERVICE_CATEGORIES.map(({ name }) => name), [
    "Plumbing", "Electrician", "Carpenter", "Painter", "Sofa Cleaning",
    "Washroom Cleaning", "Deep House Cleaning", "Water Tank Cleaning",
  ]);
});

test("target guard permits only the confirmed local development target", () => {
  assert.equal(categorySeedTarget("postgresql://localhost/fixly_db", "development").database, "fixly_db");
  for (const [url, environment] of [
    ["postgresql://remote.example/fixly_db", "development"],
    ["postgresql://localhost/production", "development"],
    ["postgresql://localhost/fixly_db", "production"],
    ["postgresql://localhost/fixly_db", "staging"],
    ["postgresql://localhost:5433/fixly_db", undefined],
  ]) assert.throws(() => categorySeedTarget(url, environment));
});
