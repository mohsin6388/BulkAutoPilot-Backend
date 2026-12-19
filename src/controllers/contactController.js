const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const contacts = require("../services/contacts/contactService");
const imports = require("../services/contacts/importService");
const { audit } = require("../services/audit/auditService");
const { maskPhone } = require("../utils/mask");

const create = asyncHandler(async (req, res) => {
  const c = await contacts.createManual(req.org, req.user._id, req.body);
  await audit(req, "contact.create", { entity: "contact", entityId: c._id, meta: { phone: maskPhone(c.phone) } });
  ApiResponse.created(res, c.toSafe(), "Contact added.");
});
const list = asyncHandler(async (req, res) => ApiResponse.ok(res, await contacts.list(req.org._id, req.query)));
const getOne = asyncHandler(async (req, res) => ApiResponse.ok(res, (await contacts.get(req.org._id, req.params.id)).toSafe()));
const update = asyncHandler(async (req, res) => {
  const c = await contacts.update(req.org, req.params.id, req.body);
  await audit(req, "contact.update", { entity: "contact", entityId: c._id, meta: { fields: Object.keys(req.body) } });
  ApiResponse.ok(res, c.toSafe(), "Contact updated.");
});
const remove = asyncHandler(async (req, res) => {
  const r = await contacts.removeMany(req.org._id, [req.params.id]);
  await audit(req, "contact.delete", { entity: "contact", entityId: req.params.id });
  ApiResponse.ok(res, r, r.deleted ? "Contact deleted." : "Contact is part of a running campaign and was not deleted.");
});
const bulkDelete = asyncHandler(async (req, res) => {
  const r = await contacts.removeMany(req.org._id, req.body.ids);
  await audit(req, "contact.bulk_delete", { entity: "contact", meta: { requested: req.body.ids.length, deleted: r.deleted } });
  ApiResponse.ok(res, r, `${r.deleted} contact(s) deleted.`);
});
const bulkTag = asyncHandler(async (req, res) => ApiResponse.ok(res, await contacts.bulkTag(req.org._id, req.body.ids, req.body), "Tags updated."));
const tags = asyncHandler(async (req, res) => ApiResponse.ok(res, { items: await contacts.listTags(req.org._id) }));

// import
const importPreview = asyncHandler(async (req, res) => ApiResponse.created(res, await imports.preview(req.org, req.user, req.file, "contacts"), "File read. Check the column mapping."));
const importPreviewAudience = asyncHandler(async (req, res) => ApiResponse.created(res, await imports.preview(req.org, req.user, req.file, "audience"), "File read. Check the column mapping."));
const importValidate = asyncHandler(async (req, res) => ApiResponse.ok(res, await imports.validate(req.org, req.params.id, req.body.mapping)));
const importConfirm = asyncHandler(async (req, res) => {
  const r = await imports.confirm(req.org, req.params.id, req.body);
  await audit(req, "contact.import", { entity: "import", entityId: r.id, meta: { file: r.fileName, rows: r.totalRows } });
  ApiResponse.ok(res, r, "Import started. You can follow its progress in Import history.");
});
const importList = asyncHandler(async (req, res) => ApiResponse.ok(res, await imports.listJobs(req.org._id, req.query)));
const importGet = asyncHandler(async (req, res) => ApiResponse.ok(res, await imports.getJob(req.org._id, req.params.id)));

module.exports = { create, list, getOne, update, remove, bulkDelete, bulkTag, tags, importPreview, importPreviewAudience, importValidate, importConfirm, importList, importGet };
