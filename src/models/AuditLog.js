const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    action: { type: String, required: true }, // e.g. "automation.toggle", "whatsapp.connect"
    entity: { type: String, default: "" },
    entityId: { type: String, default: "" },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} }, // already redacted
    ip: String,
    expiresAt: { type: Date, default: () => new Date(Date.now() + 365 * 86400000) },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
schema.index({ orgId: 1, createdAt: -1 });
schema.index({ orgId: 1, action: 1, createdAt: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AuditLog", schema);
