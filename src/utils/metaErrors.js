/**
 * Friendly messages for Meta (WhatsApp Cloud API) errors.
 * connectError(): errors while CONNECTING a number (embedded signup / manual).
 * sendError():    errors while SENDING a message (campaigns, replies).
 */
function metaFields(err) {
  const e = err?.response?.data?.error || err?.error || err || {};
  return {
    code: Number(e.code) || null,
    subcode: Number(e.error_subcode) || null,
    message: e.message || err?.message || "",
    detail: e.error_data?.details || e.error_user_msg || "",
    status: err?.response?.status || null,
    type: e.type || "",
  };
}

const CONNECT = {
  190: ["The WhatsApp access token is invalid or expired. Please reconnect WhatsApp.", true],
  102: ["The WhatsApp session expired. Please reconnect WhatsApp.", true],
  10: ["Permission missing. Reconnect and approve all WhatsApp permissions.", true],
  200: ["Permission missing. Reconnect and approve all WhatsApp permissions.", true],
  100: ["Meta rejected a value (check the Phone Number ID / WABA ID / code).", false],
  4: ["Meta rate limit reached. Please wait a few minutes and try again.", false],
  17: ["Meta rate limit reached. Please wait a few minutes and try again.", false],
  80008: ["Too many requests to WhatsApp. Please wait a few minutes.", false],
  131037: ["Your WhatsApp display name is waiting for approval in Meta Business Manager.", false],
  131031: ["This WhatsApp business account is locked or restricted by Meta. Check Business Manager.", true],
  131005: ["Meta denied access to this WhatsApp number. Check the permissions you granted.", true],
  133005: ["Wrong PIN. Enter the 6-digit two-step verification PIN of this number.", false],
  133006: ["This number must be verified first in WhatsApp Manager.", false],
  133008: ["Too many wrong PIN attempts. Wait a while and try again.", false],
  133009: ["The PIN was entered too quickly after a previous try. Wait a minute and retry.", false],
  133010: ["This phone number is not registered on WhatsApp Cloud API yet.", false],
  133015: ["The number was recently deleted/changed. Wait a few minutes and retry.", false],
  133016: ["Too many registration attempts for this number. Try again in 24 hours.", false],
  136025: ["This number could not be registered. Check it is not already on another WhatsApp account.", false],
  2388001: ["Could not exchange the Meta authorization code. Start the connection again.", false],
  368: ["Meta temporarily blocked this account for policy reasons.", false],
};

function connectError(err) {
  const f = metaFields(err);
  const hit = CONNECT[f.code] || CONNECT[f.subcode];
  if (hit) return { message: hit[0], reconnect: hit[1], code: f.code, subcode: f.subcode };
  if (f.status === 401) return { message: CONNECT[190][0], reconnect: true, code: f.code, subcode: f.subcode };
  return { message: f.message ? `Meta said: ${String(f.message).slice(0, 200)}` : "Could not reach WhatsApp. Please try again.", reconnect: false, code: f.code, subcode: f.subcode };
}

/**
 * kind: how the queue must react
 *  rate_limit  -> pause the sender briefly, do not burn an attempt
 *  quota       -> daily messaging limit hit, resume later
 *  fatal_pause -> number-level problem (token / locked / payment): stop sending for this number
 *  fail_fast   -> this recipient can never succeed (no retries)
 *  retry       -> transient, retry with backoff
 */
