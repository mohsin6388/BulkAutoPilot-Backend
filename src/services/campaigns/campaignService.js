/** Bulk campaigns: create / launch / schedule / pause / resume / cancel / clone / delete / stats / recipient report. */
const mongoose = require("mongoose");
const { Campaign, CampaignRecipient, Contact, Template, WhatsAppNumber, FollowUpRule, ImportJob, Message } = require("../../models");
const ApiError = require("../../utils/ApiError");
const logger = require("../../utils/logger");
const { normalizePhone } = require("../../utils/phone");
const { zonedToUtc } = require("../../utils/time");
const { limitsFor } = require("../../config/plans");
const planService = require("../org/planService");
const numbers = require("../whatsapp/numberService");
const sendService = require("../whatsapp/sendService");
const contactService = require("../contacts/contactService");
const conversations = require("../whatsapp/conversationService");
const imports = require("../contacts/importService");
const { resolveParams, resolveHeaderParams, validateMap } = require("./variables");
const { notify } = require("../notifications/notificationService");
const { emitToOrg } = require("../../sockets/hub");

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const EDITABLE = ["draft"];

const serialize = (c) => ({
  id: String(c._id), name: c.name, status: c.status, templateId: String(c.templateId), numberId: String(c.numberId),
  template: c.templateSnapshot ? { name: c.templateSnapshot.name, language: c.templateSnapshot.language, category: c.templateSnapshot.category, variableCount: c.templateSnapshot.variableCount } : undefined,
  audience: c.audience, variableMap: c.variableMap, dailyLimit: c.dailyLimit || 0, headerMediaUrl: c.headerMediaUrl, followUpRuleId: c.followUpRuleId ? String(c.followUpRuleId) : null,
  scheduledAt: c.scheduledAt, startedAt: c.startedAt, completedAt: c.completedAt, pausedReason: c.pausedReason, lastError: c.lastError?.message ? c.lastError : undefined,
  confirmOptIn: c.confirmOptIn, counters: c.counters, clonedFrom: c.clonedFrom ? String(c.clonedFrom) : undefined, createdAt: c.createdAt, updatedAt: c.updatedAt,
});

// ───────────── audience ─────────────
async function audienceFilter(orgId, a) {
  const f = { orgId: oid(orgId), optedOut: { $ne: true } };
  if (a.type === "tags") f.tags = { $in: a.tags.map((t) => t.toLowerCase()) };
  else if (a.type === "sheet") {
    const job = await ImportJob.findOne({ _id: a.importJobId, orgId, purpose: "audience" }).select("status").lean();
    if (!job) throw ApiError.badRequest("The uploaded sheet was not found. Upload it again.", null, "SHEET_NOT_FOUND");
    if (job.status !== "completed") throw ApiError.badRequest(job.status === "failed" ? "The sheet import failed. Upload it again." : "The sheet is still being imported. Try again in a moment.", null, "SHEET_NOT_READY");
    f.tags = imports.audienceTag(a.importJobId);
  } else if (a.type === "contacts") f._id = { $in: a.contactIds.map(oid) };
  return f;
}

async function estimate(org, audience) {
  const filter = await audienceFilter(org._id, audience);
  const [eligible, optedOut] = await Promise.all([
    Contact.countDocuments(filter),
    audience.type === "all" ? Contact.countDocuments({ orgId: org._id, optedOut: true }) : Promise.resolve(0),
  ]);
  const remaining = await planService.remaining(org, "bulkMessages");
  return { eligible, excludedOptedOut: optedOut || undefined, bulkMessagesRemaining: remaining, withinPlan: remaining === null || eligible <= remaining };
}

