const { Contact, CampaignRecipient, Conversation } = require("../../models");

const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

const STOP_PHRASES = new Set([
  "stop", "stop all", "stopall", "unsubscribe", "unsub", "opt out", "optout", "opt-out", "cancel", "quit", "end", "remove me", "remove",
  "do not message", "dont message", "do not message me", "dont message me", "do not contact", "dont contact", "do not contact me", "dont contact me",
  "stop messaging", "stop messaging me", "stop sending", "stop sending messages", "stop texting", "stop promotions", "stop messages",
  "no more messages", "no more messages please", "leave me alone", "dont send me messages", "do not send me messages", "stop it",
  // common Hinglish
  "band karo", "stop karo", "mat bhejo", "message mat bhejo", "msg mat bhejo", "unsubscribe karo", "mujhe message mat bhejo",
]);
const START_PHRASES = new Set(["start", "subscribe", "unstop", "opt in", "optin", "resume", "start messages", "yes subscribe"]);

/** Exact-phrase matching only (so "please don't stop the offer" is NOT an opt-out). Returns "stop" | "start" | null */
function detectKeyword(text) {
  const n = norm(text);
  if (!n || n.split(" ").length > 5) return null;
  if (STOP_PHRASES.has(n)) return "stop";
  if (START_PHRASES.has(n)) return "start";
  const words = n.split(" ");
  // short imperative forms: "unsubscribe me", "stop messaging me please", "stop calling" (erring on the safe side for consent)
  if (words.length <= 4 && (words[0] === "unsubscribe" || words[0] === "optout" || (words[0] === "stop" && words.length >= 2))) return "stop";
  return null;
}

/** Marks the contact opted out and stops everything automatic for them. Idempotent. */
async function applyOptOut(orgId, contactId, source) {
  await Contact.updateOne({ _id: contactId, orgId, optedOut: { $ne: true } }, { $set: { optedOut: true, optedOutAt: new Date(), optOutSource: source } });
  await CampaignRecipient.updateMany({ orgId, contactId, "followUp.state": { $in: ["scheduled", "processing"] } }, { $set: { "followUp.state": "stopped", "followUp.stopReason": "opted_out" } });
  // still-queued campaign messages to this contact are skipped by the worker (it re-checks optedOut before every send)
  await Conversation.updateMany({ orgId, contactId }, { $set: { aiPaused: true, aiPausedReason: "opted_out", aiPendingAt: null } });
}

async function applyOptIn(orgId, contactId) {
  await Contact.updateOne({ _id: contactId, orgId }, { $set: { optedOut: false, optedOutAt: null, optOutSource: "" } });
  await Conversation.updateMany({ orgId, contactId, aiPausedReason: "opted_out" }, { $set: { aiPaused: false, aiPausedReason: "" } });
}

module.exports = { detectKeyword, applyOptOut, applyOptIn, norm, STOP_PHRASES };
