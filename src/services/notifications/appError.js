/**
 * Tells the workspace, in plain words, that something failed in the background (AI reply, delivery, ...).
 * The frontend shows it as a popup ("app:error"). At most one popup per workspace + key per minute.
 */
const { emitToOrg } = require("../../sockets/hub");

const COOLDOWN_MS = 60 * 1000;
const recent = new Map();

function reportError(orgId, { key, title, message }) {
  const id = `${orgId}:${key}`;
  const now = Date.now();
  if ((recent.get(id) || 0) > now) return;
  if (recent.size > 2000) recent.clear();
  recent.set(id, now + COOLDOWN_MS);
  emitToOrg(orgId, "app:error", { title, message });
}

/** Plain-language reason for an AI provider failure. */
function aiReason(err) {
  const status = err?.status || err?.response?.status;
  if ([400, 401, 403].includes(status)) return "The AI service rejected the request. Please check the AI API key on the server.";
  if (status === 404) return "The AI model set on the server is not available.";
  if (status === 429) return "The AI usage limit is reached. Please try again later or check the AI billing.";
  return "The AI could not write a reply right now. Please reply from the Inbox if it is urgent.";
}

module.exports = { reportError, aiReason };
