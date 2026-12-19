const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    fileName: String,
    fileType: { type: String, enum: ["csv", "xlsx"] },
    // raw upload kept (<= 12MB, Mongo doc limit) until the import ran, then removed
    file: { type: Buffer, select: false },
    headers: [String],
    totalRows: { type: Number, default: 0 },
    purpose: { type: String, enum: ["contacts", "audience"], default: "contacts" }, // audience = campaign recipients sheet
    mapping: { type: mongoose.Schema.Types.Mixed, default: null }, // { phone, name, tags, custom: { city: "City" } }
    defaultTags: [String],
    status: { type: String, enum: ["previewed", "queued", "processing", "completed", "failed"], default: "previewed" },
    // validation report
    report: {
      valid: { type: Number, default: 0 },
      invalid: { type: Number, default: 0 },
      duplicateInFile: { type: Number, default: 0 },
      existing: { type: Number, default: 0 },
      overLimit: { type: Number, default: 0 },
      invalidSamples: { type: [mongoose.Schema.Types.Mixed], default: [] }, // [{row, value, reason}] first 50
    },
    result: {
      inserted: { type: Number, default: 0 },
      updated: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
    },
    processed: { type: Number, default: 0 },
    error: String,
    startedAt: Date,
    finishedAt: Date,
    claimedAt: Date,
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 3600 * 1000) }, // un-confirmed previews vanish
  },
  { timestamps: true }
);
schema.index({ orgId: 1, createdAt: -1 });
schema.index({ status: 1, claimedAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { status: "previewed" } });
module.exports = mongoose.model("ImportJob", schema);
