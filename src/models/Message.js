const mongoose = require("mongoose");

const STATUS_RANK = { pending: 0, queued: 0, sent: 1, delivered: 2, read: 3, failed: 99 };

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation", required: true },
    contactId: { type: mongoose.Schema.Types.ObjectId, ref: "Contact", required: true },
    numberId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsAppNumber" },
    direction: { type: String, enum: ["inbound", "outbound"], required: true },
    type: { type: String, default: "text" }, // text image document audio video button list_reply template sticker location unknown
    text: { type: String, default: "" },
    media: { id: String, mimeType: String, filename: String, caption: String, url: String },
    interactive: { id: String, title: String }, // clicked button / list row

    wamid: { type: String }, // unique when present (idempotent webhooks)
    status: { type: String, enum: ["pending", "sent", "delivered", "read", "failed", "received"], default: "pending" },
    statusRank: { type: Number, default: 0 },
    errorCode: Number,
    errorMessage: String,

    // billing category of what we SENT: marketing | utility | authentication | service(free-form reply)
    category: { type: String, enum: ["marketing", "utility", "authentication", "service", "inbound"], default: "service" },
    source: { type: String, enum: ["inbound", "campaign", "followup", "manual", "ai", "phone_app", "system"], default: "manual" },
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign" },
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "CampaignRecipient" },
    templateName: String,
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    aiProvider: String,

    statDay: String, // org-timezone-independent UTC day "YYYY-MM-DD" used for MessageStat rollups
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    failedAt: Date,
    waTimestamp: Date,
  },
  { timestamps: true }
);
schema.index({ wamid: 1 }, { unique: true, partialFilterExpression: { wamid: { $type: "string" } } });
schema.index({ recipientId: 1 }, { unique: true, partialFilterExpression: { recipientId: { $type: "objectId" } } });
schema.index({ orgId: 1, conversationId: 1, createdAt: -1 });
schema.index({ orgId: 1, createdAt: -1 });
schema.index({ orgId: 1, campaignId: 1 });
schema.statics.STATUS_RANK = STATUS_RANK;
module.exports = mongoose.model("Message", schema);
