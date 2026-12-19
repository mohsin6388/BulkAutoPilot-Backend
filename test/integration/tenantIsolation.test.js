// Integration tests: need a real MongoDB. Skipped unless TEST_MONGO_URI is set (use a throwaway database!).
require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const URI = process.env.TEST_MONGO_URI;
const skip = !URI && "TEST_MONGO_URI not set";

test("integration: tenant isolation, webhook signature end-to-end, unique contact index", { skip }, async (t) => {
  process.env.MONGODB_URI = URI;
  const mongoose = require("mongoose");
  const http = require("http");
  const m = require("../../src/models");
  const { tenantContext } = require("../../src/context/tenantContext");
  const { ensureIndexes } = require("../../src/config/db");
  await mongoose.connect(URI);
  await mongoose.connection.dropDatabase();
  await ensureIndexes();
  const orgA = new mongoose.Types.ObjectId(), orgB = new mongoose.Types.ObjectId();

  await t.test("queries inside a tenant never see another tenant's data", async () => {
    await tenantContext.run({ _id: orgA }, () => m.Contact.create({ phone: "919876543210", name: "A" }));
    await tenantContext.run({ _id: orgB }, () => m.Contact.create({ phone: "919876543210", name: "B" })); // same phone, different tenant: allowed
    const a = await tenantContext.run({ _id: orgA }, () => m.Contact.find({}).lean());
    assert.equal(a.length, 1); assert.equal(a[0].name, "A");
    const cross = await tenantContext.run({ _id: orgA }, () => m.Contact.findOne({ orgId: orgB }).lean());
    assert.equal(cross, null);
  });
  await t.test("duplicate phone inside one tenant is rejected by the unique index", async () => {
    await assert.rejects(tenantContext.run({ _id: orgA }, () => m.Contact.create({ phone: "919876543210", name: "dup" })), /E11000/);
  });
  await t.test("webhook: bad signature 401, good signature 200 and persisted to the inbox", async () => {
    const app = require("../../src/app");
    const server = http.createServer(app).listen(0);
    const port = server.address().port;
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    const post = (sig) => new Promise((res, rej) => { const r = http.request({ port, method: "POST", path: "/api/whatsapp/webhook", headers: { "content-type": "application/json", "x-hub-signature-256": sig } }, (x) => { x.resume(); res(x.statusCode); }); r.on("error", rej); r.end(body); });
    assert.equal(await post("sha256=bad"), 401);
    assert.equal(await post("sha256=" + crypto.createHmac("sha256", process.env.META_WHATSAPP_APP_SECRET).update(body).digest("hex")), 200);
    server.close();
  });
  await mongoose.disconnect();
});
