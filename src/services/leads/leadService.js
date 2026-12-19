const { Lead, Contact, CampaignRecipient } = require("../../models");
const ApiError = require("../../utils/ApiError");
const { emitToOrg } = require("../../sockets/hub");

const STATUSES = ["new", "interested", "not_interested", "converted"];
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The campaign (if any) that most likely produced this reply: the contact's latest campaign message in the last 14 days. */
async function findSourceCampaign(orgId, contactId) {
  const r = await CampaignRecipient.findOne({ orgId, contactId, status: { $in: ["sent", "delivered", "read"] }, sentAt: { $gte: new Date(Date.now() - 14 * 86400000) } })
    .sort({ sentAt: -1 }).select("campaignId").lean();
  return r?.campaignId || null;
}

/** A contact becomes a lead on reply (status "new") or when the AI detects interest ("interested"). Idempotent. */
async function onReply(orgId, contact, conversation, { text, at }) {
  const sourceCampaignId = await findSourceCampaign(orgId, contact._id);
  const preview = String(text || "").slice(0, 300);
  try {
    const lead = await Lead.findOneAndUpdate(
      { orgId, contactId: contact._id },
      {
        $set: { lastMessage: preview, lastMessageAt: at || new Date(), conversationId: conversation?._id, name: contact.name || "", phone: contact.phone },
        $setOnInsert: { status: "new", createdFrom: "reply", sourceCampaignId: sourceCampaignId || undefined, tags: contact.tags || [], statusChangedAt: new Date() },
      },
      { upsert: true, new: true }
    );
    if (!contact.isLead) await Contact.updateOne({ _id: contact._id, orgId }, { $set: { isLead: true } });
    emitToOrg(orgId, "lead:update", { id: String(lead._id), status: lead.status });
    return lead;
  } catch (err) {
    if (err?.code === 11000) return Lead.findOne({ orgId, contactId: contact._id });
    throw err;
  }
}

/** AI-detected intent. Never downgrades a converted lead. */
async function setFromAi(orgId, contactId, status) {
  if (!["interested", "not_interested"].includes(status)) return null;
  const lead = await Lead.findOneAndUpdate(
    { orgId, contactId, status: { $in: status === "interested" ? ["new", "not_interested"] : ["new"] } },
    { $set: { status, statusChangedAt: new Date(), statusChangedBy: "ai" } },
    { new: true }
  );
  if (lead) emitToOrg(orgId, "lead:update", { id: String(lead._id), status });
  return lead;
}

function buildFilter(orgId, q) {
  const f = { orgId };
  if (q.status) f.status = q.status;
  if (q.campaignId) f.sourceCampaignId = q.campaignId;
  if (q.tag) f.tags = String(q.tag).toLowerCase();
  if (q.from || q.to) f.createdAt = { ...(q.from ? { $gte: new Date(q.from) } : {}), ...(q.to ? { $lte: new Date(q.to) } : {}) };
  if (q.search) {
    const s = String(q.search).trim().slice(0, 80);
    const digits = s.replace(/\D/g, "");
    f.$or = [{ name: new RegExp(escapeRe(s), "i") }, { lastMessage: new RegExp(escapeRe(s), "i") }];
    if (digits.length >= 3) f.$or.push({ phone: new RegExp(escapeRe(digits)) });
  }
  return f;
}

const serialize = (l) => ({
  id: String(l._id), contactId: String(l.contactId), conversationId: l.conversationId ? String(l.conversationId) : null, phone: l.phone, name: l.name,
  status: l.status, createdFrom: l.createdFrom, sourceCampaignId: l.sourceCampaignId ? String(l.sourceCampaignId) : null, lastMessage: l.lastMessage,
  lastMessageAt: l.lastMessageAt, tags: l.tags, notes: (l.notes || []).map((n) => ({ id: String(n._id), text: n.text, by: n.by ? String(n.by) : null, at: n.at })),
  statusChangedAt: l.statusChangedAt, createdAt: l.createdAt,
});

async function list(orgId, q) {
  const filter = buildFilter(orgId, q);
  const [items, total, counts] = await Promise.all([
    Lead.find(filter).sort({ lastMessageAt: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    Lead.countDocuments(filter),
    Lead.aggregate([{ $match: { orgId } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
  ]);
  return { items: items.map(serialize), page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit), counts: Object.fromEntries(STATUSES.map((s) => [s, counts.find((c) => c._id === s)?.n || 0])) };
}

async function get(orgId, id) {
  const l = await Lead.findOne({ _id: id, orgId });
  if (!l) throw ApiError.notFound("Lead not found.");
  return l;
}

async function update(orgId, userId, id, { status, tags }) {
  const l = await get(orgId, id);
  if (status && status !== l.status) { l.status = status; l.statusChangedAt = new Date(); l.statusChangedBy = String(userId); }
  if (tags) l.tags = [...new Set(tags.map((t) => t.toLowerCase()))].slice(0, 20);
  await l.save();
  return serialize(l);
}

async function addNote(orgId, userId, id, text) {
  const l = await Lead.findOneAndUpdate({ _id: id, orgId }, { $push: { notes: { $each: [{ text, by: userId, at: new Date() }], $slice: -100 } } }, { new: true });
  if (!l) throw ApiError.notFound("Lead not found.");
  return serialize(l);
}

async function removeNote(orgId, id, noteId) {
  const l = await Lead.findOneAndUpdate({ _id: id, orgId }, { $pull: { notes: { _id: noteId } } }, { new: true });
  if (!l) throw ApiError.notFound("Lead not found.");
  return serialize(l);
}

const csvCell = (v) => {
  let s = v === undefined || v === null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Streams the CSV export in pages so memory stays flat for big lead lists. */
async function exportCsv(orgId, q, write) {
  const filter = buildFilter(orgId, q);
  write(["Name", "Phone", "Status", "Last message", "Last message at", "Source campaign", "Tags", "Notes", "Created at"].join(",") + "\r\n");
  const cursor = Lead.find(filter).sort({ createdAt: -1 }).lean().cursor();
  for await (const l of cursor) {
    write([l.name, "+" + l.phone, l.status, l.lastMessage, l.lastMessageAt?.toISOString(), l.sourceCampaignId, (l.tags || []).join("|"), (l.notes || []).map((n) => n.text).join(" | "), l.createdAt?.toISOString()].map(csvCell).join(",") + "\r\n");
  }
}

module.exports = { STATUSES, onReply, setFromAi, list, get, update, addNote, removeNote, exportCsv, serialize, csvCell };
