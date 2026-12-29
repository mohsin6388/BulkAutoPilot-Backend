require("./helpers/env");
const test = require("node:test");
const assert = require("node:assert");
const { subscriptionState, assertWritable } = require("../src/services/org/planService");
const { isAppOwner } = require("../src/middlewares/appOwner");

const expired = { plan: "trial", trialEndsAt: new Date(0), status: "active" };

test("lifetime access removes expiry; without it the old rule applies", () => {
  assert.throws(() => assertWritable(expired));
  assert.doesNotThrow(() => assertWritable({ ...expired, lifetimeFreeAccess: true }));
  assert.equal(subscriptionState(expired).state, "trial_expired");
  assert.throws(() => assertWritable({ ...expired, lifetimeFreeAccess: true, status: "suspended" }));
});

test("only the verified owner email is the app owner", () => {
  assert.ok(isAppOwner({ email: "mosn0078600@gmail.com", emailVerified: true }));
  assert.ok(!isAppOwner({ email: "mosn0078600@gmail.com", emailVerified: false }));
  assert.ok(!isAppOwner({ email: "other@gmail.com", emailVerified: true }));
});

test("billing and owner endpoints over HTTP (database models stubbed)", async (t) => {
  const mongoose = require("mongoose");
  const { User, Organization, AuditLog } = require("../src/models");
  const { signAccess } = require("../src/utils/tokens");
  const id = () => new mongoose.Types.ObjectId();
  const orgs = new Map(), users = new Map(), audit = [];
  const query = (v) => ({ select: () => query(v), lean: () => query(v), session: () => query(v), setOptions: () => query(v), then: (a, b) => Promise.resolve(v).then(a, b) });
  const make = (email, lifetime = false) => {
    const org = { _id: id(), plan: "trial", status: "active", trialEndsAt: new Date(Date.now() + 86400000), lifetimeFreeAccess: lifetime, usage: {}, counters: {} };
    const user = { _id: id(), orgId: org._id, email, name: "n", role: "owner", isActive: true, emailVerified: true, tokenVersion: 0, lifetimeFreeAccess: false };
    orgs.set(String(org._id), org);
    users.set(String(user._id), user);
    return { org, user };
  };
  const owner = make("mosn0078600@gmail.com"), free = make("free@x.com", true), paid = make("paid@x.com");

  t.mock.method(User, "findById", (i) => query(users.get(String(i))));
  t.mock.method(User, "findOne", (f) => query([...users.values()].find((u) => u.email === f.email)));
  t.mock.method(Organization, "findById", (i) => query(orgs.get(String(i))));
  const update = (store) => async (f, u) => {
    const doc = store.get(String(f._id));
    if (doc) Object.assign(doc, u.$set);
    return { matchedCount: doc ? 1 : 0 };
  };
  t.mock.method(User, "updateOne", update(users));
  t.mock.method(Organization, "updateOne", update(orgs));
  t.mock.method(AuditLog, "create", async (docs) => { audit.push(...docs); });
  t.mock.method(mongoose, "startSession", async () => ({ withTransaction: (fn) => fn(), endSession: async () => {} }));

  const server = require("../src/app")().listen(0);
  t.after(() => server.close());
  const call = async (who, method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${signAccess(who.user)}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  };
  const checkout = { plan: "starter", months: 1 };
  const verify = { orderId: "order_12345", paymentId: "pay_12345", signature: "0123456789abcdef" };

  assert.equal((await call(free, "GET", "/billing/plans")).status, 200);
  for (const [path, body] of [["/billing/checkout", checkout], ["/billing/verify", verify]]) {
    assert.equal((await call(free, "POST", path, body)).code, "LIFETIME_ACCESS");
    assert.notEqual((await call(paid, "POST", path, body)).code, "LIFETIME_ACCESS");
  }
  assert.equal((await call(paid, "GET", "/billing/plans")).status, 200);

  const url = "/owner/lifetime-access";
  assert.equal((await call(paid, "GET", `${url}?email=free@x.com`)).code, "NOT_APP_OWNER");
  assert.equal((await call(paid, "PUT", url, { email: "paid@x.com", enabled: true })).code, "NOT_APP_OWNER");

  // the User copy says false, the Organization says true: the Organization wins
  assert.equal((await call(owner, "GET", `${url}?email=free@x.com`)).data.lifetimeFreeAccess, true);

  for (const enabled of [true, false]) {
    assert.equal((await call(owner, "PUT", url, { email: "paid@x.com", enabled })).status, 200);
    assert.equal(paid.org.lifetimeFreeAccess, enabled);
    assert.equal(paid.user.lifetimeFreeAccess, enabled);
  }
  assert.deepEqual(audit.map((a) => a.action), ["owner.lifetime_grant", "owner.lifetime_revoke"]);

  orgs.delete(String(paid.org._id));
  assert.equal((await call(owner, "GET", `${url}?email=paid@x.com`)).status, 404);
});
