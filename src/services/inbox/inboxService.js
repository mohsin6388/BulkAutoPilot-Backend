const mongoose = require("mongoose");
const { Conversation, Message, Contact, Template, WhatsAppNumber } = require("../../models");
const ApiError = require("../../utils/ApiError");
const conversations = require("../whatsapp/conversationService");
const sendService = require("../whatsapp/sendService");
const meta = require("../whatsapp/metaClient");
const numbers = require("../whatsapp/numberService");
const { emitToOrg } = require("../../sockets/hub");

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const oid = (v) => new mongoose.Types.ObjectId(String(v));

async function list(orgId, { page, limit, filter, search, numberId }) {
  const q = { orgId };
  if (numberId) q.numberId = numberId;
  if (filter === "unread") q.unreadCount = { $gt: 0 };
  else if (filter === "ai_paused") q.aiPaused = true;
  else if (filter === "replied") q.hasInbound = true;
  else if (filter === "unhandled") { q.hasInbound = true; q.handled = false; }
  else if (filter === "handled") q.handled = true;
  if (search) {
    const s = String(search).trim().slice(0, 80);
    const digits = s.replace(/\D/g, "");
    const cf = [{ name: new RegExp(escapeRe(s), "i") }];
    if (digits.length >= 3) cf.push({ phone: new RegExp(escapeRe(digits)) });
    const ids = await Contact.find({ orgId, $or: cf }).select("_id").limit(500).lean();
    q.contactId = { $in: ids.map((i) => i._id) };
  }
  const [rows, total, unreadTotal] = await Promise.all([
    Conversation.find(q).sort({ lastMessageAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Conversation.countDocuments(q),
    Conversation.countDocuments({ orgId, unreadCount: { $gt: 0 } }),
  ]);
  const contacts = await Contact.find({ orgId, _id: { $in: rows.map((r) => r.contactId) } }).select("name phone tags optedOut").lean();
  const byId = new Map(contacts.map((c) => [String(c._id), c]));
  return {
    items: rows.map((c) => ({ ...conversations.summary(c, byId.get(String(c.contactId))), tags: byId.get(String(c.contactId))?.tags || [], optedOut: !!byId.get(String(c.contactId))?.optedOut, windowOpen: conversations.windowOpen(c) })),
    page, limit, total, pages: Math.ceil(total / limit), unreadTotal,
  };
}

async function getConversation(orgId, id) {
  const c = await Conversation.findOne({ _id: id, orgId });
  if (!c) throw ApiError.notFound("Conversation not found.");
  return c;
}

async function detail(orgId, id) {
  const c = await getConversation(orgId, id);
  const contact = await Contact.findOne({ _id: c.contactId, orgId });
  return { ...conversations.summary(c, contact), windowOpen: conversations.windowOpen(c), windowClosesAt: c.lastInboundAt ? new Date(new Date(c.lastInboundAt).getTime() + 24 * 3600 * 1000) : null, aiReplyCount: c.aiReplyCount, language: c.language?.code || null, contact: contact?.toSafe() };
}

/** Oldest-first page of messages. `before` = message id cursor for loading older ones. */
async function messages(orgId, id, { before, limit }) {
  await getConversation(orgId, id);
  const q = { orgId, conversationId: id };
  if (before) q._id = { $lt: oid(before) };
  const rows = await Message.find(q).sort({ _id: -1 }).limit(limit);
  return { items: rows.reverse().map(conversations.serialize), hasMore: rows.length === limit };
}

async function markRead(org, id) {
  const c = await getConversation(org._id, id);
  await Conversation.updateOne({ _id: c._id }, { $set: { unreadCount: 0 } });
  emitToOrg(org._id, "conversation:read", { conversationId: String(c._id) });
  // best-effort blue ticks on the customer's side
  const last = await Message.findOne({ orgId: org._id, conversationId: c._id, direction: "inbound", wamid: { $type: "string" } }).sort({ _id: -1 }).select("wamid").lean();
  if (last?.wamid && Date.now() - new Date(c.lastInboundAt || 0).getTime() < 24 * 3600 * 1000) {
    const creds = await numbers.getCredentials(c.numberId, org._id);
    if (creds?.token) meta.markRead(creds.number.phoneNumberId, last.wamid, creds.token).catch(() => {});
  }
  return { unreadCount: 0 };
}

async function setHandled(org, id, handled) {
  const c = await Conversation.findOneAndUpdate({ _id: id, orgId: org._id }, { $set: { handled, ...(handled ? { unreadCount: 0 } : {}) } }, { new: true });
  if (!c) throw ApiError.notFound("Conversation not found.");
  emitToOrg(org._id, "conversation:update", { id: String(c._id), handled });
  return { handled: c.handled };
}

async function setAiPaused(org, id, paused) {
  const upd = paused
    ? { aiPaused: true, aiPausedReason: "manual", aiPendingAt: null }
    : { aiPaused: false, aiPausedReason: "", aiFailures: 0 };
  const c = await Conversation.findOneAndUpdate({ _id: id, orgId: org._id }, { $set: upd }, { new: true });
  if (!c) throw ApiError.notFound("Conversation not found.");
  const contact = await Contact.findOne({ _id: c.contactId, orgId: org._id }).select("optedOut").lean();
  if (!paused && contact?.optedOut) {
    await Conversation.updateOne({ _id: c._id }, { $set: { aiPaused: true, aiPausedReason: "opted_out" } });
    throw ApiError.badRequest("This contact opted out. The AI cannot message them.", null, "OPTED_OUT");
  }
  emitToOrg(org._id, "conversation:update", { id: String(c._id), aiPaused: c.aiPaused });
  return { aiPaused: c.aiPaused, aiPausedReason: c.aiPausedReason };
}

/** Manual reply: free text inside the 24h window, an approved template otherwise. Pauses the AI for this chat (human took over). */
async function reply(org, user, id, { text, templateId, params = [], headerParams = [] }) {
  const conv = await getConversation(org._id, id);
  const contact = await Contact.findOne({ _id: conv.contactId, orgId: org._id });
  if (!contact) throw ApiError.notFound("Contact not found.");
  if (contact.optedOut) throw ApiError.badRequest("This contact opted out of messages.", null, "OPTED_OUT");
  const number = await WhatsAppNumber.findOne({ _id: conv.numberId, orgId: org._id, status: { $ne: "disconnected" } });
  if (!number) throw ApiError.badRequest("The WhatsApp number of this chat is not connected.", null, "NO_WHATSAPP");
  let msg;
  if (templateId) {
    const tpl = await Template.findOne({ _id: templateId, orgId: org._id });
    if (!tpl || tpl.status !== "APPROVED") throw ApiError.badRequest("Choose an approved template.", null, "TEMPLATE_NOT_APPROVED");
    if (params.length < tpl.variableCount) throw ApiError.badRequest(`This template needs ${tpl.variableCount} value(s).`);
    msg = await sendService.sendTemplateManual({ org, number, conversation: conv, contact, tpl, params: params.slice(0, tpl.variableCount), headerParams, sentBy: user._id });
  } else {
    msg = await sendService.sendFreeText({ org, number, conversation: conv, contact, text, source: "manual", sentBy: user._id });
  }
  await Conversation.updateOne({ _id: conv._id }, { $set: { aiPaused: true, aiPausedReason: "human_takeover", aiPendingAt: null, handled: false, unreadCount: 0 } });
  return conversations.serialize(msg);
}

async function unreadCount(orgId) {
  const [conversationsUnread, agg] = await Promise.all([Conversation.countDocuments({ orgId, unreadCount: { $gt: 0 } }), Conversation.aggregate([{ $match: { orgId } }, { $group: { _id: null, n: { $sum: "$unreadCount" } } }])]);
  return { conversations: conversationsUnread, messages: agg[0]?.n || 0 };
}

module.exports = { list, detail, messages, markRead, setHandled, setAiPaused, reply, unreadCount };
