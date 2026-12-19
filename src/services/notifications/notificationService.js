const { Notification } = require("../../models");
const logger = require("../../utils/logger");
const { emitToOrg } = require("../../sockets/hub");

/**
 * Creates an in-app notification. `dedupeKey` makes it idempotent (e.g. "wa_disc:<numberId>:2026-03-01"),
 * so a flapping webhook or a retried job never spams the user.
 */
async function notify(orgId, { type, title, body = "", link = "", meta = {}, dedupeKey = null }) {
  try {
    const doc = await Notification.create({ orgId, type, title, body, link, meta, dedupeKey });
    emitToOrg(orgId, "notification:new", { id: String(doc._id), type, title, body, link, createdAt: doc.createdAt });
    return doc;
  } catch (err) {
    if (err?.code === 11000) return null; // already notified
    logger.warn("[notify] failed", { type, error: err.message });
    return null;
  }
}

const dayStamp = () => new Date().toISOString().slice(0, 10);
module.exports = { notify, dayStamp };
