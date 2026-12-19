const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const leads = require("../services/leads/leadService");
const { audit } = require("../services/audit/auditService");

const list = asyncHandler(async (req, res) => ApiResponse.ok(res, await leads.list(req.org._id, req.query)));
const getOne = asyncHandler(async (req, res) => ApiResponse.ok(res, leads.serialize(await leads.get(req.org._id, req.params.id))));
const update = asyncHandler(async (req, res) => {
  const r = await leads.update(req.org._id, req.user._id, req.params.id, req.body);
  await audit(req, "lead.update", { entity: "lead", entityId: req.params.id, meta: req.body });
  ApiResponse.ok(res, r, "Lead updated.");
});
const addNote = asyncHandler(async (req, res) => ApiResponse.created(res, await leads.addNote(req.org._id, req.user._id, req.params.id, req.body.text), "Note added."));
const removeNote = asyncHandler(async (req, res) => ApiResponse.ok(res, await leads.removeNote(req.org._id, req.params.id, req.params.noteId), "Note removed."));
const exportCsv = asyncHandler(async (req, res) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.write("\uFEFF");
  await leads.exportCsv(req.org._id, req.query, (chunk) => res.write(chunk));
  await audit(req, "lead.export", { entity: "lead" });
  res.end();
});
module.exports = { list, getOne, update, addNote, removeNote, exportCsv };
