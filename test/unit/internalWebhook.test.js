require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const crypto = require("crypto");

const env = require("../../src/config/env");
const models = require("../../src/models");
const inbox = require("../../src/services/whatsapp/webhookInbox");
const ctrl = require("../../src/controllers/internalWebhookController");
const verify = require("../../src/middlewares/verifyInternalWebhook");
const createApp = require("../../src/app");

const SECRET = process.env.INTERNAL_WEBHOOK_SECRET;
const APP_SECRET = process.env.META_WHATSAPP_APP_SECRET;
const URL_PATH = "/api/internal/visitsly/whatsapp-webhook";

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "WABA1",
      changes: [
        {
          field: "messages",
          value: {
            metadata: {
              phone_number_id: "PNID1",
              display_phone_number: "919999999999",
            },
            statuses: [
              { id: "wamid.X", status: "delivered", timestamp: "1700000000" },
            ],
          },
        },
      ],
    },
  ],
};
const bodyStr = JSON.stringify(payload);

// ── pure helpers ──
test("validatePayload accepts a Meta payload and rejects everything else", () => {
  assert.equal(ctrl.validatePayload(payload), null);
  assert.equal(
    ctrl.validatePayload({ object: "whatsapp_business_account", entry: [] }),
    null,
  );
  for (const bad of [
    null,
    [],
    "x",
    {},
    { object: "page", entry: [] },
    { object: "whatsapp_business_account" },
    { object: "whatsapp_business_account", entry: [null] },
    { object: "whatsapp_business_account", entry: [{ changes: "x" }] },
  ]) {
    assert.ok(ctrl.validatePayload(bad), JSON.stringify(bad));
  }
  assert.ok(
    ctrl.validatePayload({
      object: "whatsapp_business_account",
      entry: new Array(101).fill({}),
    }),
  );
});

test("deriveEventId: sender id wins, otherwise a stable hash of the raw body", () => {
  const req = (h, raw) => ({
    get: (k) => h[k.toLowerCase()],
    rawBody: raw,
    body: payload,
  });
  assert.equal(
    ctrl.deriveEventId(
      req({ "x-internal-event-id": "evt_123" }, Buffer.from(bodyStr)),
    ),
    "visitsly:evt_123",
  );
  const a = ctrl.deriveEventId(req({}, Buffer.from(bodyStr)));
  assert.equal(a, ctrl.deriveEventId(req({}, Buffer.from(bodyStr))));
  assert.notEqual(a, ctrl.deriveEventId(req({}, Buffer.from(bodyStr + " "))));
  assert.match(a, /^visitsly:sha256:[0-9a-f]{64}$/);
  assert.equal(
    ctrl.deriveEventId(
      req(
        { "x-internal-event-id": "bad id with spaces" },
        Buffer.from(bodyStr),
      ),
    ),
    a,
  ); // unsafe ids are ignored
});

test("summarize exposes ids and field names only", () => {
  const s = ctrl.summarize(payload);
  assert.deepEqual(s, {
    entries: 1,
    fields: ["messages"],
    phoneNumberIds: ["PNID1"],
    wabaIds: ["WABA1"],
  });
});

test("inbox back-off doubles and is capped at 5 minutes", () => {
  assert.deepEqual(
    [1, 2, 3, 4].map(inbox.backoffMs),
    [5000, 10000, 20000, 40000],
  );
  assert.equal(inbox.backoffMs(20), 5 * 60 * 1000);
});

// ── full HTTP stack with the storage layer stubbed (no MongoDB needed) ──
function setup() {
  const calls = { enqueue: [], process: [] };
  const original = {
    enqueueUnique: inbox.enqueueUnique,
    processItem: inbox.processItem,
    find: models.WhatsAppNumber.find,
  };
  let nextResult = { id: "inbox1", duplicate: false, requeued: false };
  let fail = false;
  inbox.enqueueUnique = async (p, o) => {
    calls.enqueue.push({ p, o });
    if (fail) throw new Error("db down");
    return nextResult;
  };
  inbox.processItem = async (id) => {
    calls.process.push(String(id));
    return true;
  };
  models.WhatsAppNumber.find = () => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => [{ phoneNumberId: "PNID1", wabaId: "WABA1" }],
  });
  const server = http.createServer(createApp()).listen(0);
  const port = server.address().port;
  const send = (method, path, { headers = {}, body } = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body,
    }).then(async (r) => ({
      status: r.status,
      json: await r.json().catch(() => null),
    }));
  const restore = () => {
    Object.assign(inbox, {
      enqueueUnique: original.enqueueUnique,
      processItem: original.processItem,
    });
    models.WhatsAppNumber.find = original.find;
    server.close();
  };
  return {
    calls,
    send,
    restore,
    setResult: (r) => {
      nextResult = r;
    },
    setFail: (f) => {
      fail = f;
    },
  };
}
const hmacHeaders = (
  body,
  { secret = SECRET, ts = String(Math.floor(Date.now() / 1000)) } = {},
) => ({
  "x-internal-timestamp": ts,
  "x-internal-signature": verify.computeSignature(
    ts,
    Buffer.from(body),
    secret,
  ),
});
const tick = () => new Promise((r) => setTimeout(r, 25));

