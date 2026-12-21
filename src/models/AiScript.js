const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    botName: { type: String, default: "Assistant", maxlength: 60 },
    gender: {
      type: String,
      enum: ["female", "male", "neutral"],
      default: "neutral",
    },
    instructions: {
      type: String,
      default: "",
      maxlength: Math.max(
        1500,
        parseInt(process.env.AI_SCRIPT_MAX_CHARS, 10) || 20000,
      ),
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
schema.index({ orgId: 1 }, { unique: true });
module.exports = mongoose.model("AiScript", schema);
