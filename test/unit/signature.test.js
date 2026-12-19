require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const verify = require("../../src/middlewares/verifyMetaSignature");
const webhook = require("../../src/controllers/webhookController");

const SECRET = process.env.META_WHATSAPP_APP_SECRET;
const body = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [] }));
const mkRes = () => { const r = { code: null, body: null }; r.sendStatus = (c) => { r.code = c; return r; }; r.status = (c) => { r.code = c; return r; }; r.type = () => r; r.send = (b) => { r.body = b; return r; }; return r; };
const mkReq = (sig, raw = body) => ({ rawBody: raw, ip: "1.1.1.1", get: (h) => (h.toLowerCase() === "x-hub-signature-256" ? sig : undefined) });

test("valid signature over the raw body passes", () => {
  const sig = verify.computeSignature(body, SECRET);
  let called = false;
  verify(mkReq(sig), mkRes(), () => { called = true; });
  assert.equal(called, true);
});
test("tampered body is rejected with 401", () => {
  const sig = verify.computeSignature(body, SECRET);
  const res = mkRes();
  let called = false;
  verify(mkReq(sig, Buffer.from("{}")), res, () => { called = true; });
  assert.equal(called, false);
  assert.equal(res.code, 401);
});
test("missing or wrong-secret signature is rejected", () => {
  for (const sig of [undefined, "sha256=deadbeef", verify.computeSignature(body, "other_secret")]) {
    const res = mkRes();
    verify(mkReq(sig), res, () => assert.fail("must not pass"));
    assert.equal(res.code, 401);
  }
});
test("fails closed when the app secret is not configured", () => {
  const env = require("../../src/config/env");
  const saved = env.meta.appSecret;
  env.meta.appSecret = null;
  const res = mkRes();
  verify(mkReq(verify.computeSignature(body, SECRET)), res, () => assert.fail("must not pass"));
  assert.equal(res.code, 401);
  env.meta.appSecret = saved;
});
test("GET verification: correct token echoes the challenge, wrong token is 403", () => {
  const ok = mkRes();
  webhook.verify({ query: { "hub.mode": "subscribe", "hub.verify_token": process.env.META_WHATSAPP_VERIFY_TOKEN, "hub.challenge": "12345" } }, ok);
  assert.equal(ok.code, 200);
  assert.equal(ok.body, "12345");
  const bad = mkRes();
  webhook.verify({ query: { "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1" } }, bad);
  assert.equal(bad.code, 403);
});