// ───────────── create / update ─────────────
async function loadTemplateAndNumber(org, templateId, numberId) {
  const [tpl, number] = await Promise.all([Template.findOne({ _id: templateId, orgId: org._id }), WhatsAppNumber.findOne({ _id: numberId, orgId: org._id, status: { $ne: "disconnected" } })]);
  if (!tpl) throw ApiError.badRequest("Template not found.", null, "TEMPLATE_NOT_FOUND");
  if (!number) throw ApiError.badRequest("WhatsApp number not found.", null, "NUMBER_NOT_FOUND");
  if (tpl.wabaId !== number.wabaId) throw ApiError.badRequest("This template belongs to a different WhatsApp Business Account than the selected number.", null, "TEMPLATE_WABA_MISMATCH");
  return { tpl, number };
}

const snapshotOf = (t) => ({ name: t.name, language: t.language, category: t.category, header: t.header, body: t.body, footer: t.footer, buttons: t.buttons, variableCount: t.variableCount, headerVariableCount: t.headerVariableCount });

async function checkReadyToSave(org, data, tpl) {
  validateMap(data.variableMap, tpl.variableCount, tpl.headerVariableCount);
  const fmt = tpl.header?.format;
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(fmt) && !(data.headerMediaUrl || tpl.header?.mediaUrl)) throw ApiError.badRequest("This template has a media header: upload the media to send.", null, "HEADER_MEDIA_REQUIRED");
  if (data.followUpRuleId) {
    const rule = await FollowUpRule.findOne({ _id: data.followUpRuleId, orgId: org._id }).select("_id").lean();
    if (!rule) throw ApiError.badRequest("Follow-up rule not found.");
  }
  if (data.audience.type === "sheet") {
    const j = await ImportJob.findOne({ _id: data.audience.importJobId, orgId: org._id, purpose: "audience" }).select("_id").lean();
    if (!j) throw ApiError.badRequest("The uploaded sheet was not found.", null, "SHEET_NOT_FOUND");
  }
}

async function create(org, user, data) {
  planService.assertWritable(org);
  const { tpl } = await loadTemplateAndNumber(org, data.templateId, data.numberId);
  await checkReadyToSave(org, data, tpl);
  const c = await Campaign.create({
    orgId: org._id, name: data.name, templateId: tpl._id, templateSnapshot: snapshotOf(tpl), numberId: data.numberId, audience: data.audience,
    variableMap: data.variableMap, dailyLimit: data.dailyLimit || 0, headerMediaUrl: data.headerMediaUrl, followUpRuleId: data.followUpRuleId || null, createdBy: user._id, status: "draft",
  });
  return serialize(c);
}

async function get(orgId, id) {
  const c = await Campaign.findOne({ _id: id, orgId });
  if (!c) throw ApiError.notFound("Campaign not found.");
  return c;
}

async function update(org, id, data) {
  planService.assertWritable(org);
  const c = await get(org._id, id);
  if (!EDITABLE.includes(c.status)) throw ApiError.conflict("Only draft campaigns can be edited. Clone it to make changes.", null, "NOT_EDITABLE");
  const merged = { name: c.name, templateId: c.templateId, numberId: c.numberId, audience: c.audience, variableMap: c.variableMap, dailyLimit: c.dailyLimit, headerMediaUrl: c.headerMediaUrl, followUpRuleId: c.followUpRuleId, ...data };
  const { tpl } = await loadTemplateAndNumber(org, merged.templateId, merged.numberId);
  await checkReadyToSave(org, merged, tpl);
  Object.assign(c, { name: merged.name, templateId: tpl._id, templateSnapshot: snapshotOf(tpl), numberId: merged.numberId, audience: merged.audience, variableMap: merged.variableMap, dailyLimit: merged.dailyLimit || 0, headerMediaUrl: merged.headerMediaUrl, followUpRuleId: merged.followUpRuleId || null });
  await c.save();
  return serialize(c);
}

async function list(orgId, { page, limit, status, search }) {
  const filter = { orgId };
  if (status) filter.status = status;
  if (search) filter.name = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const [items, total] = await Promise.all([Campaign.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), Campaign.countDocuments(filter)]);
  return { items: items.map(serialize), page, limit, total, pages: Math.ceil(total / limit) };
}

