const { Organization } = require("../../models");
const { limitsFor, LIMIT_LABELS } = require("../../config/plans");
const ApiError = require("../../utils/ApiError");
const { monthKey } = require("../../utils/time");
const orgCache = require("./orgCache");

const isTrial = (org) => org.plan === "trial";

/** active | trial_expired | plan_expired */
function subscriptionState(org, now = new Date()) {
  if (org.lifetimeFreeAccess === true) return { state: "active", expiresAt: null, daysLeft: null, lifetime: true };
  if (isTrial(org)) {
    const ends = org.trialEndsAt ? new Date(org.trialEndsAt) : null;
    const expired = !!ends && ends.getTime() <= now.getTime();
    return { state: expired ? "trial_expired" : "active", expiresAt: ends, daysLeft: ends ? Math.max(0, Math.ceil((ends - now) / 86400000)) : null };
  }
  const ends = org.planExpiresAt ? new Date(org.planExpiresAt) : null;
  const expired = !!ends && ends.getTime() <= now.getTime();
  return { state: expired ? "plan_expired" : "active", expiresAt: ends, daysLeft: ends ? Math.max(0, Math.ceil((ends - now) / 86400000)) : null };
}

/** Writes are blocked (HTTP 402) once the trial / plan expired. Reads and manual inbox replies of existing chats stay open. */
function assertWritable(org) {
  const s = subscriptionState(org);
  if (s.state !== "active") {
    throw ApiError.paymentRequired(s.state === "trial_expired" ? "Your free trial has ended. Please upgrade to continue." : "Your plan has expired. Please renew to continue.", { state: s.state }, "SUBSCRIPTION_EXPIRED");
  }
  if (org.status === "suspended") throw ApiError.forbidden("This workspace is suspended. Please contact support.", "ORG_SUSPENDED");
}

function limitError(org, key, limit) {
  const label = LIMIT_LABELS[key] || key;
  return ApiError.paymentRequired(
    `Your ${isTrial(org) ? "trial" : org.plan} plan allows ${limit} ${label}. Upgrade to add more.`,
    { limitKey: key, limit },
    "PLAN_LIMIT"
  );
}

/** Paid plans: monthly counters roll over at the start of a new month (atomic: only one caller wins). */
async function rollUsageIfNeeded(org, now = new Date()) {
  if (isTrial(org)) return org;
  const month = monthKey(now, org.timezone || "UTC");
  if (org.usage?.month === month) return org;
  const fresh = await Organization.findOneAndUpdate(
    { _id: org._id, "usage.month": { $ne: month } },
    { $set: { "usage.month": month, "usage.campaigns": 0, "usage.bulkMessages": 0 } },
    { new: true }
  ).lean();
  orgCache.invalidate(org._id);
  return fresh || (await Organization.findById(org._id).lean());
}

/**
 * Atomically reserve `n` units of a counter without crossing `limit`.
 * path e.g. "counters.contacts" or "usage.bulkMessages". Returns the updated org or null when it would exceed.
 */
async function reserve(orgId, path, n, limit) {
  const filter = { _id: orgId };
  if (limit !== null && limit !== undefined) filter[path] = { $lte: Math.max(0, limit - n) };
  const updated = await Organization.findOneAndUpdate(filter, { $inc: { [path]: n } }, { new: true }).lean();
  if (updated) orgCache.invalidate(orgId);
  return updated;
}

async function release(orgId, path, n) {
  if (!n) return;
  await Organization.updateOne({ _id: orgId, [path]: { $gte: n } }, { $inc: { [path]: -n } });
  orgCache.invalidate(orgId);
}

/** How many more of `key` can the org still use? (null = unlimited) */
async function remaining(org, key) {
  const limits = limitsFor(org);
  const limit = limits[key];
  if (limit === null || limit === undefined) return null;
  const current = await Organization.findById(org._id).lean();
  const fresh = await rollUsageIfNeeded(current || org);
  const used =
    key === "contacts" ? fresh.counters?.contacts || 0
    : key === "campaigns" ? fresh.usage?.campaigns || 0
    : key === "bulkMessages" ? fresh.usage?.bulkMessages || 0
    : key === "users" ? fresh.counters?.teamMembers || 0
    : 0;
  return Math.max(0, limit - used);
}

async function usageSummary(org) {
  const current = await Organization.findById(org._id).lean();
  const fresh = await rollUsageIfNeeded(current || org);
  const limits = limitsFor(fresh);
  return {
    plan: fresh.plan,
    subscription: subscriptionState(fresh),
    limits,
    usage: {
      contacts: fresh.counters?.contacts || 0,
      users: fresh.counters?.teamMembers || 0,
      campaigns: fresh.usage?.campaigns || 0,
      bulkMessages: fresh.usage?.bulkMessages || 0,
    },
    period: isTrial(fresh) ? "trial_total" : "monthly",
  };
}

/** Per-contact AI reply cap (null = unlimited). */
const aiReplyLimit = (org) => limitsFor(org).aiRepliesPerContact;

module.exports = { subscriptionState, assertWritable, limitError, rollUsageIfNeeded, reserve, release, remaining, usageSummary, aiReplyLimit, isTrial };
