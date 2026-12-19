const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    contactId: { type: mongoose.Schema.Types.ObjectId, ref: "Contact", required: true },
    numberId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsAppNumber", required: true },
    phone: { type: String, required: true },

    lastMessageAt: { type: Date, default: Date.now },
    lastMessagePreview: { type: String, default: "" },
    lastMessageDirection: { type: String, enum: ["inbound", "outbound"], default: "outbound" },
    lastMessageStatus: String,
    lastInboundAt: Date, // 24h service-window anchor
    hasInbound: { type: Boolean, default: false }, // customer replied at least once
    unreadCount: { type: Number, default: 0, min: 0 },
    handled: { type: Boolean, default: false },

    aiPaused: { type: Boolean, default: false },
    aiPausedReason: { type: String, default: "" }, // human_takeover | handoff_requested | manual | opted_out | limit_reached
    aiReplyCount: { type: Number, default: 0 },
    aiPendingAt: { type: Date, default: null }, // an inbound arrived; worker answers after debounce
    aiProcessingAt: { type: Date, default: null },
    aiLastRepliedToMessageId: { type: mongoose.Schema.Types.ObjectId, ref: "Message", default: null },
    aiFallbackSentAt: Date,
    aiFailures: { type: Number, default: 0 },

    language: { code: { type: String, default: "" }, locked: { type: Boolean, default: false }, pendingSwitch: { type: String, default: "" } },
    junkStreak: { type: Number, default: 0 },
    botLoopStrikes: { type: Number, default: 0 },
  },
  { timestamps: true }
);
schema.index({ orgId: 1, contactId: 1, numberId: 1 }, { unique: true });
schema.index({ orgId: 1, lastMessageAt: -1 });
schema.index({ orgId: 1, unreadCount: 1, lastMessageAt: -1 });
schema.index({ orgId: 1, aiPaused: 1, lastMessageAt: -1 });
schema.index({ aiPendingAt: 1 }, { partialFilterExpression: { aiPendingAt: { $type: "date" } } });
schema.index({ aiProcessingAt: 1 }, { partialFilterExpression: { aiProcessingAt: { $type: "date" } } });
module.exports = mongoose.model("Conversation", schema);
