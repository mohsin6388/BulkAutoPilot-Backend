const { z, objectId, pagination, tag, dateStr } = require("./common");
const { isValidTimezone } = require("../utils/time");

const variableMap = z.array(z.object({
  index: z.number().int().min(1).max(101),
  source: z.enum(["name", "phone", "field", "static"]),
  value: z.string().trim().max(500).optional(),
  fallback: z.string().trim().max(200).optional(),
})).max(25).default([]);

const audience = z.object({
  type: z.enum(["all", "tags", "sheet", "contacts"]),
  tags: z.array(tag).max(20).optional(),
  importJobId: objectId.optional(),
  contactIds: z.array(objectId).max(5000).optional(),
}).superRefine((a, ctx) => {
  if (a.type === "tags" && !a.tags?.length) ctx.addIssue({ code: "custom", message: "Choose at least one tag", path: ["tags"] });
  if (a.type === "sheet" && !a.importJobId) ctx.addIssue({ code: "custom", message: "Upload a sheet first", path: ["importJobId"] });
  if (a.type === "contacts" && !a.contactIds?.length) ctx.addIssue({ code: "custom", message: "Choose contacts", path: ["contactIds"] });
});

const base = {
  name: z.string().trim().min(1).max(160),
  templateId: objectId,
  numberId: objectId,
  audience,
  variableMap,
  dailyLimit: z.number().int().min(0).max(5000).optional(), // 0 = no daily split
  headerMediaUrl: z.string().url().max(2000).optional(),
  followUpRuleId: objectId.nullish(),
};
const create = { body: z.object(base) };
const update = { params: z.object({ id: objectId }), body: z.object(base).partial().refine((o) => Object.keys(o).length > 0, "Nothing to update") };
const launch = {
  params: z.object({ id: objectId }),
  body: z.object({
    confirmOptIn: z.literal(true, { errorMap: () => ({ message: "Please confirm that these contacts agreed to receive your WhatsApp messages." }) }),
    scheduleAt: dateStr.optional(), // ISO instant, or local wall-clock "YYYY-MM-DDTHH:mm" together with timezone
    timezone: z.string().refine(isValidTimezone, "Invalid timezone").optional(),
  }),
};
const idParam = { params: z.object({ id: objectId }) };
const listQuery = { query: pagination.extend({ status: z.enum(["draft", "scheduled", "running", "paused", "completed", "cancelled", "failed"]).optional(), search: z.string().trim().max(80).optional() }) };
const recipientsQuery = { params: z.object({ id: objectId }), query: pagination.extend({ status: z.enum(["pending", "processing", "sent", "delivered", "read", "failed", "skipped", "cancelled", "paused", "replied"]).optional(), search: z.string().trim().max(40).optional() }) };
const estimate = { body: z.object({ audience }) };
const testSend = {
  body: z.object({
    templateId: objectId, numberId: objectId.optional(), phone: z.string().trim().min(6).max(30),
    sampleName: z.string().trim().max(100).optional(), params: z.array(z.string().max(300)).max(25).optional(), headerMediaUrl: z.string().url().max(2000).optional(),
  }),
};
module.exports = { create, update, launch, idParam, listQuery, recipientsQuery, estimate, testSend };
