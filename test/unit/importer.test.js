require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseSheet } = require("../../src/utils/sheetParser");
const { suggestMapping, rowToContact } = require("../../src/services/contacts/importService");
const { makeXlsx } = require("../helpers/makeXlsx");

test("CSV: header detection, phone/name/tags mapping, custom fields, scientific notation", () => {
  const csv = Buffer.from("\uFEFFName,Mobile Number,City,Tags\nAmit,98765 43210,Pune,vip;new\nBob,12,Delhi,\nCara,9.19876543211E+11,Goa,\n");
  const { headers, rows } = parseSheet(csv, "csv", 1000);
  assert.deepEqual(headers, ["Name", "Mobile Number", "City", "Tags"]);
  const map = suggestMapping(headers, rows, "IN");
  assert.equal(map.phone, "Mobile Number");
  assert.equal(map.name, "Name");
  assert.equal(map.tags, "Tags");
  assert.equal(map.custom.city, "City");
  assert.equal(rowToContact(rows[0], headers, map, "IN").phone, "919876543210");
  assert.deepEqual(rowToContact(rows[0], headers, map, "IN").tags, ["vip", "new"]);
  assert.equal(rowToContact(rows[1], headers, map, "IN").phone, null); // "12" is invalid
  assert.equal(rowToContact(rows[2], headers, map, "IN").phone, "919876543211");
});
test("phone column is sniffed when the header is unusual", () => {
  const csv = Buffer.from("Customer,Reach me\nA,9876543210\nB,9123456780\nC,9988776655\n");
  const { headers, rows } = parseSheet(csv, "csv", 100);
  assert.equal(suggestMapping(headers, rows, "IN").phone, "Reach me");
});
test("XLSX: reads shared strings, numeric cells and entities", () => {
  const xlsx = makeXlsx([["Name", "Phone", "City"], ["Amit & Co", 919876543210, "Pune"], ["Bob", "+971 50 123 4567", "Dubai"]]);
  const { headers, rows } = parseSheet(xlsx, "xlsx", 100);
  assert.deepEqual(headers, ["Name", "Phone", "City"]);
  assert.equal(rows[0][0], "Amit & Co");
  assert.equal(rows[0][1], "919876543210");
  assert.equal(rows[1][1], "+971 50 123 4567");
});
test("limits: too many rows and empty files are refused with friendly errors", () => {
  const big = Buffer.from("phone\n" + Array.from({ length: 50 }, (_, i) => `98765432${String(10 + i)}`).join("\n"));
  assert.throws(() => parseSheet(big, "csv", 10), /more than 10 rows/);
  assert.throws(() => parseSheet(Buffer.from("phone\n"), "csv", 10), /at least one data row/);
  assert.throws(() => parseSheet(Buffer.from("not a zip"), "xlsx", 10));
});