const SEND = {
  131026: { text: "Message undeliverable: the recipient is not on WhatsApp or cannot receive messages.", kind: "fail_fast" },
  131047: { text: "More than 24 hours since the customer last replied: only an approved template can be sent.", kind: "fail_fast" },
  131048: { text: "Sending paused: spam rate limit reached for this number.", kind: "fatal_pause" },
  131049: { text: "WhatsApp did not deliver this to protect user experience (marketing limit for this contact).", kind: "fail_fast" },
  131050: { text: "The customer opted out of marketing messages from your business.", kind: "fail_fast", optOut: true },
  131051: { text: "Unsupported message type.", kind: "fail_fast" },
  131056: { text: "Too many messages sent to this recipient too fast. Retrying later.", kind: "retry" },
  131042: { text: "Payment issue on your WhatsApp Business account. Fix billing in Meta Business Manager.", kind: "fatal_pause" },
  131031: { text: "Your WhatsApp business account is locked.", kind: "fatal_pause" },
  131030: { text: "The recipient number is not in the allowed list (test number).", kind: "fail_fast" },
  131037: { text: "Display name is not approved yet.", kind: "fatal_pause" },
  130429: { text: "WhatsApp throughput limit reached. Slowing down.", kind: "rate_limit" },
  131009: { text: "A parameter value is invalid for this template.", kind: "fail_fast" },
  132000: { text: "Template variable count does not match the template.", kind: "fail_fast" },
  132001: { text: "Template does not exist or is not approved in this language.", kind: "fail_fast" },
  132005: { text: "Translated template text is too long.", kind: "fail_fast" },
  132007: { text: "Template content violates a WhatsApp policy.", kind: "fail_fast" },
  132012: { text: "Template parameter format mismatch.", kind: "fail_fast" },
  132015: { text: "Template is paused because of low quality.", kind: "fail_fast" },
  132016: { text: "Template is disabled after repeated low quality.", kind: "fail_fast" },
  133010: { text: "This number is not registered on WhatsApp Cloud API.", kind: "fatal_pause" },
  190: { text: "WhatsApp access token expired. Reconnect WhatsApp.", kind: "fatal_pause", reconnect: true },
  102: { text: "WhatsApp session expired. Reconnect WhatsApp.", kind: "fatal_pause", reconnect: true },
  10: { text: "WhatsApp permission missing. Reconnect WhatsApp.", kind: "fatal_pause", reconnect: true },
  200: { text: "WhatsApp permission missing. Reconnect WhatsApp.", kind: "fatal_pause", reconnect: true },
  4: { text: "Meta API rate limit reached. Slowing down.", kind: "rate_limit" },
  17: { text: "Meta API rate limit reached. Slowing down.", kind: "rate_limit" },
  80007: { text: "Meta API rate limit reached. Slowing down.", kind: "rate_limit" },
  80008: { text: "WhatsApp rate limit reached. Slowing down.", kind: "rate_limit" },
  130472: { text: "Meta is running an experiment: this recipient cannot receive this marketing message.", kind: "fail_fast" },
  131021: { text: "Recipient and sender number are the same.", kind: "fail_fast" },
  131045: { text: "Phone number not registered / certificate mismatch.", kind: "fatal_pause" },
  131053: { text: "Media could not be downloaded/uploaded.", kind: "retry" },
  131057: { text: "Maintenance mode on this WhatsApp account. Retrying later.", kind: "retry" },
  1: { text: "Unknown Meta error. Retrying.", kind: "retry" },
  2: { text: "Meta service temporarily unavailable. Retrying.", kind: "retry" },
  368: { text: "Account temporarily blocked by Meta for policy reasons.", kind: "fatal_pause" },
};

/** Daily-limit style errors: Meta uses 131048 / 130429 / 80007 with quota text; keep an explicit hook. */
const QUOTA_RE = /(messaging limit|daily (message )?limit|tier)/i;

function sendError(err) {
  const f = metaFields(err);
  const ec = err?.code;
  // never reached Meta (DNS / refused): safe to retry. Timeouts / resets: Meta may have accepted the message -> uncertain.
  if (!err?.response && ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"].includes(ec)) return { kind: "retry", message: "Could not reach WhatsApp. Retrying.", code: null, uncertain: false };
  if (!err?.response && (["ECONNABORTED", "ECONNRESET", "ETIMEDOUT", "EPIPE"].includes(ec) || /timeout|network/i.test(err?.message || ""))) {
    return { kind: "retry", message: "The connection to WhatsApp dropped while sending. Delivery could not be confirmed.", code: null, uncertain: true };
  }
  let entry = SEND[f.code] || SEND[f.subcode];
  if (entry && entry.kind === "fatal_pause" && QUOTA_RE.test(f.message)) entry = { ...entry, kind: "quota" };
  if (entry) return { kind: entry.kind, message: entry.text, code: f.code, reconnect: !!entry.reconnect, optOut: !!entry.optOut, raw: f.message };
  if (f.status >= 500) return { kind: "retry", message: "WhatsApp had a temporary problem. Retrying.", code: f.code, raw: f.message };
  if (f.status === 429) return { kind: "rate_limit", message: "WhatsApp rate limit reached. Slowing down.", code: f.code, raw: f.message };
  if (f.status === 401) return { kind: "fatal_pause", message: SEND[190].text, code: 190, reconnect: true, raw: f.message };
  return { kind: "fail_fast", message: f.message ? `WhatsApp refused the message (${f.code || f.status || "error"}).` : "WhatsApp refused the message.", code: f.code, raw: f.message };
}

/** Codes meaning "the stored credentials are no longer usable" -> mark number as needing reconnect. */
const RECONNECT_CODES = new Set([190, 102, 10, 200, 131031, 131005, 133010, 368]);

module.exports = { metaFields, connectError, sendError, RECONNECT_CODES, SEND };
