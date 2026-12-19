const mongoose = require("mongoose");

/** Messages (unique business-initiated sends) per number per UTC day -> enforces the number's daily messaging tier. */
const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    numberId: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsAppNumber", required: true },
    day: { type: String, required: true },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 14 * 86400000) },
  },
  { timestamps: false }
);
schema.index({ numberId: 1, day: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("NumberDailyUsage", schema);
