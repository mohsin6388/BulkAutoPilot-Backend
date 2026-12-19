const mongoose = require("mongoose");

/**
 * Embedded Signup is a two-step flow (prepare -> complete). The Meta access token obtained in `prepare`
 * is kept here encrypted for 15 minutes so a wrong PIN can be retried WITHOUT repeating the OAuth popup.
 */
const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    payloadEnc: { type: String, required: true, select: false }, // encrypted JSON { accessToken, wabaId, numbers[] }
    wabaId: String,
    numbers: [{ phoneNumberId: String, displayPhone: String, verifiedName: String, isOnBizApp: Boolean }],
    status: { type: String, enum: ["pending", "completing"], default: "pending" },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("WhatsAppConnectionAttempt", schema);
