const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const svc = require("../services/followups/followUpService");
const { audit } = require("../services/audit/auditService");

const create = asyncHandler(async (req, res) => {
  const r = await svc.create(req.org, req.user, req.body);
  await audit(req, "followup.create", { entity: "followup_rule", entityId: r.id });
  ApiResponse.created(res, r, "Follow-up rule created.");
});
const list = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.list(req.org._id)));
const getOne = asyncHandler(async (req, res) => ApiResponse.ok(res, svc.serialize(await svc.get(req.org._id, req.params.id))));
const update = asyncHandler(async (req, res) => {
  const r = await svc.update(req.org, req.params.id, req.body);
  await audit(req, "followup.update", { entity: "followup_rule", entityId: r.id });
  ApiResponse.ok(res, r, "Follow-up rule updated.");
});
const remove = asyncHandler(async (req, res) => {
  const r = await svc.remove(req.org, req.params.id);
  await audit(req, "followup.delete", { entity: "followup_rule", entityId: req.params.id });
  ApiResponse.ok(res, r, "Follow-up rule deleted.");
});
const summary = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.pendingSummary(req.org._id)));
module.exports = { create, list, getOne, update, remove, summary };
