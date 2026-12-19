/**
 * Campaign sending queue (Mongo-backed, no Redis, same approach as Visitsly).
 *
 *  - atomic claim (findOneAndUpdate pending -> processing), several loops per process, safe with several processes
 *  - per-number pacing + daily tier limit, plan bulk quota, send window, opt-out re-check right before every send
 *  - error kinds: rate_limit (no attempt burned) | quota | fatal_pause (pause the campaign) | fail_fast | retry (backoff 1m/5m/15m)
 *  - crash safety: a recipient whose HTTP call may have reached Meta (sendStartedAt set) is NEVER resent automatically
 */
const { CampaignRecipient, Campaign, Contact, FollowUpRule } = require("../../models");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const { sendError } = require("../../utils/metaErrors");
const { inWindow, nextWindowStart } = require("../../utils/time");
const tenantContext = require("../../context/tenantContext");
const orgCache = require("../org/orgCache");
const planService = require("../org/planService");
const numbers = require("../whatsapp/numberService");
const sendService = require("../whatsapp/sendService");
const gate = require("./sendGate");
const campaigns = require("./campaignService");
const { notify, dayStamp } = require("../notifications/notificationService");

const BACKOFF_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];
const MAX_ATTEMPTS = 4;
const STUCK_MS = 3 * 60 * 1000;

let running = false;
let loops = [];
const cache = { camp: new Map(), rule: new Map() };
const fromCache = (map, key, ttl, loader) => {
  const hit = map.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.v);
  return loader().then((v) => { map.set(key, { v, exp: Date.now() + ttl }); if (map.size > 500) map.clear(); return v; });
};

const claim = () => {
  const blockedIds = gate.blockedNumberIds();
  return CampaignRecipient.findOneAndUpdate(
    { status: "pending", nextRunAt: { $lte: new Date() }, ...(blockedIds.length ? { numberId: { $nin: blockedIds } } : {}) },
    { $set: { status: "processing", claimedAt: new Date() }, $inc: { attempts: 1 } },
    { sort: { nextRunAt: 1, seq: 1 }, new: true }
  );
};

// ───── small state helpers (each transition moves the campaign counters exactly once) ─────
const back = (r, status, extra = {}) => CampaignRecipient.updateOne({ _id: r._id, status: "processing" }, { $set: { status, ...extra }, $inc: { attempts: -1 } });
const defer = (r, at) => back(r, "pending", { nextRunAt: at });

async function finalize(r, status, fields = {}) {
  const upd = await CampaignRecipient.updateOne({ _id: r._id, status: "processing" }, { $set: { status, ...fields } });
  if (!upd.modifiedCount) return false;
  await Campaign.updateOne({ _id: r.campaignId }, { $inc: { "counters.pending": -1, [status === "failed" ? "counters.failed" : "counters.skipped"]: 1 } });
  await campaigns.completeIfDone(r.campaignId);
  return true;
}

async function markSent(r, { wamid, messageId }, rule) {
  const sentAt = new Date();
  const followUp = rule?.enabled && rule.steps?.length ? { "followUp.state": "scheduled", "followUp.step": 0, "followUp.dueAt": new Date(sentAt.getTime() + rule.steps[0].delayMinutes * 60000) } : {};
  let counted = (await CampaignRecipient.updateOne({ _id: r._id, status: "processing" }, { $set: { status: "sent", wamid, messageId, sentAt, ...followUp } })).modifiedCount > 0;
  if (!counted) {
    // a delivered/read webhook arrived before we recorded the send: keep its status, still record the send once
    counted = (await CampaignRecipient.updateOne({ _id: r._id, status: { $in: ["delivered", "read"] }, sentAt: { $exists: false } }, { $set: { wamid, messageId, sentAt, ...followUp } })).modifiedCount > 0;
  }
  if (counted) {
    await Campaign.updateOne({ _id: r.campaignId }, { $inc: { "counters.pending": -1, "counters.sent": 1 } });
    await campaigns.completeIfDone(r.campaignId);
  }
}

async function pauseCampaignFor(campaign, reason, errMsg) {
  const c = await Campaign.findOneAndUpdate({ _id: campaign._id, status: "running" }, { $set: { status: "paused", pausedReason: reason, "lastError.message": errMsg || reason, "lastError.at": new Date() } }, { new: true });
  if (!c) return;
  await CampaignRecipient.updateMany({ campaignId: c._id, status: "pending" }, { $set: { status: "paused" } });
  cache.camp.delete(String(c._id));
  logger.warn("[campaign] auto-paused", { campaignId: String(c._id), reason });
}

