require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { sendError, connectError } = require("../../src/utils/metaErrors");

const meta = (code, message = "x", status = 400) => ({ response: { status, data: { error: { code, message } } } });
test("send errors map to queue behaviours", () => {
  assert.equal(sendError(meta(131026)).kind, "fail_fast");
  assert.equal(sendError(meta(131047)).kind, "fail_fast");
  assert.equal(sendError(meta(131042)).kind, "fatal_pause");
  assert.equal(sendError(meta(130429)).kind, "rate_limit");
  assert.equal(sendError(meta(131049)).kind, "fail_fast");
  assert.equal(sendError(meta(131050)).optOut, true);
  const t = sendError(meta(190, "expired"));
  assert.equal(t.kind, "fatal_pause");
  assert.equal(t.reconnect, true);
  assert.equal(sendError(meta(0, "boom", 500)).kind, "retry");
  assert.equal(sendError(meta(0, "slow down", 429)).kind, "rate_limit");
});
test("network failures: timeouts are 'uncertain' (never auto-resent), DNS failures are safe to retry", () => {
  assert.equal(sendError({ code: "ETIMEDOUT", message: "timeout" }).uncertain, true);
  assert.equal(sendError({ code: "ECONNRESET", message: "reset" }).uncertain, true);
  assert.equal(sendError({ code: "ENOTFOUND", message: "dns" }).uncertain, false);
});
test("connect errors are friendly and flag reconnects", () => {
  assert.equal(connectError(meta(190)).reconnect, true);
  assert.match(connectError(meta(133005)).message, /PIN/);
  assert.match(connectError(meta(2388001)).message, /authorization code/);
});
