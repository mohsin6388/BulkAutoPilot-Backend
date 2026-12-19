/**
 * Shared "may I send one bulk message now?" gates used by the campaign worker AND the follow-up worker:
 * per-number pacing, per-number daily limit (messaging tier), plan bulk-message quota.
 */
const { NumberDailyUsage } = require("../../models");
const env = require("../../config/env");
const planService = require("../org/planService");
const orgCache = require("../org/orgCache");
const { limitsFor } = require("../../config/plans");
const { monthKey } = require("../../utils/time");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextSlot = new Map(); // numberId -> next allowed send time (this process)
const blocked = new Map(); // numberId -> blocked until (ms)

const utcDay = () => new Date().toISOString().slice(0, 10);
const nextUtcMidnight = () => { const d = new Date(); d.setUTCHours(24, 1, 0, 0); return d; };

function blockNumber(numberId, untilMs) { blocked.set(String(numberId), untilMs); }
function blockedNumberIds() {
  const now = Date.now();
  const ids = [];
  for (const [id, until] of blocked) { if (until > now) ids.push(id); else blocked.delete(id); }
  return ids;
}

/** Waits so that two messages of the SAME number are at least `sendIntervalMs` (+ jitter) apart in this process. */
async function pace(numberId) {
  const gap = env.worker.sendIntervalMs;
  if (!gap) return;
  const id = String(numberId);
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(id) || 0);
  nextSlot.set(id, at + gap + Math.floor(Math.random() * gap * 0.3));
  if (at > now) await sleep(at - now);
}

/** Atomically takes one unit of the number's daily allowance. false = limit reached for today. */
async function takeDaily(number) {
  const limit = number.dailyLimit || 250;
  const day = utcDay();
  const inc = () => NumberDailyUsage.findOneAndUpdate({ numberId: number._id, day, count: { $lt: limit } }, { $inc: { count: 1 } }, { new: true });
  if (await inc()) return true;
  const row = await NumberDailyUsage.findOne({ numberId: number._id, day }).select("count").lean();
  if (row) return false; // exists and is full
  try {
    await NumberDailyUsage.create({ orgId: number.orgId, numberId: number._id, day, count: 1 });
    return true;
  } catch (err) {
    if (err?.code === 11000) return !!(await inc());
    throw err;
  }
}
async function giveBackDaily(number) {
  await NumberDailyUsage.updateOne({ numberId: number._id, day: utcDay(), count: { $gt: 0 } }, { $inc: { count: -1 } }).catch(() => {});
}

/** Reserve ONE bulk message against the plan. Returns true when reserved (paid plans roll monthly first). */
async function reserveBulk(orgId) {
  let org = await orgCache.getOrg(orgId);
  if (!org) return false;
  if (org.plan !== "trial" && org.usage?.month !== monthKey(new Date(), org.timezone || "UTC")) org = await planService.rollUsageIfNeeded(org);
  const limit = limitsFor(org).bulkMessages;
  const r = await planService.reserve(orgId, "usage.bulkMessages", 1, limit);
  return !!r;
}
const releaseBulk = (orgId) => planService.release(orgId, "usage.bulkMessages", 1);

module.exports = { sleep, pace, takeDaily, giveBackDaily, reserveBulk, releaseBulk, blockNumber, blockedNumberIds, nextUtcMidnight };
