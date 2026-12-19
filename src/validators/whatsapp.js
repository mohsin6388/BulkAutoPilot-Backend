const { z, objectId } = require("./common");

const prepare = { body: z.object({ code: z.string().trim().min(5).max(2000), wabaId: z.union([z.string(), z.number()]).transform(String).optional(), phoneNumberId: z.union([z.string(), z.number()]).transform(String).optional() }) };
const complete = { body: z.object({ attemptId: objectId, phoneNumberId: z.union([z.string(), z.number()]).transform(String).optional(), pin: z.union([z.string(), z.number()]).transform(String).optional() }) };
const manual = {
  body: z.object({
    phoneNumberId: z.union([z.string(), z.number()]).transform(String),
    wabaId: z.union([z.string(), z.number()]).transform(String),
    accessToken: z.string().trim().min(20).max(1000),
  }),
};
const idParam = { params: z.object({ id: objectId }) };
module.exports = { prepare, complete, manual, idParam };
