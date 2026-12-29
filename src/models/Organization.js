const mongoose = require("mongoose");

const orgSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    country: { type: String, default: "IN", uppercase: true }, // default country for phone normalization
    timezone: { type: String, default: "Asia/Kolkata" },

    lifetimeFreeAccess: { type: Boolean, default: false },
    plan: { type: String, enum: ["trial", "starter", "growth", "enterprise"], default: "trial" },
    trialEndsAt: Date,
    planExpiresAt: { type: Date, default: null }, // null = no expiry (paid plans are set manually until billing exists)
    limitOverrides: { type: mongoose.Schema.Types.Mixed, default: {} }, // operator-set per-org limit overrides

    // MASTER automation switch: false = no AI replies and no automatic follow-ups.
    // Manual replies and manually started campaigns always keep working.
    automationEnabled: { type: Boolean, default: true },
    automationChangedAt: Date,
    automationChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    // Daily window in which bulk campaigns and follow-ups may be sent (org timezone). Disabled by default.
    sendWindow: {
      enabled: { type: Boolean, default: false },
      start: { type: String, default: "09:00" },
      end: { type: String, default: "20:00" },
    },

    // Exact counters (atomic $inc). Dashboard reads these instead of counting millions of documents.
    counters: {
      contacts: { type: Number, default: 0, min: 0 },
      messagesSentTotal: { type: Number, default: 0 },
      aiReplies: { type: Number, default: 0 },
      campaignsTotal: { type: Number, default: 0 },
      teamMembers: { type: Number, default: 1 },
    },
    // trial: lifetime totals; paid plans: rolled over at the start of every month (usage.month)
    usage: {
      month: { type: String, default: "" },
      campaigns: { type: Number, default: 0 },
      bulkMessages: { type: Number, default: 0 },
    },

    // Clean boundary for payments (Razorpay later). Nothing here is read by the sending path.
    billing: {
      provider: { type: String, default: "none" },
      customerId: String,
      subscriptionId: String,
      status: { type: String, default: "none" },
      currentPeriodEnd: Date,
    },
  },
  { timestamps: true }
);

orgSchema.set("tenantScope", false);
orgSchema.index({ ownerId: 1 });
orgSchema.index({ plan: 1, trialEndsAt: 1 });

module.exports = mongoose.model("Organization", orgSchema);
