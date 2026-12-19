const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    wabaId: { type: String, required: true },
    name: { type: String, required: true },
    language: { type: String, required: true, default: "en" },
    category: { type: String, enum: ["MARKETING", "UTILITY", "AUTHENTICATION"], required: true },
    status: { type: String, enum: ["DRAFT", "PENDING", "APPROVED", "REJECTED", "PAUSED", "DISABLED", "IN_APPEAL", "FLAGGED", "UNKNOWN"], default: "PENDING" },
    metaTemplateId: String,
    rejectedReason: String,
    qualityScore: String,

    header: {
      format: { type: String, enum: ["NONE", "TEXT", "IMAGE", "VIDEO", "DOCUMENT"], default: "NONE" },
      text: String,
      mediaUrl: String, // our hosted copy (Cloudinary) for previews
      handle: String, // Meta upload handle used when creating
      example: [String],
    },
    body: { text: { type: String, default: "" }, examples: { type: [String], default: [] } },
    footer: { type: String, default: "" },
    buttons: [
      {
        type: { type: String, enum: ["QUICK_REPLY", "URL", "PHONE_NUMBER"] },
        text: String,
        url: String,
        phone: String,
        example: [String],
      },
    ],
    variableCount: { type: Number, default: 0 }, // {{1}}..{{n} in the body
    headerVariableCount: { type: Number, default: 0 },
    lastSyncedAt: Date,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    deletedAt: Date,
  },
  { timestamps: true }
);
schema.index({ orgId: 1, wabaId: 1, name: 1, language: 1 }, { unique: true });
schema.index({ orgId: 1, status: 1, createdAt: -1 });
schema.index({ metaTemplateId: 1 }, { sparse: true });
schema.index({ wabaId: 1, name: 1 });
module.exports = mongoose.model("Template", schema);
