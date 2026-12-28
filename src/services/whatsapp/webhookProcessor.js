/**
 * Processes verified webhook payloads (already stored in WebhookInbox, Meta already got its 200).
 * Handles: inbound messages (text/image/document/audio/video/buttons/list replies), status updates
 * (sent/delivered/read/failed, out-of-order safe), template status updates, opt-out keywords, duplicate ids,
 * coexistence events and account updates. Everything is idempotent so the sweeper can safely retry.
 */
const { WhatsAppNumber, Message, Conversation, Contact, CampaignRecipient, Campaign, Template } = require("../../models");
const orgCache = require("../org/orgCache");
const tenantContext = require("../../context/tenantContext");
const logger = require("../../utils/logger");
const { maskPhone } = require("../../utils/mask");
const { normalizePhone } = require("../../utils/phone");
const { sendError } = require("../../utils/metaErrors");
const conversations = require("./conversationService");
const contactService = require("../contacts/contactService");
const optOut = require("./optOut");
const leads = require("../leads/leadService");
const stats = require("./statService");
const numbers = require("./numberService");
const { notify } = require("../notifications/notificationService");
const { emitToOrg } = require("../../sockets/hub");
const planService = require("../org/planService");
const { reportError } = require("../notifications/appError");

class RetryLater extends Error {
  constructor(m) { super(m); this.retryLater = true; }
}

const STATUS_RANK = Message.STATUS_RANK;
const digits = (s) => String(s || "").replace(/\D/g, "");

// ───────────── routing ─────────────
async function processPayload(payload) {
  if (!payload || payload.object !== "whatsapp_business_account") return;
  let retry = null;
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      try {
        await processChange(entry, change);
      } catch (err) {
        if (err.retryLater) retry = err; // keep processing the rest, retry this item later
        else logger.error("[webhook] change failed", { field: change?.field, error: err.message });
      }
    }
  }
  if (retry) throw retry;
}

async function processChange(entry, change) {
  const value = change.value || {};
  switch (change.field) {
    case "messages": return handleMessages(value);
    case "message_template_status_update": return handleTemplateStatus(entry, value);
    case "smb_message_echoes": return handleEchoes(value);
    case "history": return handleHistory(value);
    case "smb_app_state_sync": return handleStateSync(value);
    case "account_update": return handleAccountUpdate(entry, value);
    case "phone_number_quality_update": return handleQualityUpdate(entry, value);
    default: return undefined; // unknown fields are ignored on purpose
  }
}

/** Unknown / disconnected numbers are ignored safely (return null). Runs fn inside the org's tenant context. */
async function withNumber(phoneNumberId, fn) {
  if (!phoneNumberId) return null;
  const number = await tenantContext.runUnscoped(() => WhatsAppNumber.findOne({ phoneNumberId: String(phoneNumberId) }));
  if (!number || number.status === "disconnected") return null;
  const org = await orgCache.getOrg(number.orgId);
  if (!org) return null;
  await WhatsAppNumber.updateOne({ _id: number._id }, { $set: { lastWebhookAt: new Date() } }).catch(() => {});
  return tenantContext.run(org, () => fn(number, org));
}

// ───────────── inbound + statuses ─────────────
function parseInbound(m) {
  const base = { wamid: m.id, phone: digits(m.from), timestamp: m.timestamp, type: m.type || "unknown", text: "" };
  switch (m.type) {
    case "text": return { ...base, text: m.text?.body || "" };
    case "image": case "video": case "audio": case "document": case "sticker": {
      const x = m[m.type] || {};
      return { ...base, text: x.caption || "", media: { id: x.id, mimeType: x.mime_type, filename: x.filename, caption: x.caption } };
    }
    case "button": return { ...base, type: "button", text: m.button?.text || "", interactive: { id: m.button?.payload, title: m.button?.text } };
    case "interactive": {
      const r = m.interactive?.button_reply || m.interactive?.list_reply || {};
      return { ...base, type: m.interactive?.type === "list_reply" ? "list_reply" : "button", text: r.title || "", interactive: { id: r.id, title: r.title } };
    }
    case "location": return { ...base, text: [m.location?.name, m.location?.address].filter(Boolean).join(" - ") };
    case "reaction": return null; // reactions are not conversation turns
    default: return base;
  }
}

