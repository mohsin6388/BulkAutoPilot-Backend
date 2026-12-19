const mongoose = require("mongoose");

/** Org-level follow-up rule, attached to bulk campaigns. Each step = wait + template. Stops on reply / opt-out. */
const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    enabled: { type: Boolean, default: true },
    steps: [
      {
        _id: false,
        delayMinutes: { type: Number, required: true, min: 5, max: 60 * 24 * 30 }, // after previous message
        templateId: { type: mongoose.Schema.Types.ObjectId, ref: "Template", required: true },
        variableMap: [{ _id: false, index: Number, source: String, value: String, fallback: String }],
      },
    ],
    maxFollowUps: { type: Number, default: 2, min: 1, max: 5 },
    stopOnReply: { type: Boolean, default: true },
    respectSendWindow: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
schema.index({ orgId: 1, createdAt: -1 });
module.exports = mongoose.model("FollowUpRule", schema);
