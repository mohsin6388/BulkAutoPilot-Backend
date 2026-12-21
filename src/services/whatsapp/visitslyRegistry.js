const crypto = require("crypto");
const axios = require("axios");
const env = require("../../config/env");
const logger = require("../../utils/logger");

async function register({ phoneNumberId, wabaId, label }) {
  const config = env.visitslyRegistry;

  if (!config?.url || !config?.secret) {
    return {
      registered: false,
      error: "Visitsly registry configuration missing",
    };
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    phoneNumberId: String(phoneNumberId),
    wabaId: String(wabaId),
    label: String(label || "BulkAutoPilot").slice(0, 120),
  });

  const path = new URL(config.url).pathname;

  const signature =
    "sha256=" +
    crypto
      .createHmac("sha256", config.secret)
      .update(`${timestamp}.POST.${path}.${body}`)
      .digest("hex");

  try {
    const response = await axios.post(config.url, body, {
      headers: {
        "Content-Type": "application/json",
        "X-BulkAutopilot-Timestamp": timestamp,
        "X-BulkAutopilot-Signature": signature,
      },
      timeout: 10000,
    });

    if (!response.data?.success) {
      throw new Error("Visitsly rejected route registration");
    }

    logger.info("[visitsly-registry] WhatsApp route registered", {
      phoneNumberId,
      wabaId,
    });

    return { registered: true };
  } catch (err) {
    logger.warn("[visitsly-registry] Registration failed", {
      phoneNumberId,
      wabaId,
      status: err.response?.status || null,
      error: String(err.message).slice(0, 180),
    });

    return {
      registered: false,
      error: "Visitsly route registration failed",
    };
  }
}

module.exports = { register };
