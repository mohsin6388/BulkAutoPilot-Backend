// const mongoose = require("mongoose");

// /** One connected WhatsApp number of a customer. The access token is encrypted at rest and never selected by default. */
// const schema = new mongoose.Schema(
//   {
//     orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true, index: true },
//     phoneNumberId: { type: String, required: true },
//     wabaId: { type: String, required: true },
//     displayPhone: { type: String, default: "" }, // as Meta returns it, e.g. "+91 98765 43210"
//     verifiedName: { type: String, default: "" },
//     accessTokenEnc: { type: String, select: false, default: null },
//     tokenKind: { type: String, enum: ["embedded", "manual"], default: "embedded" },
//     connectionMethod: { type: String, enum: ["embedded", "manual"], required: true },
//     status: { type: String, enum: ["connected", "error", "disconnected"], default: "connected" },
//     isDefault: { type: Boolean, default: false },

//     isCoexistence: { type: Boolean, default: false }, // number is ALSO used in the WhatsApp Business app
//     coexistence: {
//       syncRequestedAt: Date,
//       contactsSyncId: String,
//       historySyncId: String,
//       lastSyncError: String,
//       syncAttempts: { type: Number, default: 0 },
//     },

//     quality: { type: String, default: "UNKNOWN" }, // GREEN | YELLOW | RED | UNKNOWN
//     messagingTier: { type: String, default: "" }, // TIER_250 ...
//     dailyLimit: { type: Number, default: 250 }, // unique recipients / 24h (from tier); campaign sender respects it
//     nameStatus: { type: String, default: "" },

//     webhookSubscribed: { type: Boolean, default: false },
//     webhookOverrideActive: { type: Boolean, default: false },
//     webhookOverrideUrl: { type: String, default: "" },
//     lastWebhookAt: Date,

//     // sending is paused for this number (token problem, payment issue, lock). Cleared by a healthy check/reconnect.
//     sendPaused: { type: Boolean, default: false },
//     sendPausedReason: { type: String, default: "" },
//     sendPausedUntil: Date,
//     paymentIssue: { type: Boolean, default: false },

//     lastError: {
//       code: Number,
//       message: String,
//       at: Date,
//       reconnectRequired: { type: Boolean, default: false },
//     },
//     lastHealthAt: Date,
//     connectedAt: { type: Date, default: Date.now },
//   },
//   { timestamps: true }
// );

// // A phone number id can belong to exactly ONE organization on the whole platform.
// schema.index({ phoneNumberId: 1 }, { unique: true });
// schema.index({ orgId: 1, status: 1 });
// schema.index({ wabaId: 1 });

// schema.methods.toSafe = function toSafe() {
//   return {
//     id: String(this._id),
//     phoneNumberId: this.phoneNumberId,
//     wabaId: this.wabaId,
//     displayPhone: this.displayPhone,
//     verifiedName: this.verifiedName,
//     connectionMethod: this.connectionMethod,
//     status: this.status,
//     isDefault: this.isDefault,
//     isCoexistence: this.isCoexistence,
//     quality: this.quality,
//     messagingTier: this.messagingTier,
//     dailyLimit: this.dailyLimit,
//     webhookSubscribed: this.webhookSubscribed,
//     webhookOverrideActive: this.webhookOverrideActive,
//     sendPaused: this.sendPaused,
//     sendPausedReason: this.sendPausedReason,
//     paymentIssue: this.paymentIssue,
//     lastError: this.lastError?.message ? { code: this.lastError.code, message: this.lastError.message, at: this.lastError.at, reconnectRequired: !!this.lastError.reconnectRequired } : null,
//     lastHealthAt: this.lastHealthAt,
//     connectedAt: this.connectedAt,
//   };
// };

// module.exports = mongoose.model("WhatsAppNumber", schema);

const mongoose = require("mongoose");

/** One connected WhatsApp number of a customer. The access token is encrypted at rest and never selected by default. */
const schema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },
    phoneNumberId: { type: String, required: true },
    wabaId: { type: String, required: true },
    displayPhone: { type: String, default: "" }, // as Meta returns it, e.g. "+91 98765 43210"
    verifiedName: { type: String, default: "" },
    accessTokenEnc: { type: String, select: false, default: null },
    tokenKind: {
      type: String,
      enum: ["embedded", "manual"],
      default: "embedded",
    },
    connectionMethod: {
      type: String,
      enum: ["embedded", "manual"],
      required: true,
    },
    status: {
      type: String,
      enum: ["connected", "error", "disconnected"],
      default: "connected",
    },
    isDefault: { type: Boolean, default: false },

    isCoexistence: { type: Boolean, default: false }, // number is ALSO used in the WhatsApp Business app
    coexistence: {
      syncRequestedAt: Date,
      contactsSyncId: String,
      historySyncId: String,
      lastSyncError: String,
      syncAttempts: { type: Number, default: 0 },
    },

    quality: { type: String, default: "UNKNOWN" }, // GREEN | YELLOW | RED | UNKNOWN
    messagingTier: { type: String, default: "" }, // TIER_250 ...
    dailyLimit: { type: Number, default: 250 }, // unique recipients / 24h (from tier); campaign sender respects it
    nameStatus: { type: String, default: "" },

    webhookSubscribed: { type: Boolean, default: false },
    webhookOverrideActive: { type: Boolean, default: false },
    webhookOverrideUrl: { type: String, default: "" },
    lastWebhookAt: Date,

    // sending is paused for this number (token problem, payment issue, lock). Cleared by a healthy check/reconnect.
    sendPaused: { type: Boolean, default: false },
    sendPausedReason: { type: String, default: "" },
    sendPausedUntil: Date,
    paymentIssue: { type: Boolean, default: false },

    lastError: {
      code: Number,
      message: String,
      at: Date,
      reconnectRequired: { type: Boolean, default: false },
    },
    lastHealthAt: Date,
    connectedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

// A phone number id can belong to exactly ONE organization on the whole platform.
schema.index({ phoneNumberId: 1 }, { unique: true });
schema.index({ orgId: 1, status: 1 });
schema.index({ wabaId: 1 });

schema.methods.toSafe = function toSafe() {
  return {
    id: String(this._id),
    phoneNumberId: this.phoneNumberId,
    wabaId: this.wabaId,
    displayPhone: this.displayPhone,
    verifiedName: this.verifiedName,
    nameStatus: this.nameStatus,
    connectionMethod: this.connectionMethod,
    status: this.status,
    isDefault: this.isDefault,
    isCoexistence: this.isCoexistence,
    quality: this.quality,
    messagingTier: this.messagingTier,
    dailyLimit: this.dailyLimit,
    webhookSubscribed: this.webhookSubscribed,
    webhookOverrideActive: this.webhookOverrideActive,
    sendPaused: this.sendPaused,
    sendPausedReason: this.sendPausedReason,
    paymentIssue: this.paymentIssue,
    lastError: this.lastError?.message
      ? {
          code: this.lastError.code,
          message: this.lastError.message,
          at: this.lastError.at,
          reconnectRequired: !!this.lastError.reconnectRequired,
        }
      : null,
    lastHealthAt: this.lastHealthAt,
    connectedAt: this.connectedAt,
  };
};

module.exports = mongoose.model("WhatsAppNumber", schema);
