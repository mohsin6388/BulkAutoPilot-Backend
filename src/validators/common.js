const { z } = require("zod");

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const idParams = z.object({ id: objectId });
const email = z.string().trim().toLowerCase().email("Enter a valid email").max(254);
const password = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128)
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/\d/, "Password must contain a number");

const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const bool = z.preprocess((v) => (v === "true" || v === true ? true : v === "false" || v === false ? false : v), z.boolean());
const tag = z.string().trim().min(1).max(40).regex(/^[^<>{}]+$/, "Invalid tag");
const tagsArray = z.array(tag).max(20);
const dateStr = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date");

module.exports = { z, objectId, idParams, email, password, pagination, bool, tag, tagsArray, dateStr };
