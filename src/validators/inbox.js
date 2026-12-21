const { z, objectId, pagination } = require("./common");

const list = {
  query: pagination.extend({
    filter: z
      .enum(["all", "unread", "ai_paused", "replied", "unhandled", "handled"])
      .default("all"),
    search: z.string().trim().max(80).optional(),
    numberId: objectId.optional(),
  }),
};
const idParam = { params: z.object({ id: objectId }) };
const messages = {
  params: z.object({ id: objectId }),
  query: z.object({
    before: objectId.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(40),
  }),
};
const reply = {
  params: z.object({ id: objectId }),
  body: z
    .object({
      text: z.string().trim().min(1).max(4000).optional(),
      templateId: objectId.optional(),
      params: z.array(z.string().max(1000)).max(20).default([]),
      headerParams: z.array(z.string().max(1000)).max(2).default([]),
    })
    .refine(
      (b) => !!b.text !== !!b.templateId,
      "Send either text or a template, not both.",
    ),
};
const handled = {
  params: z.object({ id: objectId }),
  body: z.object({ handled: z.boolean() }),
};
const aiPause = {
  params: z.object({ id: objectId }),
  body: z.object({ paused: z.boolean() }),
};

// AI script
const script = {
  body: z.object({
    botName: z.string().trim().min(1).max(60),
    gender: z.enum(["female", "male", "neutral"]).default("neutral"),
    instructions: z.string().max(60000),
  }),
};
const improve = {
  body: z.object({
    instructions: z.string().max(60000),
    botName: z.string().trim().max(60).optional(),
  }),
};
module.exports = {
  list,
  idParam,
  messages,
  reply,
  handled,
  aiPause,
  script,
  improve,
};
