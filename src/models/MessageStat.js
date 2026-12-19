const mongoose = require("mongoose");

/** Daily rollup per org (UTC day) so the dashboard never scans the messages collection. */
const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    day: { type: String, required: true }, // YYYY-MM-DD (UTC)
    marketingSent: { type: Number, default: 0 },
    utilitySent: { type: Number, default: 0 },
    authSent: { type: Number, default: 0 },
    serviceSent: { type: Number, default: 0 },
    delivered: { type: Number, default: 0 },
    read: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    inbound: { type: Number, default: 0 },
    aiReplies: { type: Number, default: 0 },
    campaignSent: { type: Number, default: 0 },
  },
  { timestamps: false }
);
schema.index({ orgId: 1, day: 1 }, { unique: true });
module.exports = mongoose.model("MessageStat", schema);
