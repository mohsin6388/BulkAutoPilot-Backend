require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveParams, resolveHeaderParams, validateMap } = require("../../src/services/campaigns/variables");

const contact = { name: "Amit", phone: "919876543210", customFields: new Map([["city", "Pune"]]) };
test("resolves name / phone / field / static with fallbacks", () => {
  const map = [{ index: 1, source: "name" }, { index: 2, source: "field", value: "city" }, { index: 3, source: "static", value: "SAVE20" }, { index: 4, source: "phone" }];
  assert.deepEqual(resolveParams(map, 4, contact), { params: ["Amit", "Pune", "SAVE20", "+919876543210"], missing: null });
  const noName = { ...contact, name: "" };
  assert.equal(resolveParams([{ index: 1, source: "name" }], 1, noName).missing, 1); // no fallback -> skipped, never sends an empty variable
  assert.deepEqual(resolveParams([{ index: 1, source: "name", fallback: "there" }], 1, noName), { params: ["there"], missing: null });
});
test("header variable uses index 101", () => {
  assert.deepEqual(resolveHeaderParams([{ index: 101, source: "name" }], 1, contact), { headerParams: ["Amit"], missing: null });
  assert.deepEqual(resolveHeaderParams([], 0, contact), { headerParams: [], missing: null });
});
test("validateMap requires every variable", () => {
  assert.throws(() => validateMap([{ index: 1, source: "name" }], 2), /variable \{\{2\}\}/);
  assert.throws(() => validateMap([{ index: 1, source: "static" }], 1), /fixed text/);
  assert.doesNotThrow(() => validateMap([{ index: 1, source: "name" }], 1));
});
