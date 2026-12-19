const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const templates = require("../services/templates/templateService");
const { audit } = require("../services/audit/auditService");

const create = asyncHandler(async (req, res) => {
  const t = await templates.create(req.org, req.user, req.body);
  await audit(req, "template.create", { entity: "template", entityId: t.id, meta: { name: t.name, category: t.category } });
  ApiResponse.created(res, t, "Template submitted to Meta for review.");
});
const list = asyncHandler(async (req, res) => ApiResponse.ok(res, await templates.list(req.org._id, req.query)));
const getOne = asyncHandler(async (req, res) => ApiResponse.ok(res, templates.serialize(await templates.get(req.org._id, req.params.id))));
const remove = asyncHandler(async (req, res) => {
  const r = await templates.remove(req.org, req.params.id);
  await audit(req, "template.delete", { entity: "template", entityId: req.params.id });
  ApiResponse.ok(res, r, "Template deleted.");
});
const sync = asyncHandler(async (req, res) => ApiResponse.ok(res, await templates.sync(req.org._id, req.body), "Templates synced with Meta."));
const upload = asyncHandler(async (req, res) => ApiResponse.created(res, await templates.uploadMedia(req.org, req.file, req.query.numberId), "File uploaded."));

module.exports = { create, list, getOne, remove, sync, upload };