async function handleMessages(value) {
  const phoneNumberId = value.metadata?.phone_number_id;
  await withNumber(phoneNumberId, async (number, org) => {
    const names = {};
    for (const c of value.contacts || []) if (c.wa_id) names[digits(c.wa_id)] = c.profile?.name || "";
    for (const m of value.messages || []) {
      const parsed = parseInbound(m);
      if (!parsed || !parsed.phone || !parsed.wamid) continue;
      try { await handleInbound(org, number, parsed, names[parsed.phone]); }
      catch (err) { logger.error("[webhook] inbound failed", { phone: maskPhone(parsed.phone), error: err.message }); throw err; }
    }
    for (const s of value.statuses || []) await handleStatus(org, number, s);
  });
}

async function handleInbound(org, number, p, profileName) {
  const rec = await conversations.recordInbound(org._id, number._id, { ...p, name: profileName });
  if (rec.duplicate) return; // Meta retried: already stored
  const { contact, conversation, message } = rec;
  const at = message.waTimestamp || new Date();

  await stats.bump(org._id, { inbound: 1 }, at);
  await markCampaignReply(org._id, contact._id, at);
  await leads.onReply(org._id, contact, conversation, { text: p.text || conversations.preview(message), at });

  // opt-out / opt-in keywords
  const kw = ["text", "button", "list_reply"].includes(p.type) ? optOut.detectKeyword(p.text) : null;
  if (kw === "stop") {
    await optOut.applyOptOut(org._id, contact._id, "keyword");
    await sendOptConfirmation(org, number, conversation, contact, "stop");
    return;
  }
  if (kw === "start") {
    await optOut.applyOptIn(org._id, contact._id);
    await sendOptConfirmation(org, number, conversation, contact, "start");
    return;
  }
  if (contact.optedOut) return; // opted-out contacts never get AI replies

  // ask the AI worker to answer after the debounce window (only if automation is on)
  if (org.automationEnabled !== false && !conversation.aiPaused && planService.subscriptionState(org).state === "active") {
    await Conversation.updateOne({ _id: conversation._id, aiPaused: { $ne: true } }, { $set: { aiPendingAt: new Date() } });
  }
}

/** First reply after a campaign message: mark the recipient as replied (once) and stop its follow-ups. */
async function markCampaignReply(orgId, contactId, at) {
  const r = await CampaignRecipient.findOneAndUpdate(
    { orgId, contactId, repliedAt: null, status: { $in: ["sent", "delivered", "read"] }, sentAt: { $gte: new Date(at.getTime() - 7 * 86400000) } },
    { $set: { repliedAt: at }, },
    { sort: { sentAt: -1 }, new: true }
  );
  if (r) await Campaign.updateOne({ _id: r.campaignId, orgId }, { $inc: { "counters.replied": 1 } });
  // any scheduled follow-up of this contact stops once they answer
  await CampaignRecipient.updateMany({ orgId, contactId, "followUp.state": { $in: ["scheduled", "processing"] } }, { $set: { "followUp.state": "stopped", "followUp.stopReason": "replied" } });
}

async function sendOptConfirmation(org, number, conversation, contact, kind) {
  try {
    const { sendFreeText } = require("./sendService");
    const text = kind === "stop"
      ? "You have been unsubscribed and will not receive further messages. Reply START to subscribe again."
      : "You are subscribed again. Thank you!";
    await sendFreeText({ org, number, conversation, contact, text, source: "system" });
  } catch (err) {
    logger.warn("[webhook] opt-out confirmation not sent", { error: err.message });
  }
}

