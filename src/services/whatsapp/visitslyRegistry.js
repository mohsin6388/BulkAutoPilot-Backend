const crypto = require("crypto");
const axios = require("axios");
const env = require("../../config/env");
const logger = require("../../utils/logger");

async function register({ phoneNumberId, wabaId, label }) {
  const config = env.visitslyRegistry;

  if (!config?.url || !config?.secret) {
    return {
      registered: false,
      error: "Incoming messages are not set up: BULKAUTOPILOT_REGISTRY_URL or BULKAUTOPILOT_REGISTRY_SECRET is missing on the server.",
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

    const status = err.response?.status;
    const reason =
      status === 409
        ? "This number is already connected in Visitsly. Disconnect it there, or use another number."
        : status === 401
          ? "Visitsly rejected the secret. BULKAUTOPILOT_REGISTRY_SECRET must be the same on both servers (and both server clocks correct)."
          : status === 404
            ? "Visitsly route API not found. Check BULKAUTOPILOT_REGISTRY_URL, and that BULKAUTOPILOT_REGISTRY_SECRET is set on Visitsly."
            : "Could not reach Visitsly, so incoming messages will not arrive yet. Use 'Check connection' to try again.";

    return { registered: false, error: reason };
  }
}

module.exports = { register };
