const mongoose = require("mongoose");

const TYPES = ["whatsapp_disconnected", "token_expired", "campaign_finished", "template_approved", "template_rejected", "plan_limit_reached", "payment_issue", "import_finished", "info"];

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    type: { type: String, enum: TYPES, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, default: "", maxlength: 1000 },
    link: { type: String, default: "" },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    readBy: [{ type: mongoose.Schema.Types.ObjectId }],
    dedupeKey: { type: String, default: null }, // one notification per key per window
    expiresAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000) },
  },
  { timestamps: true }
);
schema.index({ orgId: 1, createdAt: -1 });
schema.index({ orgId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.statics.TYPES = TYPES;
module.exports = mongoose.model("Notification", schema);
