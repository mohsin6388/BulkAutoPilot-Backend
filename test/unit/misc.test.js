require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("../../src/utils/crypto");
const mask = require("../../src/utils/mask");
const time = require("../../src/utils/time");
const optOut = require("../../src/services/whatsapp/optOut");
const lang = require("../../src/services/language/detect");
const guard = require("../../src/services/ai/replyGuard");
const loginLimiter = require("../../src/utils/loginLimiter");
const { limitsFor, resetPlanCache } = require("../../src/config/plans");
const { parseReply, buildTurns } = require("../../src/services/ai/conversationEngine");
const { can } = require("../../src/middlewares/roleGuard");

test("encryption round trip, tamper and wrong-key safety", () => {
  const enc = crypto.encrypt("EAAB-secret-token");
  assert.notEqual(enc, "EAAB-secret-token");
  assert.equal(crypto.decrypt(enc), "EAAB-secret-token");
  assert.equal(crypto.decrypt(enc.slice(0, -2) + "00"), null);
  assert.equal(crypto.decrypt("plain-text"), null);
});
test("masking: phones, secrets and nested objects", () => {
  assert.equal(mask.maskPhone("919876543210"), "+91******3210");
  const r = mask.redact({ accessToken: "EAAxxx", phone: "919876543210", nested: { password: "p", pin: "123456", errorCode: 131026 }, ok: 1 });
  assert.equal(r.accessToken, "[REDACTED]");
  assert.equal(r.phone, "+91******3210");
  assert.equal(r.nested.password, "[REDACTED]");
  assert.equal(r.nested.errorCode, 131026);
  assert.ok(!/EAA[A-Za-z0-9]{20,}/.test(mask.scrubText("token EAAB1234567890123456789012345 here")));
});
test("send window and timezone-safe scheduling", () => {
  const d = new Date("2026-03-01T04:00:00Z"); // 09:30 in Kolkata
  assert.equal(time.inWindow(d, "Asia/Kolkata", "09:00", "20:00"), true);
  assert.equal(time.inWindow(new Date("2026-03-01T17:00:00Z"), "Asia/Kolkata", "09:00", "20:00"), false); // 22:30 IST
  assert.equal(time.inWindow(new Date("2026-03-01T23:30:00Z"), "UTC", "22:00", "06:00"), true); // window across midnight
  assert.equal(time.zonedToUtc("2026-03-01T09:30", "Asia/Kolkata").toISOString(), "2026-03-01T04:00:00.000Z");
  const next = time.nextWindowStart(new Date("2026-03-01T17:00:00Z"), "Asia/Kolkata", "09:00", "20:00");
  assert.equal(time.minutesOfDay(next, "Asia/Kolkata"), 9 * 60);
});
test("opt-out keywords are exact-ish, not substring matches", () => {
  for (const t of ["STOP", "Stop!", "unsubscribe", "Opt out", "stop messaging me", "unsubscribe me please"]) assert.equal(optOut.detectKeyword(t), "stop", t);
  for (const t of ["please don't stop the offer", "I want to stop by tomorrow to see the shop", "hello"]) assert.equal(optOut.detectKeyword(t), null, t);
  assert.equal(optOut.detectKeyword("START"), "start");
});
test("language detection and lock (needs two consistent messages to switch)", () => {
  assert.equal(lang.detect("नमस्ते मुझे जानकारी चाहिए").code, "hi");
  assert.equal(lang.detect("Mujhe price batao bhai").code, "hinglish");
  let s = lang.decide({}, "What is the price of this please?");
  assert.equal(s.code, "en"); assert.equal(s.locked, true);
  s = lang.decide(s, "hola quiero saber cuanto cuesta");
  assert.equal(s.code, "en"); assert.equal(s.pendingSwitch, "es");
  s = lang.decide(s, "gracias, quiero comprar para mi");
  assert.equal(s.code, "es");
  s = lang.decide(s, "ok");
  assert.equal(s.code, "es"); // short message does not change the lock
});
test("reply guard stops bot loops, floods and auto-replies", () => {
  const now = new Date();
  assert.equal(guard.check([{ text: "Hello", createdAt: now }]).ok, true);
  assert.equal(guard.check([{ text: "This is an automated reply", createdAt: now }]).pause, true);
  assert.equal(guard.check(Array.from({ length: 5 }, () => ({ text: "same text", createdAt: now }))).reason, "repeated_message_loop");
  assert.equal(guard.check(Array.from({ length: 11 }, (_, i) => ({ text: "m" + i, createdAt: now }))).reason, "flood");
});
test("login limiter locks after 10 failures", () => {
  loginLimiter._reset();
  for (let i = 0; i < 10; i++) loginLimiter.fail("a@b.com", "1.1.1.1");
  assert.ok(loginLimiter.isLocked("a@b.com", "1.1.1.1") > 0);
  assert.equal(loginLimiter.isLocked("other@b.com", "1.1.1.1"), 0);
});
test("plan limits come from env and support 'unlimited'", () => {
  process.env.TRIAL_MAX_CONTACTS = "7"; process.env.STARTER_MAX_BULK_MESSAGES = "unlimited"; resetPlanCache();
  assert.equal(limitsFor({ plan: "trial" }).contacts, 7);
  assert.equal(limitsFor({ plan: "starter" }).bulkMessages, null);
  assert.equal(limitsFor({ plan: "trial", limitOverrides: { contacts: 3 } }).contacts, 3);
  delete process.env.TRIAL_MAX_CONTACTS; delete process.env.STARTER_MAX_BULK_MESSAGES; resetPlanCache();
});
test("AI reply parsing strips markers/markdown; unanswered inbound messages merge into one turn", () => {
  const r = parseReply("Sure! **Price** is 10 [INTERESTED] [HANDOFF]");
  assert.equal(r.text, "Sure! Price is 10"); assert.equal(r.interested, true); assert.equal(r.handoff, true);
  const turns = buildTurns([{ direction: "inbound", text: "hi" }, { direction: "inbound", text: "price?" }, { direction: "outbound", text: "Hello" }, { direction: "inbound", type: "image" }]);
  assert.equal(turns.length, 3); assert.equal(turns[0].content, "hi\nprice?");
});
test("role matrix: members cannot manage team / disconnect, owners can do everything", () => {
  assert.equal(can("owner", "anything.at.all"), true);
  assert.equal(can("member", "campaigns.write"), true);
  assert.equal(can("member", "team.manage"), false);
});
