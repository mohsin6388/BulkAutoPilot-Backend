const { MessageStat, Organization } = require("../../models");
const logger = require("../../utils/logger");

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

/** Atomic daily rollup used by the dashboard. fields: { marketingSent: 1, ... } */
async function bump(orgId, fields, when = new Date()) {
  try {
    await MessageStat.updateOne({ orgId, day: utcDay(when) }, { $inc: fields }, { upsert: true });
  } catch (err) {
    if (err?.code === 11000) {
      await MessageStat.updateOne({ orgId, day: utcDay(when) }, { $inc: fields }).catch(() => {});
    } else logger.warn("[stats] bump failed", { error: err.message });
  }
}

const CATEGORY_FIELD = { marketing: "marketingSent", utility: "utilitySent", authentication: "authSent", service: "serviceSent" };

/** Count one message accepted by Meta. */
async function countSent(orgId, category, { campaign = false, when = new Date() } = {}) {
  const inc = { [CATEGORY_FIELD[category] || "serviceSent"]: 1 };
  if (campaign) inc.campaignSent = 1;
  await Promise.all([bump(orgId, inc, when), Organization.updateOne({ _id: orgId }, { $inc: { "counters.messagesSentTotal": 1 } })]);
}

module.exports = { bump, countSent, utcDay, CATEGORY_FIELD };
