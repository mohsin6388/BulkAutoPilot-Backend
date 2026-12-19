const { Organization } = require("../../models");
const orgCache = require("./orgCache");
const planService = require("./planService");
const { getBillingProvider } = require("../billing/billingProvider");
const { limitsFor } = require("../../config/plans");

async function get(org) {
  const fresh = await Organization.findById(org._id).lean();
  const usage = await planService.usageSummary(fresh);
  return {
    organization: { id: String(fresh._id), name: fresh.name, country: fresh.country, timezone: fresh.timezone },
    automation: { enabled: fresh.automationEnabled !== false, changedAt: fresh.automationChangedAt || null },
    sendWindow: fresh.sendWindow,
    plan: { code: fresh.plan, ...usage, billing: getBillingProvider().describe() },
  };
}

async function setAutomation(org, user, enabled) {
  const prev = org.automationEnabled !== false;
  const upd = await Organization.findByIdAndUpdate(org._id, { $set: { automationEnabled: enabled, automationChangedAt: new Date(), automationChangedBy: user._id } }, { new: true }).lean();
  orgCache.invalidate(org._id);
  return { previous: prev, enabled: upd.automationEnabled !== false };
}

async function update(org, patch) {
  const set = {};
  if (patch.sendWindow) set.sendWindow = patch.sendWindow;
  if (patch.timezone) set.timezone = patch.timezone;
  if (patch.country) set.country = patch.country;
  if (patch.name) set.name = patch.name;
  await Organization.updateOne({ _id: org._id }, { $set: set });
  orgCache.invalidate(org._id);
  return get(org);
}

const plan = async (org) => ({ code: org.plan, limits: limitsFor(org), ...(await planService.usageSummary(org)) });

module.exports = { get, setAutomation, update, plan };
