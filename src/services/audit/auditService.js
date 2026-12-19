const { AuditLog } = require("../../models");
const logger = require("../../utils/logger");
const { redact } = require("../../utils/mask");

/** Fire-and-forget audit trail. Metadata is redacted: tokens, PINs, secrets and full phone numbers never land here. */
async function audit(req, action, { entity = "", entityId = "", meta = {} } = {}) {
  try {
    await AuditLog.create({
      orgId: req?.org?._id || req?.user?.orgId || null,
      userId: req?.user?._id || null,
      action,
      entity,
      entityId: entityId ? String(entityId) : "",
      meta: redact(meta),
      ip: req?.ip,
    });
  } catch (err) {
    logger.warn("[audit] could not write audit log", { action, error: err.message });
  }
}

async function auditSystem(orgId, action, { entity = "", entityId = "", meta = {} } = {}) {
  try {
    await AuditLog.create({ orgId, userId: null, action, entity, entityId: entityId ? String(entityId) : "", meta: redact(meta) });
  } catch (err) {
    logger.warn("[audit] could not write audit log", { action, error: err.message });
  }
}
module.exports = { audit, auditSystem };
