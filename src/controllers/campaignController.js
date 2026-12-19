const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const svc = require("../services/campaigns/campaignService");
const { audit } = require("../services/audit/auditService");

const create = asyncHandler(async (req, res) => {
  const c = await svc.create(req.org, req.user, req.body);
  await audit(req, "campaign.create", { entity: "campaign", entityId: c.id, meta: { name: c.name } });
  ApiResponse.created(res, c, "Campaign saved as draft.");
});
const update = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.update(req.org, req.params.id, req.body), "Campaign updated."));
const list = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.list(req.org._id, req.query)));
const getOne = asyncHandler(async (req, res) => ApiResponse.ok(res, svc.serialize(await svc.get(req.org._id, req.params.id))));
const remove = asyncHandler(async (req, res) => {
  const r = await svc.removeDraft(req.org, req.params.id);
  await audit(req, "campaign.delete", { entity: "campaign", entityId: req.params.id });
  ApiResponse.ok(res, r, "Draft deleted.");
});
const clone = asyncHandler(async (req, res) => ApiResponse.created(res, await svc.clone(req.org, req.user, req.params.id), "Campaign cloned as a draft."));
const launch = asyncHandler(async (req, res) => {
  const c = await svc.launch(req.org, req.user, req.params.id, req.body);
  await audit(req, "campaign.launch", { entity: "campaign", entityId: c.id, meta: { scheduledAt: c.scheduledAt || null, confirmOptIn: true, audience: c.audience?.type } });
  ApiResponse.ok(res, c, c.status === "scheduled" ? "Campaign scheduled." : "Campaign started.");
});
const pause = asyncHandler(async (req, res) => {
  const c = await svc.pause(req.org, req.params.id);
  await audit(req, "campaign.pause", { entity: "campaign", entityId: c.id });
  ApiResponse.ok(res, c, "Campaign paused.");
});
const resume = asyncHandler(async (req, res) => {
  const c = await svc.resume(req.org, req.params.id);
  await audit(req, "campaign.resume", { entity: "campaign", entityId: c.id });
  ApiResponse.ok(res, c, "Campaign resumed.");
});
const cancel = asyncHandler(async (req, res) => {
  const c = await svc.cancel(req.org, req.params.id);
  await audit(req, "campaign.cancel", { entity: "campaign", entityId: c.id });
  ApiResponse.ok(res, c, "Campaign cancelled.");
});
const retryFailed = asyncHandler(async (req, res) => {
  const r = await svc.retryFailed(req.org, req.params.id);
  await audit(req, "campaign.retry_failed", { entity: "campaign", entityId: req.params.id, meta: r });
  ApiResponse.ok(res, r, r.requeued ? `${r.requeued} message(s) queued again.` : "Nothing to retry.");
});
const stats = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.stats(req.org, req.params.id)));
const failures = asyncHandler(async (req, res) => ApiResponse.ok(res, { items: await svc.failureBreakdown(req.org, req.params.id) }));
const recipients = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.recipients(req.org, req.params.id, req.query)));
const estimate = asyncHandler(async (req, res) => ApiResponse.ok(res, await svc.estimate(req.org, req.body.audience)));
const testSend = asyncHandler(async (req, res) => {
  const r = await svc.testSend(req.org, req.user, req.body);
  await audit(req, "campaign.test_send", { entity: "template", entityId: req.body.templateId, meta: { phone: req.body.phone } });
  ApiResponse.ok(res, r, "Test message sent.");
});

module.exports = { create, update, list, getOne, remove, clone, launch, pause, resume, cancel, retryFailed, stats, failures, recipients, estimate, testSend };
