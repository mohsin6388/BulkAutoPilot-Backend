const mongoose = require("mongoose");

/** One Razorpay order per checkout. The amount is decided by the SERVER (config/billingPlans.js), never by the browser. */
const schema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    plan: {
      type: String,
      enum: ["starter", "growth", "enterprise"],
      required: true,
    },
    months: { type: Number, enum: [1, 12], required: true },
    amount: { type: Number, required: true }, // paise
    currency: { type: String, default: "INR" },
    orderId: { type: String, required: true, unique: true },
    paymentId: { type: String },
    status: {
      type: String,
      enum: ["created", "paid", "failed"],
      default: "created",
      index: true,
    },
    paidAt: Date,
    method: String,
  },
  { timestamps: true },
);
schema.set("tenantScope", false); // webhooks run without a tenant context; every query filters orgId itself
module.exports = mongoose.model("Payment", schema);