async function removeDraft(org, id) {
  const r = await Campaign.deleteOne({ _id: id, orgId: org._id, status: "draft" });
  if (!r.deletedCount) {
    const c = await Campaign.findOne({ _id: id, orgId: org._id }).select("_id").lean();
    if (!c) throw ApiError.notFound("Campaign not found.");
    throw ApiError.conflict("Only draft campaigns can be deleted. Cancel it first if it is running.", null, "NOT_DELETABLE");
  }
  return { deleted: true };
}

async function clone(org, user, id) {
  planService.assertWritable(org);
  const c = await get(org._id, id);
  const copy = await Campaign.create({
    orgId: org._id, name: `${c.name} (copy)`.slice(0, 160), templateId: c.templateId, templateSnapshot: c.templateSnapshot, numberId: c.numberId, audience: c.audience,
    variableMap: c.variableMap, dailyLimit: c.dailyLimit, headerMediaUrl: c.headerMediaUrl, followUpRuleId: c.followUpRuleId, clonedFrom: c._id, createdBy: user._id, status: "draft",
  });
  return serialize(copy);
}

// ───────────── launch ─────────────
async function launch(org, user, id, { scheduleAt, timezone }) {
  planService.assertWritable(org);
  const c = await get(org._id, id);
  if (c.status !== "draft") throw ApiError.conflict("This campaign was already launched.", null, "ALREADY_LAUNCHED");
  const { tpl, number } = await loadTemplateAndNumber(org, c.templateId, c.numberId);
  if (tpl.status !== "APPROVED") throw ApiError.badRequest(`The template is ${tpl.status.toLowerCase()}. Only approved templates can be sent.`, null, "TEMPLATE_NOT_APPROVED");
  if (number.status !== "connected" || number.sendPaused) throw ApiError.badRequest(number.sendPausedReason || "This WhatsApp number cannot send right now. Check the connection.", null, "NUMBER_UNAVAILABLE");

  const est = await estimate(org, c.audience);
  if (!est.eligible) throw ApiError.badRequest("No eligible contacts: everyone in this audience is missing or opted out.", null, "EMPTY_AUDIENCE");
  if (!est.withinPlan) throw ApiError.paymentRequired(`Your plan has ${est.bulkMessagesRemaining} bulk messages left but this campaign targets ${est.eligible} contacts. Pick a smaller audience or upgrade.`, { remaining: est.bulkMessagesRemaining, needed: est.eligible }, "PLAN_LIMIT");

  let when = null;
  if (scheduleAt) {
    when = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(scheduleAt) ? new Date(scheduleAt) : zonedToUtc(scheduleAt, timezone || org.timezone || "UTC");
    if (!when || Number.isNaN(when.getTime())) throw ApiError.badRequest("Invalid schedule time.");
    if (when.getTime() < Date.now() + 60 * 1000) when = null; // in the past / next minute = start now
    else if (when.getTime() > Date.now() + 90 * 86400000) throw ApiError.badRequest("Campaigns can be scheduled up to 90 days ahead.");
  }

  // consume the plan's campaign slot exactly once
  if (!c.usageCharged) {
    const limit = limitsFor(org).campaigns;
    const r = await planService.reserve(org._id, "usage.campaigns", 1, limit);
    if (!r) throw planService.limitError(org, "campaigns", limit);
    await Campaign.updateOne({ _id: c._id }, { $set: { usageCharged: true } });
  }
  const set = { status: when ? "scheduled" : "running", confirmOptIn: true, scheduleTimezone: timezone || org.timezone, scheduledAt: when || undefined, pausedReason: "" };
  const upd = await Campaign.findOneAndUpdate({ _id: c._id, orgId: org._id, status: "draft" }, { $set: set, $unset: when ? {} : { scheduledAt: 1 } }, { new: true });
  if (!upd) throw ApiError.conflict("This campaign was already launched.", null, "ALREADY_LAUNCHED");
  await require("../../models").Organization.updateOne({ _id: org._id }, { $inc: { "counters.campaignsTotal": 1 } });
  if (!when) await materialize(upd._id).catch((e) => logger.error("[campaign] materialize failed", { error: e.message }));
  emitToOrg(org._id, "campaign:update", { id: String(c._id), status: set.status });
  return serialize(await Campaign.findById(c._id));
}

