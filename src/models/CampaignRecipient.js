const mongoose = require("mongoose");

/** Queue item AND per-recipient report in one document. */
const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign", required: true },
    contactId: { type: mongoose.Schema.Types.ObjectId, ref: "Contact", required: true },
    numberId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsAppNumber", required: true },
    phone: { type: String, required: true },
    name: String,
    params: { type: [String], default: [] }, // resolved body variables
    headerParams: { type: [String], default: [] },

    status: {
      type: String,
      enum: ["pending", "processing", "sent", "delivered", "read", "failed", "skipped", "cancelled", "paused"],
      default: "pending",
    },
    nextRunAt: { type: Date, default: Date.now },
    attempts: { type: Number, default: 0 },
    seq: { type: Number, default: 0 },
    wamid: String,
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: "Message" },
    errorCode: Number,
    errorMessage: String,
    skipReason: String, // opted_out | plan_limit | no_whatsapp ...
    // set right before the HTTP call; a recipient found "processing" with this set is NEVER auto-resent
    // (we cannot know whether Meta accepted it) -> marked failed(uncertain) by crash recovery.
    sendStartedAt: Date,
    claimedAt: Date,
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    repliedAt: Date,
    billedBulk: { type: Boolean, default: false }, // bulk-message quota reserved for this recipient

    // follow-up automation (bulk campaigns only)
    followUp: {
      state: { type: String, enum: ["none", "scheduled", "processing", "done", "stopped"], default: "none" },
      step: { type: Number, default: 0 }, // follow-ups already sent
      dueAt: Date,
      stopReason: String, // replied | opted_out | max_reached | rule_removed | expired | automation_off
      lastSentAt: Date,
    },
  },
  { timestamps: true }
);
schema.index({ campaignId: 1, contactId: 1 }, { unique: true });
schema.index({ status: 1, nextRunAt: 1, seq: 1 }); // queue claim
schema.index({ campaignId: 1, status: 1 });
schema.index({ orgId: 1, campaignId: 1, status: 1 });
schema.index({ wamid: 1 }, { sparse: true });
schema.index({ "followUp.state": 1, "followUp.dueAt": 1 });
schema.index({ orgId: 1, contactId: 1, "followUp.state": 1 });
module.exports = mongoose.model("CampaignRecipient", schema);
