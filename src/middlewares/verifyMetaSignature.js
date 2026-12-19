const crypto = require("crypto");
const env = require("../config/env");
const logger = require("../utils/logger");

/**
 * Verifies X-Hub-Signature-256 over the RAW request body using META_WHATSAPP_APP_SECRET.
 * Fails CLOSED: with no app secret configured every webhook POST is rejected.
 */
function computeSignature(rawBody, secret) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

function isValidSignature(rawBody, header, secret) {
  if (!secret || !header || !rawBody) return false;
  const expected = Buffer.from(computeSignature(rawBody, secret));
  const got = Buffer.from(String(header));
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

function verifyMetaSignature(req, res, next) {
  const secret = env.meta.appSecret;
  if (!secret) {
    logger.error("[webhook] META_WHATSAPP_APP_SECRET is not set: rejecting webhook");
    return res.sendStatus(401);
  }
  const ok = isValidSignature(req.rawBody, req.get("x-hub-signature-256"), secret);
  if (!ok) {
    logger.warn("[webhook] invalid signature rejected", { ip: req.ip });
    return res.sendStatus(401);
  }
  next();
}

module.exports = verifyMetaSignature;
module.exports.isValidSignature = isValidSignature;
module.exports.computeSignature = computeSignature;