/** Creates one CampaignRecipient per eligible contact (idempotent: safe to re-run after a crash). */
async function materialize(campaignId) {
  const c = await Campaign.findOneAndUpdate({ _id: campaignId, status: { $in: ["running", "scheduled"] }, preparing: { $ne: true }, prepared: { $ne: true } }, { $set: { preparing: true } }, { new: true });
  if (!c) return;
  try {
    const org = await require("../org/orgCache").getOrg(c.orgId);
    const filter = await audienceFilter(c.orgId, c.audience);
    const tpl = c.templateSnapshot;
    const cursor = Contact.find(filter).sort({ _id: 1 }).lean().cursor({ batchSize: 1000 });
    let batch = [];
    let seq = 0;
    let skippedMissing = 0;
    // daily split: contact #N goes on day floor(N / dailyLimit), same time of day as the start
    const startAt = Math.max(Date.now(), c.scheduledAt?.getTime() || 0);
    let queued = 0;
    const flush = async () => {
      if (!batch.length) return;
      try { await CampaignRecipient.insertMany(batch, { ordered: false }); }
      catch (err) { if (err?.code !== 11000 && !err?.writeErrors) throw err; } // already created before a crash
      batch = [];
    };
    for await (const contact of cursor) {
      seq += 1;
      const { params, missing } = resolveParams(c.variableMap, tpl.variableCount, contact);
      const { headerParams, missing: hMissing } = resolveHeaderParams(c.variableMap, tpl.headerVariableCount, contact);
      const skip = missing || hMissing;
      if (skip) skippedMissing += 1;
      batch.push({
        orgId: c.orgId, campaignId: c._id, contactId: contact._id, numberId: c.numberId, phone: contact.phone, name: contact.name || "", params, headerParams, seq,
        status: skip ? "skipped" : "pending", skipReason: skip ? "missing_variable" : undefined,
        nextRunAt: new Date(startAt + (c.dailyLimit && !skip ? Math.floor(queued++ / c.dailyLimit) * 86400000 : 0)),
      });
      if (batch.length >= 1000) await flush();
    }
    await flush();
    // exact counters from what really exists
    const grouped = await CampaignRecipient.aggregate([{ $match: { campaignId: c._id } }, { $group: { _id: "$status", n: { $sum: 1 } } }]);
    const n = (s) => grouped.find((g) => g._id === s)?.n || 0;
    const total = grouped.reduce((a, g) => a + g.n, 0);
    await Campaign.updateOne({ _id: c._id }, { $set: { prepared: true, preparing: false, startedAt: c.startedAt || new Date(), "counters.total": total, "counters.pending": n("pending"), "counters.skipped": n("skipped") } });
    // a scheduled campaign starts now, but never override a pause/cancel that happened while recipients were being prepared
    if (c.status === "scheduled") await Campaign.updateOne({ _id: c._id, status: "scheduled" }, { $set: { status: "running" } });
    if (!n("pending")) await completeIfDone(c._id); // everything skipped
    if (org) logger.info("[campaign] recipients ready", { campaignId: String(c._id), total, skippedMissingVariable: skippedMissing });
  } catch (err) {
    await Campaign.updateOne({ _id: c._id }, { $set: { preparing: false, status: "failed", "lastError.message": "Could not prepare recipients: " + String(err.message).slice(0, 200), "lastError.at": new Date() } });
    throw err;
  }
}

