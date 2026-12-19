const env = require("../config/env");
const safeCompare = require("../utils/safeCompare");
const logger = require("../utils/logger");
const inbox = require("../services/whatsapp/webhookInbox");

/**
 * GET: Meta's verification handshake (also sent to the WABA override URL when it is set).
 * Uses THIS product's own META_WHATSAPP_VERIFY_TOKEN (or the override-specific one).
 */
function verify(req, res) {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const accepted = [env.meta.verifyToken, env.meta.overrideVerifyToken].filter(Boolean);
  if (mode === "subscribe" && token && challenge && accepted.some((t) => safeCompare(token, t))) {
    return res.status(200).type("text/plain").send(String(challenge));
  }
  logger.warn("[webhook] verification refused");
  return res.sendStatus(403);
}

/**
 * POST: signature already verified by middleware over the raw body. The payload is stored first (durable),
 * Meta gets its 200 immediately, processing runs afterwards. If the store fails we answer 500 so Meta retries.
 */
async function receive(req, res) {
  let id;
  try {
    id = await inbox.enqueue(req.body);
  } catch (err) {
    logger.error("[webhook] could not store payload", { error: err.message });
    return res.sendStatus(500);
  }
  res.sendStatus(200);
  setImmediate(() => {
    inbox.processItem(id).catch((err) => logger.error("[webhook] async processing error", { error: err.message }));
  });
  return undefined;
}

module.exports = { verify, receive };