async function handleStatus(org, number, s) {
  const wamid = s.id;
  const status = s.status; // sent | delivered | read | failed
  if (!wamid || !(status in STATUS_RANK)) return;
  const when = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
  const rank = STATUS_RANK[status];
  const err0 = (s.errors || [])[0];

  const set = { status, statusRank: rank };
  if (status === "sent") set.sentAt = when;
  if (status === "delivered") set.deliveredAt = when;
  if (status === "read") set.readAt = when;
  if (status === "failed") { set.failedAt = when; set.errorCode = err0?.code; set.errorMessage = String(err0?.message || err0?.title || "Delivery failed").slice(0, 300); }
  // out-of-order safe: only move forward; a failure only counts before the message was delivered
  const guard = status === "failed" ? { statusRank: { $lt: 2 } } : { statusRank: { $lt: rank } };
  const before = await Message.findOneAndUpdate({ orgId: org._id, wamid, ...guard }, { $set: set }, { new: false });

  if (!before) {
    const exists = await Message.findOne({ orgId: org._id, wamid }).select("_id").lean();
    if (!exists) {
      // our own send may still be committing its wamid: retry shortly (bounded by the inbox sweeper)
      throw new RetryLater("status for a message not stored yet");
    }
    return; // already at an equal / later status
  }
  const oldRank = before.statusRank || 0;

  // MessageStat rollup
  const inc = {};
  if (rank >= 2 && status !== "failed" && oldRank < 2) inc.delivered = 1;
  if (status === "read" && oldRank < 3) { inc.read = 1; }
  if (status === "failed") inc.failed = 1;
  if (Object.keys(inc).length) await stats.bump(org._id, inc, when);

  // campaign recipient + counters
  if (before.recipientId) await applyRecipientStatus(org._id, before, status, rank, oldRank, when, err0);
  if (before.conversationId) await Conversation.updateOne({ _id: before.conversationId, lastMessageDirection: "outbound" }, { $set: { lastMessageStatus: status } });
  emitToOrg(org._id, "message:status", { conversationId: String(before.conversationId), messageId: String(before._id), status, errorCode: err0?.code });

  if (status === "failed" && err0?.code) await handleFailureSideEffects(org, number, before, err0);
}

async function applyRecipientStatus(orgId, msg, status, rank, oldRank, when, err0) {
  const recSet = { status };
  const campInc = {};
  if (status === "delivered") { recSet.deliveredAt = when; if (oldRank < 2) campInc["counters.delivered"] = 1; }
  if (status === "read") {
    recSet.readAt = when;
    if (oldRank < 2) { campInc["counters.delivered"] = 1; recSet.deliveredAt = when; }
    if (oldRank < 3) campInc["counters.read"] = 1;
  }
  if (status === "failed") {
    recSet.errorCode = err0?.code; recSet.errorMessage = String(err0?.message || err0?.title || "Delivery failed").slice(0, 300);
    campInc["counters.failed"] = 1;
  }
  if (status === "sent") return; // recipient already marked sent by the sender
  const upd = await CampaignRecipient.updateOne({ _id: msg.recipientId, orgId, status: { $in: ["sent", "delivered", "read", "processing"] } }, { $set: recSet });
  if (upd.modifiedCount && Object.keys(campInc).length && msg.campaignId) await Campaign.updateOne({ _id: msg.campaignId, orgId }, { $inc: campInc });
}

async function handleFailureSideEffects(org, number, msg, err) {
  const f = sendError({ response: { data: { error: { code: err.code, message: err.message } } } });
  // campaign failures are listed on the campaign page; a popup per recipient would only be noise
  if (!msg.campaignId) reportError(org._id, { key: `delivery:${err.code}`, title: "Message not delivered", message: f.message });
  if (f.optOut) await Contact.updateOne({ _id: msg.contactId, orgId: org._id }, { $set: { optedOut: true, optedOutAt: new Date(), optOutSource: "meta_131050" } });
  if (f.kind === "fatal_pause" || f.reconnect || Number(err.code) === 131042) await numbers.flagRuntimeError(number._id, org._id, { code: err.code, message: f.message, reconnect: f.reconnect });
}