/** Scheduler hook: start scheduled campaigns whose time has come, and resume interrupted preparations. */
async function startDue() {
  const due = await Campaign.find({ status: "scheduled", scheduledAt: { $lte: new Date() }, prepared: { $ne: true } }).select("_id").limit(20).lean();
  for (const d of due) await materialize(d._id).catch((e) => logger.error("[campaign] start due failed", { error: e.message }));
  // crash during preparation: flag older than 10 min -> allow another run
  await Campaign.updateMany({ preparing: true, updatedAt: { $lt: new Date(Date.now() - 10 * 60 * 1000) } }, { $set: { preparing: false } });
  const running = await Campaign.find({ status: "running", prepared: { $ne: true }, preparing: { $ne: true } }).select("_id").limit(20).lean();
  for (const r of running) await materialize(r._id).catch((e) => logger.error("[campaign] resume prepare failed", { error: e.message }));
}

// ───────────── pause / resume / cancel ─────────────
async function pause(org, id, reason = "paused_by_user") {
  const c = await Campaign.findOneAndUpdate({ _id: id, orgId: org._id, status: { $in: ["running", "scheduled"] } }, { $set: { status: "paused", pausedReason: reason } }, { new: true });
  if (!c) throw ApiError.conflict("Only running or scheduled campaigns can be paused.", null, "NOT_PAUSABLE");
  await CampaignRecipient.updateMany({ campaignId: c._id, status: "pending" }, { $set: { status: "paused" } });
  emitToOrg(org._id, "campaign:update", { id: String(c._id), status: "paused" });
  return serialize(c);
}

async function resume(org, id) {
  planService.assertWritable(org);
  const c = await get(org._id, id);
  if (c.status !== "paused") throw ApiError.conflict("Only paused campaigns can be resumed.", null, "NOT_RESUMABLE");
  const number = await WhatsAppNumber.findOne({ _id: c.numberId, orgId: org._id });
  if (!number || number.status !== "connected" || number.sendPaused) throw ApiError.badRequest(number?.sendPausedReason || "This WhatsApp number cannot send right now. Reconnect or fix it first.", null, "NUMBER_UNAVAILABLE");
  const upd = await Campaign.findOneAndUpdate({ _id: c._id, orgId: org._id, status: "paused" }, { $set: { status: c.prepared ? "running" : "scheduled", pausedReason: "" } }, { new: true });
  if (c.dailyLimit) {
    // keep the daily split: move the remaining days forward by the whole days spent paused
    const first = await CampaignRecipient.findOne({ campaignId: c._id, status: "paused" }).sort({ nextRunAt: 1 }).select("nextRunAt").lean();
    const shift = first ? Math.max(0, Math.floor((Date.now() - first.nextRunAt.getTime()) / 86400000)) * 86400000 : 0;
    await CampaignRecipient.updateMany({ campaignId: c._id, status: "paused" }, [{ $set: { status: "pending", nextRunAt: { $add: ["$nextRunAt", shift] } } }]);
  } else await CampaignRecipient.updateMany({ campaignId: c._id, status: "paused" }, { $set: { status: "pending", nextRunAt: new Date() } });
  emitToOrg(org._id, "campaign:update", { id: String(c._id), status: upd.status });
  return serialize(upd);
}

