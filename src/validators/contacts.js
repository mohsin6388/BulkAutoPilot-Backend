const { z, objectId, pagination, bool, tagsArray, tag } = require("./common");

const customFields = z.record(z.string().regex(/^[a-z0-9_]{1,40}$/, "Field keys use a-z, 0-9 and _"), z.string().max(200)).refine((o) => Object.keys(o).length <= 20, "Too many custom fields");

const create = { body: z.object({ phone: z.string().trim().min(5).max(30), name: z.string().trim().max(160).optional(), tags: tagsArray.optional(), customFields: customFields.optional() }) };
const listQuery = { query: pagination.extend({ search: z.string().trim().max(80).optional(), tag: z.string().trim().max(40).optional(), optedOut: bool.optional(), isLead: bool.optional(), delivery: z.enum(["unsent", "sent"]).optional() }) };
const update = {
  params: z.object({ id: objectId }),
  body: z.object({ name: z.string().trim().max(160).optional(), phone: z.string().trim().min(5).max(30).optional(), tags: tagsArray.optional(), customFields: customFields.optional(), optedOut: z.boolean().optional() }).refine((o) => Object.keys(o).length > 0, "Nothing to update"),
};
const bulkDelete = { body: z.object({ ids: z.array(objectId).min(1).max(1000) }) };
const bulkTag = { body: z.object({ ids: z.array(objectId).min(1).max(1000), add: z.array(tag).max(10).optional(), remove: z.array(tag).max(10).optional() }) };

const mapping = z.object({ phone: z.string().min(1).max(200), name: z.string().max(200).nullish(), tags: z.string().max(200).nullish(), custom: z.record(z.string(), z.string().max(200)).optional() });
const importIdParams = { params: z.object({ id: objectId }) };
const importValidate = { params: z.object({ id: objectId }), body: z.object({ mapping }) };
const importConfirm = { params: z.object({ id: objectId }), body: z.object({ mapping: mapping.optional(), defaultTags: z.array(tag).max(10).optional(), updateExisting: z.boolean().optional() }) };
const importList = { query: pagination };

module.exports = { create, listQuery, update, bulkDelete, bulkTag, importIdParams, importValidate, importConfirm, importList };
