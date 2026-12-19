const { Template, FollowUpRule, Campaign } = require("../../models");
const meta = require("../whatsapp/metaClient");
const numbers = require("../whatsapp/numberService");
const cloud = require("../media/cloudinaryService");
const ApiError = require("../../utils/ApiError");
const logger = require("../../utils/logger");
const { connectError, metaFields } = require("../../utils/metaErrors");
const planService = require("../org/planService");
const { validateTemplateInput, buildMetaComponents, parseMetaComponents } = require("./templateValidator");
const { notify } = require("../notifications/notificationService");

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const serialize = (t) => ({
  id: String(t._id), wabaId: t.wabaId, name: t.name, language: t.language, category: t.category, status: t.status, rejectedReason: t.rejectedReason || undefined,
  qualityScore: t.qualityScore, header: t.header, body: t.body, footer: t.footer, buttons: t.buttons, variableCount: t.variableCount,
  headerVariableCount: t.headerVariableCount, metaTemplateId: t.metaTemplateId, lastSyncedAt: t.lastSyncedAt, createdAt: t.createdAt, updatedAt: t.updatedAt,
});

/** Template ops need a connected number: its WABA + token. */
async function credsFor(orgId, numberId) {
  const number = await numbers.pickSendNumber(orgId, numberId);
  if (!number) throw ApiError.badRequest("Connect a WhatsApp number first.", null, "NO_WHATSAPP");
  const creds = await numbers.getCredentials(number._id, orgId);
  if (!creds?.token) throw ApiError.badRequest("WhatsApp needs to be reconnected.", null, "RECONNECT_REQUIRED");
  return creds;
}

function metaFail(err) {
  if (err?.isOperational) return err;
  const f = metaFields(err);
  const e = err?.response?.data?.error || {};
  const friendly = e.error_user_msg || e.error_user_title;
  if (friendly) return ApiError.badRequest(String(friendly).slice(0, 300), { metaCode: f.code, metaSubcode: f.subcode }, "TEMPLATE_REJECTED_BY_META");
  if (f.code === 100 && /already exists|duplicate/i.test(f.message)) return ApiError.conflict("A template with this name and language already exists.", null, "TEMPLATE_EXISTS");
  const c = connectError(err);
  return new ApiError(c.reconnect ? 401 : 400, c.message, { metaCode: f.code }, c.reconnect ? "RECONNECT_REQUIRED" : "META_ERROR");
}

async function uploadMedia(org, file, numberId) {
  planService.assertWritable(org);
  if (!file?.buffer) throw ApiError.badRequest("Choose a file to upload.");
  const creds = await credsFor(org._id, numberId);
  const limitMb = file.mimetype === "image/jpeg" || file.mimetype === "image/png" ? 5 : 16;
  if (file.size > limitMb * 1024 * 1024) throw ApiError.badRequest(`This file type can be at most ${limitMb} MB.`);
  const format = file.mimetype.startsWith("image/") ? "IMAGE" : file.mimetype.startsWith("video/") ? "VIDEO" : "DOCUMENT";
  let handle;
  try { handle = await meta.uploadTemplateMedia(file.buffer, file.mimetype, file.originalname || "media", creds.token); } catch (err) { throw metaFail(err); }
  const url = await cloud.uploadBuffer(file.buffer, { folder: String(org._id), mimeType: file.mimetype });
  return { format, handle, mediaUrl: url };
}

async function create(org, user, input) {
  planService.assertWritable(org);
  const counts = validateTemplateInput(input);
  const creds = await credsFor(org._id, input.numberId);
  const wabaId = creds.wabaId;
  const exists = await Template.findOne({ orgId: org._id, wabaId, name: input.name, language: input.language }).select("_id").lean();
  if (exists) throw ApiError.conflict("A template with this name and language already exists.", null, "TEMPLATE_EXISTS");

  const payload = { name: input.name, language: input.language, category: input.category, components: buildMetaComponents(input) };
  let res;
  try { res = await meta.createTemplate(wabaId, payload, creds.token); } catch (err) { throw metaFail(err); }

  try {
    const doc = await Template.create({
      orgId: org._id, wabaId, name: input.name, language: input.language, category: res?.category || input.category,
      status: String(res?.status || "PENDING").toUpperCase(), metaTemplateId: res?.id ? String(res.id) : undefined,
      header: input.category === "AUTHENTICATION" ? { format: "NONE" } : { format: input.header.format, text: input.header.text, example: input.header.example ? [input.header.example] : [], mediaUrl: input.header.mediaUrl, handle: input.header.handle },
      body: input.category === "AUTHENTICATION" ? { text: "{{1}} is your verification code.", examples: [] } : { text: input.body.text.trim(), examples: input.body.examples },
      footer: input.footer || "", buttons: input.category === "AUTHENTICATION" ? [] : input.buttons,
      variableCount: counts.variableCount, headerVariableCount: counts.headerVariableCount, createdBy: user._id, lastSyncedAt: new Date(),
    });
    return serialize(doc);
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict("A template with this name and language already exists.", null, "TEMPLATE_EXISTS");
    throw err;
  }
}