// ───────────── templates ─────────────
const TEMPLATE_STATUS = { APPROVED: "APPROVED", REJECTED: "REJECTED", PENDING: "PENDING", PAUSED: "PAUSED", DISABLED: "DISABLED", FLAGGED: "FLAGGED", IN_APPEAL: "IN_APPEAL", PENDING_DELETION: "DISABLED", REINSTATED: "APPROVED" };

async function handleTemplateStatus(entry, v) {
  const wabaId = String(entry.id || "");
  const status = TEMPLATE_STATUS[String(v.event || "").toUpperCase()];
  if (!status || !v.message_template_name) return;
  const query = { wabaId, name: v.message_template_name, ...(v.message_template_language ? { language: v.message_template_language } : {}) };
  const templates = await tenantContext.runUnscoped(() => Template.find(query));
  for (const t of templates) {
    const prev = t.status;
    const reason = status === "REJECTED" ? String(v.reason && v.reason !== "NONE" ? v.reason : "Rejected by Meta").slice(0, 300) : "";
    await Template.updateOne({ _id: t._id }, { $set: { status, rejectedReason: reason, metaTemplateId: v.message_template_id ? String(v.message_template_id) : t.metaTemplateId, lastSyncedAt: new Date() } });
    if (prev !== status && ["APPROVED", "REJECTED"].includes(status)) {
      await notify(t.orgId, {
        type: status === "APPROVED" ? "template_approved" : "template_rejected",
        title: status === "APPROVED" ? `Template approved: ${t.name}` : `Template rejected: ${t.name}`,
        body: status === "REJECTED" ? reason : "You can use it in campaigns now.", link: `/templates/${t._id}`, dedupeKey: `tpl:${t._id}:${status}`,
      });
    }
  }
}

// ───────────── coexistence / account events ─────────────
async function handleEchoes(v) {
  await withNumber(v.metadata?.phone_number_id, async (number, org) => {
    for (const e of v.message_echoes || []) {
      const phone = digits(e.to);
      if (!phone || !e.id) continue;
      const contact = await contactService.findOrCreateInbound(org._id, phone, "");
      const conv = await conversations.getOrCreate(org._id, contact, number._id);
      const when = e.timestamp ? new Date(Number(e.timestamp) * 1000) : new Date();
      try {
        const m = await Message.create({
          orgId: org._id, conversationId: conv._id, contactId: contact._id, numberId: number._id, direction: "outbound",
          type: e.type || "text", text: e.text?.body || "", wamid: e.id, status: "sent", statusRank: 1, category: "service", source: "phone_app",
          sentAt: when, waTimestamp: when, statDay: when.toISOString().slice(0, 10),
        });
        await Conversation.updateOne({ _id: conv._id }, { $set: { lastMessageAt: when, lastMessagePreview: conversations.preview(m), lastMessageDirection: "outbound", aiPaused: true, aiPausedReason: "human_takeover", aiPendingAt: null } });
        emitToOrg(org._id, "message:new", { conversationId: String(conv._id), message: conversations.serialize(m) });
      } catch (err) { if (err?.code !== 11000) throw err; }
    }
  });
}