async function cancel(org, id) {
  const c = await Campaign.findOneAndUpdate({ _id: id, orgId: org._id, status: { $in: ["running", "scheduled", "paused"] } }, { $set: { status: "cancelled", completedAt: new Date() } }, { new: true });
  if (!c) throw ApiError.conflict("This campaign cannot be cancelled.", null, "NOT_CANCELLABLE");
  const r = await CampaignRecipient.updateMany({ campaignId: c._id, status: { $in: ["pending", "paused"] } }, { $set: { status: "cancelled", "followUp.state": "stopped", "followUp.stopReason": "campaign_cancelled" } });
  if (r.modifiedCount) await Campaign.updateOne({ _id: c._id }, { $inc: { "counters.pending": -r.modifiedCount, "counters.skipped": r.modifiedCount } });
  await CampaignRecipient.updateMany({ campaignId: c._id, "followUp.state": "scheduled" }, { $set: { "followUp.state": "stopped", "followUp.stopReason": "campaign_cancelled" } });
  emitToOrg(org._id, "campaign:update", { id: String(c._id), status: "cancelled" });
  return serialize(await Campaign.findById(c._id));
}

/** Atomic running -> completed once nothing is pending. Only ONE caller wins, so the notification is sent once. */
async function completeIfDone(campaignId) {
  const c = await Campaign.findOneAndUpdate({ _id: campaignId, status: "running", prepared: true, "counters.pending": { $lte: 0 } }, { $set: { status: "completed", completedAt: new Date() } }, { new: true });
  if (!c) return null;
  await notify(c.orgId, { type: "campaign_finished", title: `Campaign finished: ${c.name}`, body: `${c.counters.sent} sent, ${c.counters.failed} failed, ${c.counters.skipped} skipped.`, link: `/campaigns/${c._id}`, dedupeKey: `camp_done:${c._id}` });
  emitToOrg(c.orgId, "campaign:update", { id: String(c._id), status: "completed" });
  return c;
}

/** Re-queue failed recipients (not permanent opt-outs / undeliverable) of a finished or paused campaign. */
async function retryFailed(org, id) {
  planService.assertWritable(org);
  const c = await get(org._id, id);
  if (!["completed", "paused", "running"].includes(c.status)) throw ApiError.conflict("Retry is available once the campaign has run.", null, "NOT_RETRYABLE");
  const NO_RETRY = [131026, 131050, 131049, 131030, 131021, 132001, 132000, 131009, 131051];
  const filter = { campaignId: c._id, orgId: org._id, status: "failed", errorCode: { $nin: NO_RETRY }, sendStartedAt: { $exists: true } };
  const n = await CampaignRecipient.countDocuments(filter);
  if (!n) return { requeued: 0 };
  const r = await CampaignRecipient.updateMany(filter, { $set: { status: c.status === "paused" ? "paused" : "pending", attempts: 0, nextRunAt: new Date() }, $unset: { sendStartedAt: 1, errorCode: 1, errorMessage: 1 } });
  if (c.dailyLimit && c.status !== "paused") {
    // retries also respect "contacts per day"
    const rows = await CampaignRecipient.find({ campaignId: c._id, status: "pending", attempts: 0, sendStartedAt: { $exists: false }, nextRunAt: { $lte: new Date() } }).sort({ seq: 1 }).select("_id").lean();
    const ops = rows.map((x, i) => ({ updateOne: { filter: { _id: x._id, status: "pending" }, update: { $set: { nextRunAt: new Date(Date.now() + Math.floor(i / c.dailyLimit) * 86400000) } } } }));
    if (ops.length) await CampaignRecipient.bulkWrite(ops);
  }
  await Campaign.updateOne({ _id: c._id }, { $set: { status: c.status === "completed" ? "running" : c.status, completedAt: null }, $inc: { "counters.pending": r.modifiedCount, "counters.failed": -r.modifiedCount } });
  return { requeued: r.modifiedCount };
}

// ───────────── reporting ─────────────
async function stats(org, id) {
  const c = await get(org._id, id);
  const t = c.counters;
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  return {
    campaign: serialize(c),
    funnel: { total: t.total, pending: t.pending, sent: t.sent, delivered: t.delivered, read: t.read, replied: t.replied, failed: t.failed, skipped: t.skipped },
    rates: { deliveryRate: pct(t.delivered, t.sent), readRate: pct(t.read, t.delivered || t.sent), replyRate: pct(t.replied, t.sent), failureRate: pct(t.failed, t.total - t.skipped) },
  };
}