test("internal webhook: authentication", async () => {
  const t = setup();
  verify._resetFailures();
  try {
    assert.equal(
      (await t.send("POST", URL_PATH, { body: bodyStr })).status,
      401,
      "no credentials",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": "wrong" },
        })
      ).status,
      401,
      "wrong secret",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr, { secret: "other_secret" }),
        })
      ).status,
      401,
      "wrong hmac secret",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr + " "),
        })
      ).status,
      401,
      "hmac over a different body",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr, {
            ts: String(Math.floor(Date.now() / 1000) - 3600),
          }),
        })
      ).status,
      401,
      "stale timestamp (replay)",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: {
            ...hmacHeaders(bodyStr, { secret: "other_secret" }),
            "x-internal-secret": SECRET,
          },
        })
      ).status,
      401,
      "no downgrade from a failing HMAC to the static secret",
    );
    assert.equal(t.calls.enqueue.length, 0, "nothing stored for refused calls");

    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      200,
      "static secret",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { authorization: `Bearer ${SECRET}` },
        })
      ).status,
      200,
      "bearer secret",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr),
        })
      ).status,
      200,
      "hmac",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr, { ts: String(Date.now()) }),
        })
      ).status,
      200,
      "hmac with millisecond timestamp",
    );
    assert.equal(t.calls.enqueue.length, 4);
  } finally {
    t.restore();
  }
});

test("internal webhook: auth modes, rotation, IP allow-list, fail-closed, Meta signature, throttle", async () => {
  const t = setup();
  const cfg = env.internalWebhook;
  const saved = { ...cfg };
  verify._resetFailures();
  try {
    cfg.authMode = "hmac";
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      401,
      "hmac-only mode refuses the static secret",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr),
        })
      ).status,
      200,
    );
    cfg.authMode = "secret";
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: hmacHeaders(bodyStr),
        })
      ).status,
      401,
      "secret-only mode refuses hmac",
    );
    cfg.authMode = "either";

    cfg.secret = "rotated_new_secret_0123456789abcdef0123";
    cfg.previousSecret = SECRET;
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      200,
      "previous secret accepted during rotation",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": cfg.secret },
        })
      ).status,
      200,
      "new secret accepted",
    );
    cfg.secret = SECRET;
    cfg.previousSecret = "";

    cfg.allowedIps = ["10.9.9.9"];
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      403,
      "ip not allowed",
    );
    cfg.allowedIps = ["127.0.0.1", "::1"];
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      200,
      "ip allowed",
    );
    cfg.allowedIps = [];

    cfg.requireMetaSignature = true;
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      401,
      "meta signature required but missing",
    );
    const metaSig =
      "sha256=" +
      crypto.createHmac("sha256", APP_SECRET).update(bodyStr).digest("hex");
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: {
            "x-internal-secret": SECRET,
            "x-hub-signature-256": metaSig,
          },
        })
      ).status,
      200,
      "valid forwarded meta signature",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: {
            "x-internal-secret": SECRET,
            "x-hub-signature-256": "sha256=00",
          },
        })
      ).status,
      401,
      "invalid forwarded meta signature",
    );
    cfg.requireMetaSignature = false;

    cfg.secret = "";
    cfg.previousSecret = "";
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": "anything" },
        })
      ).status,
      503,
      "fails closed without a configured secret",
    );
    cfg.secret = SECRET;

    verify._resetFailures();
    let last;
    for (let i = 0; i < 21; i += 1)
      last = (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": "bad" },
        })
      ).status;
    assert.equal(last, 429, "repeated failures are throttled");
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      429,
      "even the right secret waits out the throttle window",
    );
  } finally {
    Object.assign(cfg, saved);
    verify._resetFailures();
    t.restore();
  }
});