async function handleHistory(v) {
  await withNumber(v.metadata?.phone_number_id, async (number, org) => {
    let imported = 0;
    for (const h of v.history || []) {
      if (h.errors?.length) { await WhatsAppNumber.updateOne({ _id: number._id }, { $set: { "coexistence.lastSyncError": String(h.errors[0].message || "History sharing declined").slice(0, 200) } }); continue; }
      for (const thread of h.threads || []) {
        const phone = digits(thread.id);
        if (!phone || imported > 20000) continue;
        const contact = await contactService.findOrCreateInbound(org._id, phone, "");
        const conv = await conversations.getOrCreate(org._id, contact, number._id);
        let last = null;
        for (const m of thread.messages || []) {
          const when = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
          const inbound = digits(m.from) === phone;
          try {
            await Message.create({
              orgId: org._id, conversationId: conv._id, contactId: contact._id, numberId: number._id, direction: inbound ? "inbound" : "outbound",
              type: m.type || "text", text: m.text?.body || m.caption || "", wamid: m.id, status: inbound ? "received" : "sent", statusRank: inbound ? 0 : 1,
              category: inbound ? "inbound" : "service", source: inbound ? "inbound" : "phone_app", waTimestamp: when, statDay: when.toISOString().slice(0, 10),
            });
            imported += 1;
            if (!last || when > last.when) last = { when, text: m.text?.body || "", inbound };
          } catch (err) { if (err?.code !== 11000) throw err; }
        }
        if (last) await Conversation.updateOne({ _id: conv._id, lastMessageAt: { $lte: last.when } }, { $set: { lastMessageAt: last.when, lastMessagePreview: String(last.text).slice(0, 140), lastMessageDirection: last.inbound ? "inbound" : "outbound", aiPaused: true, aiPausedReason: "imported_history" } });
      }
    }
  });
}

async function handleStateSync(v) {
  await withNumber(v.metadata?.phone_number_id, async (number, org) => {
    for (const s of v.state_sync || []) {
      if (s.type !== "contact" && s.type !== "contacts") continue;
      if (!["add", "edit"].includes(s.action)) continue; // removals on the phone never delete contacts here
      const phone = normalizePhone(s.contact?.phone_number, org.country);
      if (!phone) continue;
      const name = s.contact?.full_name || s.contact?.first_name || "";
      const c = await contactService.findOrCreateInbound(org._id, phone, name);
      if (c && name && c.name !== name) await Contact.updateOne({ _id: c._id, orgId: org._id }, { $set: { name } });
    }
  });
}

async function handleAccountUpdate(entry, v) {
  const event = String(v.event || "").toUpperCase();
  if (!["PARTNER_REMOVED", "ACCOUNT_DELETED", "DISCONNECTED"].includes(event)) return;
  const wabaId = String(entry.id || v.waba_info?.waba_id || "");
  const list = await tenantContext.runUnscoped(() => WhatsAppNumber.find({ wabaId }));
  for (const n of list) {
    await WhatsAppNumber.updateOne({ _id: n._id }, { $set: { status: "error", sendPaused: true, sendPausedReason: "WhatsApp access was removed in Meta.", webhookSubscribed: false, "lastError.message": "WhatsApp access was removed. Please reconnect.", "lastError.at": new Date(), "lastError.reconnectRequired": true }, $unset: { accessTokenEnc: 1 } });
    await notify(n.orgId, { type: "whatsapp_disconnected", title: "WhatsApp was disconnected", body: `${n.displayPhone || "Your number"}: access was removed in Meta. Reconnect to continue.`, link: "/settings/whatsapp", dedupeKey: `wa_partner:${n._id}:${new Date().toISOString().slice(0, 10)}` });
  }
}

async function handleQualityUpdate(entry, v) {
  const wabaId = String(entry.id || "");
  const d = digits(v.display_phone_number);
  if (!d) return;
  const list = await tenantContext.runUnscoped(() => WhatsAppNumber.find({ wabaId }));
  for (const n of list.filter((x) => digits(x.displayPhone) === d)) {
    const set = {};
    if (v.current_limit) { set.messagingTier = v.current_limit; set.dailyLimit = numbers.tierToLimit(v.current_limit); }
    if (v.event === "FLAGGED") set.quality = "YELLOW";
    if (v.event === "UPGRADE") set.quality = "GREEN";
    if (Object.keys(set).length) await WhatsAppNumber.updateOne({ _id: n._id }, { $set: set });
  }
}

module.exports = { processPayload, parseInbound, RetryLater, handleStatus, handleInbound };