async function failureBreakdown(org, id) {
  await get(org._id, id);
  const rows = await CampaignRecipient.aggregate([{ $match: { campaignId: oid(id), orgId: org._id, status: { $in: ["failed", "skipped"] } } }, { $group: { _id: { code: "$errorCode", reason: "$skipReason", msg: "$errorMessage" }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 30 }]);
  return rows.map((r) => ({ code: r._id.code || null, skipReason: r._id.reason || null, message: r._id.msg || null, count: r.n }));
}

async function recipients(org, id, { page, limit, status, search }) {
  await get(org._id, id);
  const filter = { campaignId: oid(id), orgId: org._id };
  if (status === "replied") filter.repliedAt = { $ne: null };
  else if (status) filter.status = status;
  if (search) { const d = String(search).replace(/\D/g, ""); filter.$or = [{ name: new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, ...(d.length >= 3 ? [{ phone: new RegExp(d) }] : [])]; }
  const [items, total] = await Promise.all([CampaignRecipient.find(filter).sort({ seq: 1 }).skip((page - 1) * limit).limit(limit).lean(), CampaignRecipient.countDocuments(filter)]);
  return {
    items: items.map((r) => ({ id: String(r._id), contactId: String(r.contactId), phone: r.phone, name: r.name, status: r.status, attempts: r.attempts, errorCode: r.errorCode, errorMessage: r.errorMessage, skipReason: r.skipReason, sentAt: r.sentAt, deliveredAt: r.deliveredAt, readAt: r.readAt, repliedAt: r.repliedAt, followUp: r.followUp })),
    page, limit, total, pages: Math.ceil(total / limit),
  };
}

/** Test send of a template to ONE number (does not count as a bulk message and creates no campaign). */
async function testSend(org, user, { templateId, numberId, phone, sampleName, params = [], headerMediaUrl }) {
  planService.assertWritable(org);
  const tpl = await Template.findOne({ _id: templateId, orgId: org._id });
  if (!tpl) throw ApiError.notFound("Template not found.");
  if (tpl.status !== "APPROVED") throw ApiError.badRequest("Only approved templates can be sent.", null, "TEMPLATE_NOT_APPROVED");
  const number = await numbers.pickSendNumber(org._id, numberId);
  if (!number) throw ApiError.badRequest("Connect a WhatsApp number first.", null, "NO_WHATSAPP");
  const normalized = normalizePhone(phone, org.country);
  if (!normalized) throw ApiError.badRequest("Enter a valid phone number.", null, "INVALID_PHONE");
  if (params.length < tpl.variableCount) throw ApiError.badRequest(`Enter sample values for all ${tpl.variableCount} variable(s).`);
  if (["IMAGE", "VIDEO", "DOCUMENT"].includes(tpl.header?.format) && !(headerMediaUrl || tpl.header?.mediaUrl)) throw ApiError.badRequest("This template needs header media.", null, "HEADER_MEDIA_REQUIRED");
  const contact = await contactService.findOrCreateInbound(org._id, normalized, sampleName || "");
  if (contact.optedOut) throw ApiError.badRequest("This number has opted out of messages.", null, "OPTED_OUT");
  const conversation = await conversations.getOrCreate(org._id, contact, number._id);
  const msg = await sendService.sendTemplateManual({ org, number, conversation, contact, tpl, params: params.slice(0, tpl.variableCount), headerParams: tpl.headerVariableCount ? [params[tpl.variableCount] || sampleName || "Test"] : [], sentBy: user._id });
  return { sent: true, messageId: String(msg._id), wamid: msg.wamid };
}

module.exports = { serialize, create, get, update, list, removeDraft, clone, launch, materialize, startDue, pause, resume, cancel, completeIfDone, retryFailed, stats, failureBreakdown, recipients, estimate, testSend, audienceFilter };
