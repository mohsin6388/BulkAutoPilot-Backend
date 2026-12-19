const mongoose = require("mongoose");

/**
 * Durable webhook inbox: the signed payload is stored FIRST, Meta gets 200 immediately, processing happens
 * afterwards. A sweeper retries pending/stuck items, so a crash between "200" and "processed" loses nothing.
 */
const schema = new mongoose.Schema(
  {
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ["pending", "processing", "done", "failed"], default: "pending" },
    attempts: { type: Number, default: 0 },
    claimedAt: Date,
    lastError: String,
    receivedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 86400000) },
  },
  { timestamps: false, minimize: false }
);
schema.set("tenantScope", false);
schema.index({ status: 1, receivedAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("WebhookInbox", schema);
