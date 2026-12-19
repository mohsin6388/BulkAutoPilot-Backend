const { Organization, User, AiScript } = require("../../models");
const env = require("../../config/env");
const { DEFAULT_SCRIPT } = require("../ai/defaultScripts");
const orgCache = require("./orgCache");

/** Creates the workspace (organization + default AI script) for a freshly verified owner. Only called after e-mail verification. */
async function provisionOrganization(user) {
  const pending = user.pendingSignup || {};
  const trialEndsAt = new Date(Date.now() + env.trialDays * 86400000);
  const org = await Organization.create({
    name: pending.companyName || `${user.name || "My"} workspace`,
    ownerId: user._id,
    country: pending.country || "IN",
    timezone: pending.timezone || "Asia/Kolkata",
    plan: "trial",
    trialEndsAt,
    counters: { teamMembers: 1 },
  });
  try {
    await AiScript.create({ orgId: org._id, botName: DEFAULT_SCRIPT.botName, gender: DEFAULT_SCRIPT.gender, instructions: DEFAULT_SCRIPT.instructions });
  } catch (err) {
    await Organization.deleteOne({ _id: org._id }).catch(() => {});
    throw err;
  }
  return org;
}

async function rollbackOrganization(orgId) {
  await Promise.all([Organization.deleteOne({ _id: orgId }), AiScript.deleteMany({ orgId })]).catch(() => {});
  orgCache.invalidate(orgId);
}

async function updateOrganization(orgId, patch) {
  const set = {};
  if (patch.name) set.name = patch.name;
  if (patch.timezone) set.timezone = patch.timezone;
  if (patch.country) set.country = patch.country;
  if (!Object.keys(set).length) return Organization.findById(orgId).lean();
  const org = await Organization.findByIdAndUpdate(orgId, { $set: set }, { new: true }).lean();
  orgCache.invalidate(orgId);
  return org;
}

module.exports = { provisionOrganization, rollbackOrganization, updateOrganization, User };
