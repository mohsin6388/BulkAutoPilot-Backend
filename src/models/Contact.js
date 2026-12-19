const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    phone: { type: String, required: true }, // digits, international, no "+"
    name: { type: String, trim: true, maxlength: 160, default: "" },
    tags: { type: [String], default: [] },
    customFields: { type: Map, of: String, default: {} }, // e.g. city
    source: { type: String, enum: ["manual", "import", "inbound", "coexistence"], default: "manual" },
    importJobId: { type: mongoose.Schema.Types.ObjectId, ref: "ImportJob" },

    optedOut: { type: Boolean, default: false },
    optedOutAt: Date,
    optOutSource: { type: String, default: "" }, // keyword | manual | meta_131050 | ...

    lastInboundAt: Date,
    lastOutboundAt: Date,
    isLead: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

// Duplicate-contact races are closed by this index; creators retry on E11000.
schema.index({ orgId: 1, phone: 1 }, { unique: true });
schema.index({ orgId: 1, createdAt: -1 });
schema.index({ orgId: 1, tags: 1 });
schema.index({ orgId: 1, optedOut: 1 });
schema.index({ orgId: 1, name: 1 });

schema.methods.toSafe = function toSafe() {
  return {
    id: String(this._id),
    phone: this.phone,
    name: this.name,
    tags: this.tags,
    customFields: Object.fromEntries(this.customFields || []),
    source: this.source,
    optedOut: this.optedOut,
    optedOutAt: this.optedOutAt,
    lastInboundAt: this.lastInboundAt,
    isLead: this.isLead,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};
module.exports = mongoose.model("Contact", schema);
