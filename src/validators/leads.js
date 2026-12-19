const { z, objectId, pagination, tag, dateStr } = require("./common");
const filters = { status: z.enum(["new", "interested", "not_interested", "converted"]).optional(), campaignId: objectId.optional(), tag: z.string().trim().max(40).optional(), search: z.string().trim().max(80).optional(), from: dateStr.optional(), to: dateStr.optional() };
const list = { query: pagination.extend(filters) };
const exportQ = { query: z.object(filters) };
const idParam = { params: z.object({ id: objectId }) };
const update = { params: z.object({ id: objectId }), body: z.object({ status: z.enum(["new", "interested", "not_interested", "converted"]).optional(), tags: z.array(tag).max(20).optional() }).refine((o) => Object.keys(o).length > 0, "Nothing to update") };
const note = { params: z.object({ id: objectId }), body: z.object({ text: z.string().trim().min(1).max(1000) }) };
const noteDelete = { params: z.object({ id: objectId, noteId: objectId }) };
module.exports = { list, exportQ, idParam, update, note, noteDelete };
