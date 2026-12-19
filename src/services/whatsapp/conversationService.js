const { Conversation, Message, Contact } = require("../../models");
const contactService = require("../contacts/contactService");
const { emitToOrg } = require("../../sockets/hub");

const preview = (m) => {
  if (m.text) return String(m.text).slice(0, 140);
  const labels = { image: "📷 Photo", video: "🎥 Video", audio: "🎤 Audio", document: "📄 Document", sticker: "Sticker", location: "📍 Location", button: "Button reply", list_reply: "List reply", template: "Template message" };
  return labels[m.type] || "Message";
};

/** One conversation per (contact, number). Race-safe through the unique index. */
async function getOrCreate(orgId, contact, numberId) {
  const filter = { orgId, contactId: contact._id, numberId };
  let c = await Conversation.findOne(filter);
  if (c) return c;
  try {
    return await Conversation.create({ ...filter, phone: contact.phone });
  } catch (err) {
    if (err?.code === 11000) return Conversation.findOne(filter);
    throw err;
  }
}

/** Store an inbound message idempotently. Returns { message, conversation, contact, duplicate }. */
async function recordInbound(orgId, numberId, { phone, name, wamid, type, text, media, interactive, timestamp }) {
  const contact = await contactService.findOrCreateInbound(orgId, phone, name);
  const conversation = await getOrCreate(orgId, contact, numberId);
  const when = timestamp ? new Date(Number(timestamp) * 1000) : new Date();
  let message;
  try {
    message = await Message.create({
      orgId, conversationId: conversation._id, contactId: contact._id, numberId,
      direction: "inbound", type, text: text || "", media, interactive, wamid, status: "received", statusRank: 0,
      category: "inbound", source: "inbound", waTimestamp: when, statDay: when.toISOString().slice(0, 10),
    });
  } catch (err) {
    if (err?.code === 11000) return { duplicate: true, contact, conversation };
    throw err;
  }
  await Conversation.updateOne({ _id: conversation._id }, {
    $set: { lastMessageAt: when, lastMessagePreview: preview(message), lastMessageDirection: "inbound", lastInboundAt: when, hasInbound: true, handled: false },
    $inc: { unreadCount: 1 },
  });
  await Contact.updateOne({ _id: contact._id }, { $set: { lastInboundAt: when } });
  const fresh = await Conversation.findById(conversation._id);
  emitToOrg(orgId, "message:new", { conversationId: String(conversation._id), message: serialize(message) });
  emitToOrg(orgId, "conversation:update", summary(fresh, contact));
  return { duplicate: false, message, conversation: fresh, contact };
}

/** Bookkeeping after we send something (manual, AI, campaign, follow-up). */
async function touchOutbound(conversationId, message, extraSet = {}) {
  await Conversation.updateOne({ _id: conversationId }, { $set: { lastMessageAt: new Date(), lastMessagePreview: preview(message), lastMessageDirection: "outbound", lastMessageStatus: message.status, ...extraSet } });
}

const serialize = (m) => ({
  id: String(m._id), conversationId: String(m.conversationId), direction: m.direction, type: m.type, text: m.text, media: m.media || undefined,
  interactive: m.interactive || undefined, status: m.status, errorCode: m.errorCode, errorMessage: m.errorMessage, source: m.source,
  category: m.category, templateName: m.templateName, createdAt: m.createdAt, sentAt: m.sentAt, deliveredAt: m.deliveredAt, readAt: m.readAt,
});

const summary = (c, contact) => ({
  id: String(c._id), contactId: String(c.contactId), phone: c.phone, name: contact?.name || "", lastMessagePreview: c.lastMessagePreview,
  lastMessageAt: c.lastMessageAt, lastMessageDirection: c.lastMessageDirection, lastMessageStatus: c.lastMessageStatus,
  unreadCount: c.unreadCount, aiPaused: c.aiPaused, aiPausedReason: c.aiPausedReason, handled: c.handled, hasInbound: c.hasInbound,
});

const windowOpen = (conv, now = new Date()) => !!conv?.lastInboundAt && now.getTime() - new Date(conv.lastInboundAt).getTime() < 24 * 3600 * 1000;

module.exports = { getOrCreate, recordInbound, touchOutbound, preview, serialize, summary, windowOpen };
