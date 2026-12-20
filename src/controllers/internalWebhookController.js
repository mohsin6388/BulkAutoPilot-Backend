const crypto = require("crypto");
const ApiResponse = require("../utils/ApiResponse");
const logger = require("../utils/logger");
const tenantContext = require("../context/tenantContext");
const { WhatsAppNumber } = require("../models");
const inbox = require("../services/whatsapp/webhookInbox");

const MAX_ENTRIES = 100;
const EVENT_ID_RE = /^[A-Za-z0-9:_\-.]{1,128}$/;

/** Structural validation of a forwarded Meta payload. Returns an error message or null. */
function validatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return "Body must be a JSON object.";
  if (payload.object !== "whatsapp_business_account")
    return "Unsupported payload: object must be 'whatsapp_business_account'.";
  if (!Array.isArray(payload.entry)) return "Payload has no 'entry' array.";
  if (payload.entry.length > MAX_ENTRIES)
    return `Too many entries (max ${MAX_ENTRIES}).`;
  if (
    payload.entry.some(
      (e) =>
        !e ||
        typeof e !== "object" ||
        (e.changes !== undefined && !Array.isArray(e.changes)),
    )
  )
    return "Malformed 'entry' item.";
  return null;
}

/**
 * Idempotency key of one forwarded delivery: the sender's X-Internal-Event-Id when it provides one (same id on every
 * retry of the same delivery), otherwise a hash of the exact raw body (a retry sends identical bytes).
 */
function deriveEventId(req) {
  const given = String(req.get("x-internal-event-id") || "").trim();
  if (given && EVENT_ID_RE.test(given)) return `visitsly:${given}`;
  const raw =
    req.rawBody && req.rawBody.length
      ? req.rawBody
      : Buffer.from(JSON.stringify(req.body || {}));
  return `visitsly:sha256:${crypto.createHash("sha256").update(raw).digest("hex")}`;
}

/** Non-sensitive routing summary (ids and field names only: never message text, names or phone numbers). */
function summarize(payload) {
  const fields = new Set();
  const phoneNumberIds = new Set();
  const wabaIds = new Set();
  for (const entry of payload.entry || []) {
    if (entry.id) wabaIds.add(String(entry.id));
    for (const change of entry.changes || []) {
      if (change?.field) fields.add(String(change.field));
      const pid = change?.value?.metadata?.phone_number_id;
      if (pid) phoneNumberIds.add(String(pid));
    }
  }
  return {
    entries: (payload.entry || []).length,
    fields: [...fields],
    phoneNumberIds: [...phoneNumberIds].slice(0, 20),
    wabaIds: [...wabaIds].slice(0, 20),
  };
}

/** Does this product know any of the numbers / WABAs in the payload? Best effort, informational only. */
async function matchRouting(summary) {
  const or = [];
  if (summary.phoneNumberIds.length)
    or.push({ phoneNumberId: { $in: summary.phoneNumberIds } });
  if (summary.wabaIds.length) or.push({ wabaId: { $in: summary.wabaIds } });
  if (!or.length) return null;
  const rows = await tenantContext.runUnscoped(() =>
    WhatsAppNumber.find({ $or: or, status: { $ne: "disconnected" } })
      .select("phoneNumberId wabaId")
      .limit(100)
      .lean(),
  );
  return rows.length > 0;
}

/** GET /ping: lets the Visitsly side test URL + secret without sending an event. */
function ping(req, res) {
  return ApiResponse.ok(
    res,
    {
      service: "bulkautopilot",
      webhook: "internal",
      time: new Date().toISOString(),
    },
    "pong",
  );
}

/**
 * POST /whatsapp-webhook: the complete original Meta payload, already authenticated by verifyInternalWebhook.
 * Stored in the durable inbox first (idempotent), the caller gets its 2xx immediately, processing runs afterwards through
 * the existing webhook processor (workspace is resolved there from metadata.phone_number_id).
 *   400 invalid payload (do not retry)   401/403/429 auth   5xx storage problem (retry later)
 */
async function receive(req, res) {
  if (!req.is("application/json"))
    return res
      .status(415)
      .json({
        success: false,
        message: "Content-Type must be application/json.",
      });
  const problem = validatePayload(req.body);
  if (problem) {
    logger.warn("[webhook:internal] invalid payload rejected", {
      reason: problem,
    });
    return res.status(400).json({ success: false, message: problem });
  }

  const eventId = deriveEventId(req);
  const summary = summarize(req.body);
  let stored;
  try {
    stored = await inbox.enqueueUnique(req.body, {
      source: req.internalSource || "visitsly",
      eventId,
    });
  } catch (err) {
    logger.error("[webhook:internal] could not store payload", {
      error: String(err.message).slice(0, 160),
    });
    return res
      .status(500)
      .json({
        success: false,
        message: "Could not store the event. Please retry.",
      });
  }

  let matched = null;
  try {
    matched = await matchRouting(summary);
  } catch {
    /* informational only */
  }

  logger.info("[webhook:internal] accepted", {
    eventId: eventId.slice(0, 40),
    duplicate: stored.duplicate,
    requeued: stored.requeued,
    entries: summary.entries,
    fields: summary.fields,
    phoneNumberIds: summary.phoneNumberIds,
    matched,
  });

  if (stored.id && (!stored.duplicate || stored.requeued)) {
    setImmediate(() => {
      inbox
        .processItem(stored.id)
        .catch((err) =>
          logger.error("[webhook:internal] async processing error", {
            error: String(err.message).slice(0, 160),
          }),
        );
    });
  }
  return ApiResponse.ok(
    res,
    { accepted: true, duplicate: stored.duplicate, matched },
    stored.duplicate ? "Duplicate ignored." : "Accepted.",
  );
}

module.exports = { receive, ping, validatePayload, deriveEventId, summarize };
