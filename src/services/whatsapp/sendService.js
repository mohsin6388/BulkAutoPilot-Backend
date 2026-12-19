/**
 * The ONE place that talks to Meta to send customer-visible messages (manual replies, AI replies, campaigns, follow-ups).
 * Records the Message, updates the conversation, the daily rollup and the exact counters.
 */
const { Message, Conversation, Contact, WhatsAppNumber } = require("../../models");
const meta = require("./metaClient");
const numbers = require("./numberService");
const conversations = require("./conversationService");
const stats = require("./statService");
const ApiError = require("../../utils/ApiError");
const { sendError } = require("../../utils/metaErrors");
const { emitToOrg } = require("../../sockets/hub");

const day = (d = new Date()) => d.toISOString().slice(0, 10);

async function loadCreds(number) {
  const creds = await numbers.getCredentials(number._id, number.orgId);
  if (!creds || !creds.token) throw ApiError.badRequest("WhatsApp is not connected properly. Please reconnect your number.", null, "RECONNECT_REQUIRED");
  return creds;
}

/** Turns a raw Meta/axios error into an ApiError with a friendly message (flags the number on credential errors). */
async function toApiError(err, number) {
  if (err?.isOperational) return err;
  const f = sendError(err);
  if (f.reconnect || f.kind === "fatal_pause") await numbers.flagRuntimeError(number._id, number.orgId, { code: f.code, message: f.message, reconnect: f.reconnect });
  const status = f.kind === "rate_limit" ? 429 : f.kind === "retry" ? 502 : 422;
  return new ApiError(status, f.message, { metaCode: f.code, kind: f.kind }, f.reconnect ? "RECONNECT_REQUIRED" : "SEND_FAILED");
}

/** Free-form text. Only allowed inside the 24h customer-service window. */
async function sendFreeText({ org, number, conversation, contact, text, source = "manual", sentBy = null, aiProvider = null }) {
  if (!conversations.windowOpen(conversation)) {
    throw new ApiError(422, "More than 24 hours have passed since this customer last wrote. Send an approved template message instead.", null, "OUTSIDE_WINDOW");
  }
  if (number.sendPaused && number.lastError?.reconnectRequired) throw ApiError.badRequest("WhatsApp needs to be reconnected before you can send.", null, "RECONNECT_REQUIRED");
  const creds = await loadCreds(number);
  let res;
  try {
    res = await meta.sendText(number.phoneNumberId, contact.phone, text, creds.token);
  } catch (err) { throw await toApiError(err, number); }
  const wamid = res?.messages?.[0]?.id;
  const now = new Date();
  const msg = await Message.create({
    orgId: org._id, conversationId: conversation._id, contactId: contact._id, numberId: number._id, direction: "outbound", type: "text", text,
    wamid, status: "sent", statusRank: 1, category: "service", source, sentBy: sentBy || undefined, aiProvider: aiProvider || undefined, sentAt: now, statDay: day(now),
  });
  await conversations.touchOutbound(conversation._id, msg, { lastMessageStatus: "sent" });
  await Contact.updateOne({ _id: contact._id }, { $set: { lastOutboundAt: now } });
  await stats.countSent(org._id, "service", { when: now });
  emitToOrg(org._id, "message:new", { conversationId: String(conversation._id), message: conversations.serialize(msg) });
  return msg;
}

/** Variables resolved for one template send. */
function templateComponents(tpl, { params = [], headerParams = [], headerMediaUrl }) {
  return meta.buildTemplateComponents({
    headerFormat: tpl.header?.format,
    headerMediaUrl: headerMediaUrl || tpl.header?.mediaUrl,
    headerParams,
    bodyParams: params,
  });
}

/**
 * Send an approved template. Throws the RAW Meta error (callers classify it with utils/metaErrors.sendError).
 * On success stores the Message (idempotent per recipientId) and bumps counters.
 */
async function deliverTemplate({ org, number, token, contact, conversation = null, tpl, params = [], headerParams = [], headerMediaUrl, source, campaignId, recipientId, sentBy }) {
  const components = templateComponents(tpl, { params, headerParams, headerMediaUrl });
  const res = await meta.sendTemplate(number.phoneNumberId, contact.phone, { name: tpl.name, language: tpl.language, components }, token);
  const wamid = res?.messages?.[0]?.id;
  const now = new Date();
  const conv = conversation || (await conversations.getOrCreate(org._id, contact, number._id));
  const category = String(tpl.category || "marketing").toLowerCase();
  let msg;
  try {
    msg = await Message.create({
      orgId: org._id, conversationId: conv._id, contactId: contact._id, numberId: number._id, direction: "outbound", type: "template",
      text: renderBody(tpl, params), wamid, status: "sent", statusRank: 1, category, source, campaignId, recipientId, templateName: tpl.name,
      sentBy: sentBy || undefined, sentAt: now, statDay: day(now),
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    msg = await Message.findOne({ orgId: org._id, $or: [{ wamid }, ...(recipientId ? [{ recipientId }] : [])] });
  }
  await conversations.touchOutbound(conv._id, msg, { lastMessageStatus: "sent" });
  await Contact.updateOne({ _id: contact._id }, { $set: { lastOutboundAt: now } });
  await stats.countSent(org._id, category, { campaign: source === "campaign", when: now });
  emitToOrg(org._id, "message:new", { conversationId: String(conv._id), message: conversations.serialize(msg) });
  return { wamid, message: msg, conversation: conv };
}

function renderBody(tpl, params = []) {
  let t = String(tpl.body?.text || "");
  params.forEach((p, i) => { t = t.replace(new RegExp(`\\{\\{\\s*${i + 1}\\s*\\}\\}`, "g"), () => String(p)); });
  return t;
}

/** Manual template message from the inbox (used outside the 24h window). Friendly errors. */
async function sendTemplateManual({ org, number, conversation, contact, tpl, params, headerParams, sentBy }) {
  if (number.sendPaused && number.lastError?.reconnectRequired) throw ApiError.badRequest("WhatsApp needs to be reconnected before you can send.", null, "RECONNECT_REQUIRED");
  if (contact.optedOut) throw ApiError.badRequest("This contact opted out of messages.", null, "OPTED_OUT");
  const creds = await loadCreds(number);
  try {
    const r = await deliverTemplate({ org, number, token: creds.token, contact, conversation, tpl, params, headerParams, source: "manual", sentBy });
    return r.message;
  } catch (err) { throw await toApiError(err, number); }
}

module.exports = { sendFreeText, deliverTemplate, sendTemplateManual, templateComponents, renderBody, toApiError, loadCreds };