// ───── one recipient ─────
async function processRecipient(r) {
  const org = await orgCache.getOrg(r.orgId);
  if (!org) return finalize(r, "skipped", { skipReason: "workspace_missing" });
  return tenantContext.run(org, () => handle(r, org));
}

async function handle(r, org) {
  const campaign = await fromCache(cache.camp, String(r.campaignId), 1500, () => Campaign.findById(r.campaignId).lean());
  if (!campaign) return finalize(r, "skipped", { skipReason: "campaign_missing" });
  if (campaign.status !== "running") {
    if (campaign.status === "cancelled") return finalize(r, "cancelled", { skipReason: "campaign_cancelled" });
    return back(r, "paused");
  }
  const sub = planService.subscriptionState(org);
  if (sub.state !== "active" || org.status === "suspended") { await pauseCampaignFor(campaign, "subscription_expired", "Your plan expired. Renew to continue this campaign."); return back(r, "paused"); }

  const creds = await numbers.getCredentials(r.numberId, r.orgId);
  const number = creds?.number;
  if (!number || number.status !== "connected" || number.sendPaused || !creds.token) {
    await pauseCampaignFor(campaign, "number_unavailable", number?.sendPausedReason || "The WhatsApp number cannot send. Reconnect it, then resume the campaign.");
    return back(r, "paused");
  }

  if (org.sendWindow?.enabled && !inWindow(new Date(), org.timezone, org.sendWindow.start, org.sendWindow.end)) {
    const at = nextWindowStart(new Date(), org.timezone, org.sendWindow.start, org.sendWindow.end);
    gate.blockNumber(number._id, Math.min(at.getTime(), Date.now() + 15 * 60 * 1000));
    return defer(r, at);
  }

  const contact = await Contact.findOne({ _id: r.contactId, orgId: r.orgId });
  if (!contact) return finalize(r, "skipped", { skipReason: "contact_deleted" });
  if (contact.optedOut) return finalize(r, "skipped", { skipReason: "opted_out" });

  // ── gates ──
  if (!(await gate.takeDaily(number))) {
    const at = gate.nextUtcMidnight();
    gate.blockNumber(number._id, at.getTime());
    await Campaign.updateOne({ _id: campaign._id }, { $set: { "lastError.message": "Daily WhatsApp messaging limit reached for this number. Sending resumes tomorrow.", "lastError.at": new Date() } });
    return defer(r, at);
  }
  let reservedHere = false;
  if (!r.billedBulk) {
    if (!(await gate.reserveBulk(r.orgId))) {
      await gate.giveBackDaily(number);
      await pauseCampaignFor(campaign, "plan_limit", "Your plan's bulk message limit was reached.");
      await notify(r.orgId, { type: "plan_limit_reached", title: "Bulk message limit reached", body: `Campaign "${campaign.name}" was paused because your plan's message limit is used up.`, link: `/campaigns/${campaign._id}`, dedupeKey: `plan_bulk:${campaign._id}` });
      return back(r, "paused");
    }
    reservedHere = true;
    await CampaignRecipient.updateOne({ _id: r._id }, { $set: { billedBulk: true } });
  }
  await gate.pace(number._id);

  // ── send ──
  await CampaignRecipient.updateOne({ _id: r._id, status: "processing" }, { $set: { sendStartedAt: new Date() } });
  try {
    const rule = campaign.followUpRuleId ? await fromCache(cache.rule, String(campaign.followUpRuleId), 30000, () => FollowUpRule.findById(campaign.followUpRuleId).lean()) : null;
    const out = await sendService.deliverTemplate({
      org, number, token: creds.token, contact, tpl: campaign.templateSnapshot, params: r.params, headerParams: r.headerParams,
      headerMediaUrl: campaign.headerMediaUrl, source: "campaign", campaignId: campaign._id, recipientId: r._id,
    });
    await markSent(r, { wamid: out.wamid, messageId: out.message?._id }, rule);
  } catch (err) {
    await onSendError(r, err, { org, campaign, number, contact, reservedHere: reservedHere || r.billedBulk });
  }
}

