const { z, objectId } = require("./common");

const step = z.object({
  delayMinutes: z.number().int().min(5).max(60 * 24 * 30),
  templateId: objectId,
  variableMap: z.array(z.object({ index: z.number().int().min(1).max(101), source: z.enum(["name", "phone", "field", "static"]), value: z.string().trim().max(500).optional(), fallback: z.string().trim().max(200).optional() })).max(25).default([]),
});
const body = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  steps: z.array(step).min(1).max(5),
  maxFollowUps: z.number().int().min(1).max(5).default(2),
  stopOnReply: z.boolean().default(true),
  respectSendWindow: z.boolean().default(true),
});
const create = { body };
const update = { params: z.object({ id: objectId }), body: body.partial().refine((o) => Object.keys(o).length > 0, "Nothing to update") };
const idParam = { params: z.object({ id: objectId }) };
module.exports = { create, update, idParam };
