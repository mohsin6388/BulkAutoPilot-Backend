const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    contactId: { type: mongoose.Schema.Types.ObjectId, ref: "Contact", required: true },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: "Conversation" },
    phone: { type: String, required: true },
    name: { type: String, default: "" },
    status: { type: String, enum: ["new", "interested", "not_interested", "converted"], default: "new" },
    createdFrom: { type: String, enum: ["reply", "ai_interest", "manual"], default: "reply" },
    sourceCampaignId: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign" },
    lastMessage: { type: String, default: "" },
    lastMessageAt: Date,
    tags: { type: [String], default: [] },
    notes: [{ text: { type: String, maxlength: 1000 }, by: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, at: { type: Date, default: Date.now } }],
    statusChangedAt: Date,
    statusChangedBy: { type: String, default: "" }, // "ai" | userId
  },
  { timestamps: true }
);
schema.index({ orgId: 1, contactId: 1 }, { unique: true });
schema.index({ orgId: 1, status: 1, lastMessageAt: -1 });
schema.index({ orgId: 1, sourceCampaignId: 1 });
schema.index({ orgId: 1, createdAt: -1 });
module.exports = mongoose.model("Lead", schema);
