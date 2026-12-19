const { z, objectId, pagination } = require("./common");

const button = z.discriminatedUnion("type", [
  z.object({ type: z.literal("QUICK_REPLY"), text: z.string().trim().min(1).max(25) }),
  z.object({ type: z.literal("URL"), text: z.string().trim().min(1).max(25), url: z.string().trim().url().max(2000), example: z.string().trim().max(2000).optional() }),
  z.object({ type: z.literal("PHONE_NUMBER"), text: z.string().trim().min(1).max(25), phone: z.string().trim().min(6).max(20) }),
]);

const create = {
  body: z.object({
    numberId: objectId.optional(),
    name: z.string().trim().min(1).max(512),
    language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Use a Meta language code like en, en_US, hi").default("en"),
    category: z.enum(["MARKETING", "UTILITY", "AUTHENTICATION"]),
    header: z.object({ format: z.enum(["NONE", "TEXT", "IMAGE", "VIDEO", "DOCUMENT"]).default("NONE"), text: z.string().max(60).optional(), example: z.string().max(100).optional(), mediaUrl: z.string().url().max(2000).optional(), handle: z.string().max(2000).optional() }).default({ format: "NONE" }),
    body: z.object({ text: z.string().max(1024).default(""), examples: z.array(z.string().max(200)).max(20).default([]) }).default({}),
    footer: z.string().trim().max(60).optional(),
    buttons: z.array(button).max(10).default([]),
    auth: z.object({ addSecurityRecommendation: z.boolean().default(true), codeExpirationMinutes: z.number().int().min(1).max(90).optional(), otpText: z.string().max(25).default("Copy code") }).optional(),
  }),
};
const listQuery = { query: pagination.extend({ status: z.string().trim().toUpperCase().max(20).optional(), category: z.enum(["MARKETING", "UTILITY", "AUTHENTICATION"]).optional(), search: z.string().trim().max(80).optional() }) };
const idParam = { params: z.object({ id: objectId }) };
const sync = { body: z.object({ numberId: objectId.optional() }).default({}) };
module.exports = { create, listQuery, idParam, sync };