async function onSendError(r, err, ctx) {
  const f = sendError(err);
  const { campaign, number } = ctx;
  const giveBack = async () => { await gate.giveBackDaily(number); if (ctx.reservedHere) { await gate.releaseBulk(r.orgId); await CampaignRecipient.updateOne({ _id: r._id }, { $set: { billedBulk: false } }); } };

  if (f.kind === "rate_limit") {
    await giveBack();
    gate.blockNumber(number._id, Date.now() + 60 * 1000);
    return defer(r, new Date(Date.now() + 60 * 1000)); // no attempt burned
  }
  if (f.kind === "quota") {
    await giveBack();
    gate.blockNumber(number._id, Date.now() + 3600 * 1000);
    return defer(r, new Date(Date.now() + 3600 * 1000));
  }
  if (f.kind === "fatal_pause") {
    await giveBack();
    await numbers.flagRuntimeError(number._id, r.orgId, { code: f.code, message: f.message, reconnect: f.reconnect });
    await pauseCampaignFor(campaign, "number_problem", f.message);
    return back(r, "paused");
  }
  if (f.kind === "retry") {
    if (f.uncertain) {
      // the request may have reached Meta: never auto-resend (would risk a duplicate). Keep the quota used.
      return finalize(r, "failed", { errorMessage: "Delivery could not be confirmed (connection dropped). Use 'retry failed' if you want to send again.", errorCode: 0 });
    }
    await giveBack();
    if (r.attempts >= MAX_ATTEMPTS) return finalize(r, "failed", { errorCode: f.code || 0, errorMessage: f.message });
    const delay = BACKOFF_MS[Math.min(r.attempts - 1, BACKOFF_MS.length - 1)];
    return CampaignRecipient.updateOne({ _id: r._id, status: "processing" }, { $set: { status: "pending", nextRunAt: new Date(Date.now() + delay), errorMessage: f.message, errorCode: f.code || undefined } });
  }
  // fail_fast / unknown: this recipient can never succeed
  await giveBack();
  if (f.optOut) await Contact.updateOne({ _id: r.contactId, orgId: r.orgId }, { $set: { optedOut: true, optedOutAt: new Date(), optOutSource: "meta_131050" } });
  return finalize(r, "failed", { errorCode: f.code || 0, errorMessage: f.message });
}

// ───── crash recovery ─────
async function recoverStuck() {
  const before = new Date(Date.now() - STUCK_MS);
  // never started the HTTP call -> safe to queue again
  await CampaignRecipient.updateMany({ status: "processing", claimedAt: { $lt: before }, sendStartedAt: { $exists: false } }, { $set: { status: "pending", nextRunAt: new Date() } });
  // HTTP call may have been made -> do NOT resend; report as unconfirmed failure
  const stuck = await CampaignRecipient.find({ status: "processing", claimedAt: { $lt: before }, sendStartedAt: { $exists: true } }).limit(200).lean();
  for (const r of stuck) {
    const upd = await CampaignRecipient.updateOne({ _id: r._id, status: "processing" }, { $set: { status: "failed", errorCode: 0, errorMessage: "The server restarted while sending; delivery could not be confirmed." } });
    if (upd.modifiedCount) { await Campaign.updateOne({ _id: r.campaignId }, { $inc: { "counters.pending": -1, "counters.failed": 1 } }); await campaigns.completeIfDone(r.campaignId); }
  }
}

// ───── loops ─────
async function loop(id) {
  while (running) {
    let r = null;
    try {
      r = await claim();
      if (!r) { await gate.sleep(1000 + Math.floor(Math.random() * 500)); continue; }
      await processRecipient(r);
    } catch (err) {
      logger.error("[sendWorker] error", { loop: id, error: err.message });
      if (r) await CampaignRecipient.updateOne({ _id: r._id, status: "processing", sendStartedAt: { $exists: false } }, { $set: { status: "pending", nextRunAt: new Date(Date.now() + 30000) } }).catch(() => {});
      await gate.sleep(1000);
    }
  }
}

function start() {
  if (running) return;
  running = true;
  loops = Array.from({ length: env.worker.concurrency }, (_, i) => loop(i));
  logger.info(`[sendWorker] started with ${env.worker.concurrency} loop(s)`);
}
async function stop() {
  running = false;
  await Promise.allSettled(loops);
  loops = [];
}

module.exports = { start, stop, recoverStuck, processRecipient, claim };