async function list(orgId, { page, limit, status, category, search }) {
  const filter = { orgId, deletedAt: { $exists: false } };
  if (status) filter.status = status;
  if (category) filter.category = category;
  if (search) filter.name = new RegExp(escapeRe(String(search).toLowerCase()), "i");
  const [items, total] = await Promise.all([Template.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), Template.countDocuments(filter)]);
  return { items: items.map(serialize), page, limit, total, pages: Math.ceil(total / limit) };
}

async function get(orgId, id) {
  const t = await Template.findOne({ _id: id, orgId });
  if (!t) throw ApiError.notFound("Template not found.");
  return t;
}

async function remove(org, id) {
  const t = await get(org._id, id);
  const [rule, camp] = await Promise.all([
    FollowUpRule.findOne({ orgId: org._id, "steps.templateId": t._id }).select("name").lean(),
    Campaign.findOne({ orgId: org._id, templateId: t._id, status: { $in: ["scheduled", "running", "paused"] } }).select("name").lean(),
  ]);
  if (rule) throw ApiError.conflict(`This template is used by the follow-up rule "${rule.name}". Remove it there first.`, null, "TEMPLATE_IN_USE");
  if (camp) throw ApiError.conflict(`This template is used by the active campaign "${camp.name}".`, null, "TEMPLATE_IN_USE");
  const number = await numbers.pickSendNumber(org._id);
  if (number) {
    const creds = await numbers.getCredentials(number._id, org._id);
    if (creds?.token && creds.wabaId === t.wabaId) {
      try { await meta.deleteTemplate(t.wabaId, t.name, creds.token); }
      catch (err) {
        const f = metaFields(err);
        if (!(f.status === 404 || /does not exist|not found/i.test(f.message))) throw metaFail(err);
      }
    }
  }
  await Template.deleteOne({ _id: t._id, orgId: org._id });
  return { deleted: true };
}

/** Pulls every template of the org's WABA(s) from Meta (picks up templates created in Meta Business Manager too). */
async function sync(orgId, { numberId } = {}) {
  const list = numberId ? [await numbers.pickSendNumber(orgId, numberId)] : await numbers.getConnectedNumbers(orgId);
  const seen = new Set();
  let created = 0, updated = 0;
  for (const n of list.filter(Boolean)) {
    if (seen.has(n.wabaId)) continue;
    seen.add(n.wabaId);
    const creds = await numbers.getCredentials(n._id, orgId);
    if (!creds?.token) continue;
    let remote;
    try { remote = await meta.listTemplates(n.wabaId, creds.token); } catch (err) {
      const f = metaFields(err);
      logger.warn("[templates] sync failed", { numberId: String(n._id), code: f.code });
      if ([190, 102].includes(f.code)) await numbers.flagRuntimeError(n._id, orgId, { code: f.code, message: connectError(err).message, reconnect: true });
      continue;
    }
    for (const r of remote) {
      const parsed = parseMetaComponents(r.components);
      const status = String(r.status || "UNKNOWN").toUpperCase();
      const existing = await Template.findOne({ orgId, wabaId: n.wabaId, name: r.name, language: r.language });
      const set = { category: r.category, status, metaTemplateId: String(r.id), rejectedReason: status === "REJECTED" ? String(r.rejected_reason && r.rejected_reason !== "NONE" ? r.rejected_reason : "Rejected by Meta").slice(0, 300) : "", qualityScore: r.quality_score?.score || undefined, lastSyncedAt: new Date() };
      if (!existing) {
        try { await Template.create({ orgId, wabaId: n.wabaId, name: r.name, language: r.language, ...set, ...parsed }); created += 1; } catch (e) { if (e?.code !== 11000) throw e; }
        continue;
      }
      const changed = existing.status !== status;
      Object.assign(existing, set, { body: parsed.body.text ? parsed.body : existing.body, footer: parsed.footer || existing.footer, buttons: parsed.buttons.length ? parsed.buttons : existing.buttons, variableCount: parsed.variableCount || existing.variableCount });
      if (existing.header?.format === "NONE" || !existing.header?.mediaUrl) existing.header = { ...parsed.header, mediaUrl: existing.header?.mediaUrl };
      await existing.save();
      if (changed) {
        updated += 1;
        if (["APPROVED", "REJECTED"].includes(status)) await notify(orgId, { type: status === "APPROVED" ? "template_approved" : "template_rejected", title: status === "APPROVED" ? `Template approved: ${r.name}` : `Template rejected: ${r.name}`, body: status === "REJECTED" ? set.rejectedReason : "You can use it in campaigns now.", link: `/templates/${existing._id}`, dedupeKey: `tpl:${existing._id}:${status}` });
      }
    }
  }
  return { created, updated };
}

module.exports = { create, list, get, remove, sync, uploadMedia, serialize, credsFor };
