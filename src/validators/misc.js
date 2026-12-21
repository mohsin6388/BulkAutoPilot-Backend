// const { z, objectId, pagination, dateStr, email, bool } = require("./common");
// const { isValidTimezone } = require("../utils/time");

// const dashboard = { query: z.object({ from: dateStr.optional(), to: dateStr.optional() }) };
// const notifications = { query: pagination.extend({ unreadOnly: bool.optional() }) };
// const idParam = { params: z.object({ id: objectId }) };
// const invite = { body: z.object({ email, name: z.string().trim().max(120).optional() }) };
// const automation = { body: z.object({ enabled: z.boolean() }) };
// const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24h)");
// const settings = {
//   body: z.object({
//     sendWindow: z.object({ enabled: z.boolean(), start: hhmm, end: hhmm }).refine((w) => !w.enabled || w.start !== w.end, "Start and end must differ").optional(),
//     timezone: z.string().refine(isValidTimezone, "Invalid timezone").optional(),
//     country: z.string().trim().length(2).toUpperCase().optional(),
//     name: z.string().trim().min(2).max(160).optional(),
//   }).refine((o) => Object.keys(o).length > 0, "Nothing to update"),
// };
// const audit = { query: pagination.extend({ action: z.string().trim().max(60).optional() }) };
// module.exports = { dashboard, notifications, idParam, invite, automation, settings, audit };

const { z, objectId, pagination, dateStr, email, bool } = require("./common");
const { isValidTimezone } = require("../utils/time");

const dashboard = {
  query: z.object({ from: dateStr.optional(), to: dateStr.optional() }),
};
const metaBilling = {
  query: z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    light: bool.optional(),
    fresh: bool.optional(),
  }),
};
const notifications = {
  query: pagination.extend({ unreadOnly: bool.optional() }),
};
const idParam = { params: z.object({ id: objectId }) };
const invite = {
  body: z.object({ email, name: z.string().trim().max(120).optional() }),
};
const automation = { body: z.object({ enabled: z.boolean() }) };
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24h)");
const settings = {
  body: z
    .object({
      sendWindow: z
        .object({ enabled: z.boolean(), start: hhmm, end: hhmm })
        .refine(
          (w) => !w.enabled || w.start !== w.end,
          "Start and end must differ",
        )
        .optional(),
      timezone: z
        .string()
        .refine(isValidTimezone, "Invalid timezone")
        .optional(),
      country: z.string().trim().length(2).toUpperCase().optional(),
      name: z.string().trim().min(2).max(160).optional(),
    })
    .refine((o) => Object.keys(o).length > 0, "Nothing to update"),
};
const audit = {
  query: pagination.extend({ action: z.string().trim().max(60).optional() }),
};
module.exports = {
  metaBilling,
  dashboard,
  notifications,
  idParam,
  invite,
  automation,
  settings,
  audit,
};
