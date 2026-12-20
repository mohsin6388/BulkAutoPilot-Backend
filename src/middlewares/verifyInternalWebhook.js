const crypto = require("crypto");
const env = require("../config/env");
const logger = require("../utils/logger");
const safeCompare = require("../utils/safeCompare");
const { isValidSignature } = require("./verifyMetaSignature");

/**
 * Authenticates server-to-server calls from the Visitsly backend (never from Meta, never from browsers).
 *
 * Accepted proofs (INTERNAL_WEBHOOK_AUTH_MODE = hmac | secret | either, default either):
 *   hmac   X-Internal-Timestamp: <unix seconds>
 *          X-Internal-Signature: sha256=<hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`)>
 *          Replay-protected (timestamp window) and bound to the exact body. Preferred.
 *   secret X-Internal-Secret: <secret>   (or Authorization: Bearer <secret>)   -- simple shared secret over HTTPS
 *
 * Optional extras: INTERNAL_WEBHOOK_ALLOWED_IPS (exact IPs) and a re-check of Meta's original X-Hub-Signature-256
 * (same Meta app secret) when Visitsly forwards the raw bytes.
 * Fails CLOSED: with no INTERNAL_WEBHOOK_SECRET every call is refused (503). Secrets are never logged.
 */
const FAIL_WINDOW_MS = 60 * 1000;
const FAIL_MAX = 20;
const failures = new Map(); // ip -> { count, resetAt }

function failureState(ip) {
  const now = Date.now();
  const f = failures.get(ip);
  if (!f || f.resetAt <= now)
    return { count: 0, resetAt: now + FAIL_WINDOW_MS };
  return f;
}
function throttled(ip) {
  return failureState(ip).count >= FAIL_MAX;
}
function registerFailure(ip) {
  const now = Date.now();
  if (failures.size > 5000)
    for (const [k, v] of failures) if (v.resetAt <= now) failures.delete(k);
  const f = failureState(ip);
  failures.set(ip, { count: f.count + 1, resetAt: f.resetAt });
}

const normIp = (ip) => String(ip || "").replace(/^::ffff:/i, "");

function computeSignature(timestamp, rawBody, secret) {
  return (
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(`${timestamp}.`)
      .update(rawBody || Buffer.alloc(0))
      .digest("hex")
  );
}

/** HMAC proof: returns "ok" or a short machine-readable reason (logged, never shown to the caller). */
function checkHmac(req, secrets) {
  const ts = String(req.get("x-internal-timestamp") || "").trim();
  const sig = String(req.get("x-internal-signature") || "").trim();
  if (!ts || !sig) return "missing_hmac_headers";
  if (!/^\d{10,13}$/.test(ts)) return "bad_timestamp";
  const sec = ts.length > 10 ? Number(ts) / 1000 : Number(ts); // seconds or milliseconds
  if (Math.abs(Date.now() / 1000 - sec) > env.internalWebhook.toleranceSec)
    return "timestamp_out_of_window";
  const raw = req.rawBody || Buffer.alloc(0);
  return secrets.some((s) => safeCompare(sig, computeSignature(ts, raw, s)))
    ? "ok"
    : "bad_signature";
}

function checkStaticSecret(req, secrets) {
  const bearer = /^Bearer\s+(.+)$/i.exec(
    String(req.get("authorization") || ""),
  );
  const given =
    req.get("x-internal-secret") || (bearer ? bearer[1].trim() : "");
  if (!given) return "missing_secret";
  return secrets.some((s) => safeCompare(given, s)) ? "ok" : "bad_secret";
}

/** Cheap checks that need no body: configured secret, failed-attempt throttle, IP allow-list, credentials present. true = answered. */
function precheck(req, res) {
  const cfg = env.internalWebhook;
  const ip = normIp(req.ip);
  const refuse = (status, reason, message) => {
    if (status === 401) registerFailure(ip);
    logger.warn("[webhook:internal] request refused", { reason, ip });
    res.status(status).json({ success: false, message });
    return true;
  };
  if (![cfg.secret, cfg.previousSecret].some(Boolean)) {
    logger.error(
      "[webhook:internal] INTERNAL_WEBHOOK_SECRET is not set: refusing forwarded webhooks",
    );
    res
      .status(503)
      .json({ success: false, message: "Internal webhook is not configured." });
    return true;
  }
  if (throttled(ip)) {
    res
      .status(429)
      .json({ success: false, message: "Too many failed attempts." });
    return true;
  }
  if (cfg.allowedIps.length && !cfg.allowedIps.map(normIp).includes(ip))
    return refuse(403, "ip_not_allowed", "Forbidden.");
  if (
    !req.get("x-internal-signature") &&
    !req.get("x-internal-secret") &&
    !req.get("authorization")
  )
    return refuse(401, "missing_credentials", "Unauthorized.");
  return false;
}

/** Mounted BEFORE the JSON body parser, so unauthenticated callers are turned away without a large body being parsed. */
function preflight(req, res, next) {
  if (!env.meta.forwardedWebhookEnabled) return next(); // entrance switched off: the route answers 404
  if (precheck(req, res)) return undefined;
  return next();
}

function verifyInternalWebhook(req, res, next) {
  if (precheck(req, res)) return undefined;
  const cfg = env.internalWebhook;
  const ip = normIp(req.ip);
  const secrets = [cfg.secret, cfg.previousSecret].filter(Boolean);
  const refuse = (reason) => {
    registerFailure(ip);
    logger.warn("[webhook:internal] request refused", { reason, ip });
    return res.status(401).json({ success: false, message: "Unauthorized." });
  };

  let result;
  if (cfg.authMode === "hmac") result = checkHmac(req, secrets);
  else if (cfg.authMode === "secret") result = checkStaticSecret(req, secrets);
  else {
    // either: a request that carries HMAC headers must pass HMAC (no silent downgrade); otherwise the static secret is tried
    result = req.get("x-internal-signature")
      ? checkHmac(req, secrets)
      : checkStaticSecret(req, secrets);
  }
  if (result !== "ok") return refuse(result);

  // Optional defence in depth: Meta's original signature, when Visitsly forwards it together with the untouched raw body.
  const metaSig = req.get("x-hub-signature-256");
  if (metaSig || cfg.requireMetaSignature) {
    const valid =
      !!env.meta.appSecret &&
      isValidSignature(req.rawBody, metaSig, env.meta.appSecret);
    if (!valid) {
      if (cfg.requireMetaSignature)
        return refuse(
          metaSig ? "meta_signature_invalid" : "meta_signature_missing",
        );
      logger.warn(
        "[webhook:internal] forwarded Meta signature does not match the body (accepted: internal auth passed)",
      );
    }
  }

  req.internalSource = "visitsly";
  return next();
}

module.exports = verifyInternalWebhook;
module.exports.preflight = preflight;
module.exports.computeSignature = computeSignature;
module.exports._resetFailures = () => failures.clear(); // tests only
