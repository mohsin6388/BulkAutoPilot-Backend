const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", required: true },
    botName: { type: String, default: "Assistant", maxlength: 60 },
    gender: { type: String, enum: ["female", "male", "neutral"], default: "neutral" },
    instructions: { type: String, default: "", maxlength: 1500 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);
schema.index({ orgId: 1 }, { unique: true });
module.exports = mongoose.model("AiScript", schema);
