const { FollowUpRule, Template, Campaign, CampaignRecipient } = require("../../models");
const ApiError = require("../../utils/ApiError");
const { validateMap } = require("../campaigns/variables");
const planService = require("../org/planService");

const serialize = (r) => ({
  id: String(r._id), name: r.name, enabled: r.enabled, maxFollowUps: r.maxFollowUps, stopOnReply: r.stopOnReply, respectSendWindow: r.respectSendWindow,
  steps: r.steps.map((s) => ({ delayMinutes: s.delayMinutes, templateId: String(s.templateId), variableMap: s.variableMap })), createdAt: r.createdAt, updatedAt: r.updatedAt,
});

async function checkSteps(orgId, steps) {
  for (const [i, s] of steps.entries()) {
    const t = await Template.findOne({ _id: s.templateId, orgId });
    if (!t) throw ApiError.badRequest(`Step ${i + 1}: template not found.`, null, "TEMPLATE_NOT_FOUND");
    if (t.status !== "APPROVED") throw ApiError.badRequest(`Step ${i + 1}: the template must be approved (it is ${t.status.toLowerCase()}).`, null, "TEMPLATE_NOT_APPROVED");
    if (t.category === "AUTHENTICATION") throw ApiError.badRequest(`Step ${i + 1}: authentication templates cannot be used for follow-ups.`);
    if (["IMAGE", "VIDEO", "DOCUMENT"].includes(t.header?.format) && !t.header?.mediaUrl) throw ApiError.badRequest(`Step ${i + 1}: this media template has no stored media; choose a text template.`);
    validateMap(s.variableMap, t.variableCount, t.headerVariableCount);
  }
}

async function create(org, user, data) {
  planService.assertWritable(org);
  await checkSteps(org._id, data.steps);
  const r = await FollowUpRule.create({ ...data, orgId: org._id, createdBy: user._id });
  return serialize(r);
}
async function list(orgId) { return { items: (await FollowUpRule.find({ orgId }).sort({ createdAt: -1 })).map(serialize) }; }
async function get(orgId, id) {
  const r = await FollowUpRule.findOne({ _id: id, orgId });
  if (!r) throw ApiError.notFound("Follow-up rule not found.");
  return r;
}
async function update(org, id, data) {
  planService.assertWritable(org);
  const r = await get(org._id, id);
  if (data.steps) await checkSteps(org._id, data.steps);
  Object.assign(r, data);
  await r.save();
  if (data.enabled === false) await stopAllFor(org._id, r._id, "rule_disabled");
  return serialize(r);
}
async function remove(org, id) {
  const r = await get(org._id, id);
  const camps = await Campaign.find({ orgId: org._id, followUpRuleId: r._id }).select("_id").lean();
  await Campaign.updateMany({ orgId: org._id, followUpRuleId: r._id }, { $set: { followUpRuleId: null } });
  if (camps.length) await CampaignRecipient.updateMany({ orgId: org._id, campaignId: { $in: camps.map((c) => c._id) }, "followUp.state": { $in: ["scheduled", "processing"] } }, { $set: { "followUp.state": "stopped", "followUp.stopReason": "rule_removed" } });
  await FollowUpRule.deleteOne({ _id: r._id, orgId: org._id });
  return { deleted: true };
}
async function stopAllFor(orgId, ruleId, reason) {
  const camps = await Campaign.find({ orgId, followUpRuleId: ruleId }).select("_id").lean();
  if (camps.length) await CampaignRecipient.updateMany({ orgId, campaignId: { $in: camps.map((c) => c._id) }, "followUp.state": "scheduled" }, { $set: { "followUp.state": "stopped", "followUp.stopReason": reason } });
}

async function pendingSummary(orgId) {
  const rows = await CampaignRecipient.aggregate([{ $match: { orgId, "followUp.state": { $in: ["scheduled", "processing", "done", "stopped"] } } }, { $group: { _id: "$followUp.state", n: { $sum: 1 } } }]);
  return Object.fromEntries(rows.map((r) => [r._id, r.n]));
}

module.exports = { serialize, create, list, get, update, remove, pendingSummary };
