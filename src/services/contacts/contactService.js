const { Contact, Organization, Conversation, Lead, CampaignRecipient } = require("../../models");
const ApiError = require("../../utils/ApiError");
const { normalizePhone } = require("../../utils/phone");
const { limitsFor } = require("../../config/plans");
const planService = require("../org/planService");
const orgCache = require("../org/orgCache");

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cleanTags = (tags = []) => [...new Set(tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 20);

async function reserveContacts(org, n) {
  const limit = limitsFor(org).contacts;
  const r = await planService.reserve(org._id, "counters.contacts", n, limit);
  if (!r) throw planService.limitError(org, "contacts", limit);
  return r;
}

/** Manual single add: phone required, name optional, normalized, duplicate-checked, plan limit enforced. */
async function createManual(org, userId, { phone, name, tags, customFields }) {
  planService.assertWritable(org);
  const normalized = normalizePhone(phone, org.country);
  if (!normalized) throw ApiError.badRequest("Enter a valid phone number (include the country code for international numbers).", null, "INVALID_PHONE");
  const dup = await Contact.findOne({ orgId: org._id, phone: normalized }).select("_id").lean();
  if (dup) throw ApiError.conflict("This contact already exists.", { contactId: String(dup._id) }, "CONTACT_EXISTS");

  await reserveContacts(org, 1);
  try {
    const c = await Contact.create({ orgId: org._id, phone: normalized, name: name || "", tags: cleanTags(tags), customFields: customFields || {}, source: "manual", createdBy: userId });
    return c;
  } catch (err) {
    await planService.release(org._id, "counters.contacts", 1);
    if (err?.code === 11000) throw ApiError.conflict("This contact already exists.", null, "CONTACT_EXISTS"); // lost a race: unique index closed it
    throw err;
  }
}

/** Contact for someone who messaged us (webhook). Never dropped because of the plan limit; counter still tracks it. Race-safe. */
async function findOrCreateInbound(orgId, phone, name) {
  let c = await Contact.findOne({ orgId, phone });
  if (c) {
    if (name && !c.name) { c.name = name; await c.save(); }
    return c;
  }
  try {
    c = await Contact.create({ orgId, phone, name: name || "", source: "inbound" });
    await Organization.updateOne({ _id: orgId }, { $inc: { "counters.contacts": 1 } });
    orgCache.invalidate(orgId);
    return c;
  } catch (err) {
    if (err?.code === 11000) return Contact.findOne({ orgId, phone }); // concurrent webhook created it
    throw err;
  }
}

async function list(orgId, { page, limit, search, tag, optedOut, isLead, delivery }) {
  const filter = { orgId };
  if (delivery) {
    const sentIds = await require("../../models").CampaignRecipient.distinct("contactId", { orgId, sentAt: { $exists: true } });
    filter._id = delivery === "sent" ? { $in: sentIds } : { $nin: sentIds };
  }
  if (tag) filter.tags = String(tag).toLowerCase();
  if (typeof optedOut === "boolean") filter.optedOut = optedOut;
  if (typeof isLead === "boolean") filter.isLead = isLead;
  if (search) {
    const s = String(search).trim().slice(0, 80);
    const digits = s.replace(/\D/g, "");
    filter.$or = [{ name: new RegExp(escapeRe(s), "i") }];
    if (digits.length >= 3) filter.$or.push({ phone: new RegExp(escapeRe(digits)) });
  }
  const [items, total] = await Promise.all([
    Contact.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    Contact.countDocuments(filter),
  ]);
  return { items: items.map((c) => c.toSafe()), page, limit, total, pages: Math.ceil(total / limit) };
}

async function get(orgId, id) {
  const c = await Contact.findOne({ _id: id, orgId });
  if (!c) throw ApiError.notFound("Contact not found.");
  return c;
}

async function update(org, id, patch) {
  const c = await get(org._id, id);
  if (patch.name !== undefined) c.name = patch.name;
  if (patch.tags) c.tags = cleanTags(patch.tags);
  if (patch.customFields) c.customFields = patch.customFields;
  if (patch.phone) {
    const n = normalizePhone(patch.phone, org.country);
    if (!n) throw ApiError.badRequest("Enter a valid phone number.", null, "INVALID_PHONE");
    c.phone = n;
  }
  if (typeof patch.optedOut === "boolean" && patch.optedOut !== c.optedOut) {
    c.optedOut = patch.optedOut;
    c.optedOutAt = patch.optedOut ? new Date() : null;
    c.optOutSource = patch.optedOut ? "manual" : "";
  }
  try { await c.save(); } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict("Another contact already uses this phone number.", null, "CONTACT_EXISTS");
    throw err;
  }
  return c;
}

async function removeMany(orgId, ids) {
  const found = await Contact.find({ orgId, _id: { $in: ids } }).select("_id").lean();
  const foundIds = found.map((f) => f._id);
  if (!foundIds.length) return { deleted: 0 };
  // never delete a contact that still has queued campaign messages: they would dangle
  const active = await CampaignRecipient.distinct("contactId", { orgId, contactId: { $in: foundIds }, status: { $in: ["pending", "processing", "paused"] } });
  const activeSet = new Set(active.map(String));
  const deletable = foundIds.filter((i) => !activeSet.has(String(i)));
  if (!deletable.length) return { deleted: 0, skippedInActiveCampaign: active.length };
  const r = await Contact.deleteMany({ orgId, _id: { $in: deletable } });
  const { Message } = require("../../models");
  await Promise.all([Lead.deleteMany({ orgId, contactId: { $in: deletable } }), Conversation.deleteMany({ orgId, contactId: { $in: deletable } }), Message.deleteMany({ orgId, contactId: { $in: deletable } })]);
  await planService.release(orgId, "counters.contacts", r.deletedCount);
  return { deleted: r.deletedCount, skippedInActiveCampaign: active.length };
}

async function setOptOut(orgId, contactId, optedOut, source) {
  return Contact.findOneAndUpdate({ _id: contactId, orgId }, { $set: { optedOut, optedOutAt: optedOut ? new Date() : null, optOutSource: optedOut ? source : "" } }, { new: true });
}

async function listTags(orgId) {
  const rows = await Contact.aggregate([{ $match: { orgId } }, { $unwind: "$tags" }, { $group: { _id: "$tags", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 200 }]);
  return rows.map((r) => ({ tag: r._id, count: r.count }));
}

async function bulkTag(orgId, ids, { add = [], remove = [] }) {
  const ops = {};
  if (add.length) ops.$addToSet = { tags: { $each: cleanTags(add) } };
  const r1 = ops.$addToSet ? await Contact.updateMany({ orgId, _id: { $in: ids } }, ops) : { modifiedCount: 0 };
  const r2 = remove.length ? await Contact.updateMany({ orgId, _id: { $in: ids } }, { $pull: { tags: { $in: cleanTags(remove) } } }) : { modifiedCount: 0 };
  return { updated: Math.max(r1.modifiedCount || 0, r2.modifiedCount || 0) };
}

module.exports = { createManual, findOrCreateInbound, list, get, update, removeMany, setOptOut, listTags, bulkTag, cleanTags, reserveContacts };
