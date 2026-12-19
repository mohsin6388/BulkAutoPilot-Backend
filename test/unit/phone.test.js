require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizePhone, extractPhones } = require("../../src/utils/phone");

test("normalizes many countries to digits without +", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "919876543210");
  assert.equal(normalizePhone("9876543210", "IN"), "919876543210");
  assert.equal(normalizePhone("00971 50 123 4567"), "971501234567");
  assert.equal(normalizePhone("(415) 555-2671", "US"), "14155552671");
  assert.equal(normalizePhone("+44 7911 123456"), "447911123456");
  assert.equal(normalizePhone("+55 11 91234-5678"), "5511912345678");
});
test("recovers spreadsheet scientific notation and numbers", () => {
  assert.equal(normalizePhone("9.19876543210E+11"), "919876543210");
  assert.equal(normalizePhone(919876543210), "919876543210");
});
test("rejects junk", () => {
  for (const v of ["", "abc", "12", "0000000000", null, undefined]) assert.equal(normalizePhone(v, "IN"), null);
});
test("several numbers in one cell", () => {
  assert.deepEqual(extractPhones("9876543210, 9123456780", "IN"), ["919876543210", "919123456780"]);
});
