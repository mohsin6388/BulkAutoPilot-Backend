const mongoose = require("mongoose");

const STATUSES = ["draft", "scheduled", "running", "paused", "completed", "cancelled", "failed"];

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: "Template", required: true },
    // frozen copy so a later template edit/delete never breaks a running campaign
    templateSnapshot: {
      name: String,
      language: String,
      category: String,
      header: mongoose.Schema.Types.Mixed,
      body: mongoose.Schema.Types.Mixed,
      footer: String,
      buttons: mongoose.Schema.Types.Mixed,
      variableCount: Number,
      headerVariableCount: Number,
    },
    numberId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsAppNumber", required: true },
    audience: {
      type: { type: String, enum: ["all", "tags", "sheet", "contacts"], default: "all" },
      tags: [String],
      importJobId: { type: mongoose.Schema.Types.ObjectId, ref: "ImportJob" },
      contactIds: [mongoose.Schema.Types.ObjectId],
    },
    // template variables -> contact field / fixed text.   [{ index: 1, source: "name"|"phone"|"field"|"static", value: "city" }]
    variableMap: [{ _id: false, index: Number, source: String, value: String, fallback: String }],
    headerMediaUrl: String, // per-campaign media override for IMAGE/VIDEO/DOCUMENT headers
    status: { type: String, enum: STATUSES, default: "draft" },
    scheduledAt: Date,
    dailyLimit: { type: Number, default: 0, min: 0, max: 5000 }, // contacts per day, 0 = all at once
    scheduleTimezone: String,
    startedAt: Date,
    completedAt: Date,
    pausedReason: String,
    lastError: { code: Number, message: String, at: Date },

    // consent: the sender confirms recipients opted in. Launch is refused without it.
    confirmOptIn: { type: Boolean, default: false },
    followUpRuleId: { type: mongoose.Schema.Types.ObjectId, ref: "FollowUpRule", default: null },
    clonedFrom: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    prepared: { type: Boolean, default: false }, // recipients materialised
    preparing: { type: Boolean, default: false },
    usageCharged: { type: Boolean, default: false }, // plan campaign slot already consumed

    // exact counters, moved atomically on every recipient transition
    counters: {
      total: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
      sent: { type: Number, default: 0 }, // accepted by Meta (includes later delivered/read)
      delivered: { type: Number, default: 0 },
      read: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      replied: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);
schema.index({ orgId: 1, createdAt: -1 });
schema.index({ orgId: 1, status: 1 });
schema.index({ status: 1, scheduledAt: 1 });
schema.statics.STATUSES = STATUSES;
module.exports = mongoose.model("Campaign", schema);