test("internal webhook: validation, idempotency, storage errors", async () => {
  const t = setup();
  verify._resetFailures();
  const auth = { "x-internal-secret": SECRET };
  try {
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: JSON.stringify({ object: "page", entry: [] }),
          headers: auth,
        })
      ).status,
      400,
      "wrong object",
    );
    assert.equal(
      (await t.send("POST", URL_PATH, { body: "{not json", headers: auth }))
        .status,
      400,
      "broken json",
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: "hello",
          headers: { ...auth, "content-type": "text/plain" },
        })
      ).status,
      415,
      "wrong content type",
    );
    assert.equal(t.calls.enqueue.length, 0);

    const ok = await t.send("POST", URL_PATH, {
      body: bodyStr,
      headers: { ...auth, "x-internal-event-id": "evt-1" },
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.data, {
      accepted: true,
      duplicate: false,
      matched: true,
    });
    assert.deepEqual(
      t.calls.enqueue[0].p,
      payload,
      "the complete original payload is stored",
    );
    assert.equal(t.calls.enqueue[0].o.eventId, "visitsly:evt-1");
    assert.equal(t.calls.enqueue[0].o.source, "visitsly");
    await tick();
    assert.deepEqual(
      t.calls.process,
      ["inbox1"],
      "processed after the 200 through the existing inbox",
    );

    t.setResult({ id: "inbox1", duplicate: true, requeued: false });
    const dup = await t.send("POST", URL_PATH, {
      body: bodyStr,
      headers: { ...auth, "x-internal-event-id": "evt-1" },
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.json.data.duplicate, true);
    await tick();
    assert.equal(
      t.calls.process.length,
      1,
      "a duplicate is not processed again",
    );

    t.setResult({ id: "inbox1", duplicate: true, requeued: true });
    await t.send("POST", URL_PATH, {
      body: bodyStr,
      headers: { ...auth, "x-internal-event-id": "evt-1" },
    });
    await tick();
    assert.equal(
      t.calls.process.length,
      2,
      "a permanently failed item gets another run when it is re-delivered",
    );

    t.setFail(true);
    assert.equal(
      (await t.send("POST", URL_PATH, { body: bodyStr, headers: auth })).status,
      500,
      "storage failure -> 5xx so the sender retries",
    );
  } finally {
    t.restore();
  }
});

test("internal webhook: ping, and ingest mode switches", async () => {
  const t = setup();
  verify._resetFailures();
  const saved = { ...env.meta };
  try {
    assert.equal(
      (await t.send("GET", "/api/internal/visitsly/ping")).status,
      401,
    );
    const pong = await t.send("GET", "/api/internal/visitsly/ping", {
      headers: { "x-internal-secret": SECRET },
    });
    assert.equal(pong.status, 200);

    // forwarded (default in production): own Meta-facing endpoint is off, internal one is on
    env.meta.directWebhookEnabled = false;
    env.meta.forwardedWebhookEnabled = true;
    assert.equal(
      (
        await t.send(
          "GET",
          "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1",
        )
      ).status,
      404,
    );
    assert.equal(
      (await t.send("POST", "/api/whatsapp/webhook", { body: bodyStr })).status,
      404,
    );
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      200,
    );

    // direct (legacy): internal entrance is off
    env.meta.directWebhookEnabled = true;
    env.meta.forwardedWebhookEnabled = false;
    assert.equal(
      (
        await t.send("POST", URL_PATH, {
          body: bodyStr,
          headers: { "x-internal-secret": SECRET },
        })
      ).status,
      404,
    );
  } finally {
    Object.assign(env.meta, saved);
    t.restore();
  }
});

test("no WABA override is sent in forwarded mode, and the default mode is forwarded", () => {
  const { execFileSync } = require("child_process");
  const run = (envVars) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "-e",
          "const e=require('./src/config/env');console.log(JSON.stringify({m:e.meta.ingestMode,o:e.meta.overrideEnabled,d:e.meta.directWebhookEnabled,f:e.meta.forwardedWebhookEnabled}))",
        ],
        {
          cwd: require("path").join(__dirname, "../.."),
          env: { PATH: process.env.PATH, NODE_ENV: "test", ...envVars },
        },
      ).toString(),
    );
  assert.deepEqual(run({}), { m: "forwarded", o: false, d: false, f: true });
  assert.deepEqual(run({ META_WEBHOOK_OVERRIDE_ENABLED: "true" }), {
    m: "forwarded",
    o: false,
    d: false,
    f: true,
  }); // cannot be forced on in forwarded mode
  assert.deepEqual(run({ WEBHOOK_INGEST_MODE: "direct" }), {
    m: "direct",
    o: true,
    d: true,
    f: false,
  });
  assert.deepEqual(run({ WEBHOOK_INGEST_MODE: "both" }), {
    m: "both",
    o: false,
    d: true,
    f: true,
  });
  assert.equal(run({ WEBHOOK_INGEST_MODE: "nonsense" }).m, "forwarded");
});
