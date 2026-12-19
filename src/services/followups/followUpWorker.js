/** Automatic follow-ups for bulk campaigns. Obeys: automation switch, opt-out, replies, send window, number state, daily/plan gates. */
const { CampaignRecipient, Campaign, Contact, FollowUpRule, Template, Organization } = require("../../models");
const logger = require("../../utils/logger");
const { sendError } = require("../../utils/metaErrors");
const { inWindow, nextWindowStart } = require("../../utils/time");
const tenantContext = require("../../context/tenantContext");
const orgCache = require("../org/orgCache");
const planService = require("../org/planService");
const numbers = require("../whatsapp/numberService");
const sendService = require("../whatsapp/sendService");
const gate = require("../campaigns/sendGate");
const { resolveParams, resolveHeaderParams } = require("../campaigns/variables");

const OVERDUE_MS = 48 * 3600 * 1000;
const STUCK_MS = 5 * 60 * 1000;
const FS = "followUp.state";

const setState = (r, from, set) => CampaignRecipient.updateOne({ _id: r._id, [FS]: from }, { $set: set });
const stop = (r, reason) => setState(r, "processing", { [FS]: "stopped", "followUp.stopReason": reason });
const reschedule = (r, at) => setState(r, "processing", { [FS]: "scheduled", "followUp.dueAt": at });

async function claim(blockedOrgIds) {
  const blockedNumbers = gate.blockedNumberIds();
  return CampaignRecipient.findOneAndUpdate(
    { [FS]: "scheduled", "followUp.dueAt": { $lte: new Date() }, status: { $in: ["sent", "delivered", "read"] }, ...(blockedOrgIds.length ? { orgId: { $nin: blockedOrgIds } } : {}), ...(blockedNumbers.length ? { numberId: { $nin: blockedNumbers } } : {}) },
    { $set: { [FS]: "processing", claimedAt: new Date() } },
    { sort: { "followUp.dueAt": 1 }, new: true }
  );
}

async function handle(r, org) {
  const campaign = await Campaign.findOne({ _id: r.campaignId, orgId: r.orgId }).select("followUpRuleId name status").lean();
  const rule = campaign?.followUpRuleId ? await FollowUpRule.findOne({ _id: campaign.followUpRuleId, orgId: r.orgId }).lean() : null;
  if (!rule || !rule.enabled) return stop(r, "rule_removed");
  if (campaign.status === "cancelled") return stop(r, "campaign_cancelled");
  const step = r.followUp.step || 0;
  const maxSteps = Math.min(rule.maxFollowUps, rule.steps.length);
  if (step >= maxSteps) return stop(r, "max_reached");
  if (rule.stopOnReply && r.repliedAt) return stop(r, "replied");
  if (org.automationEnabled === false) return reschedule(r, new Date(Date.now() + 5 * 60000)); // OFF: nothing automatic is sent
  if (planService.subscriptionState(org).state !== "active") return reschedule(r, new Date(Date.now() + 3600 * 1000));

  const contact = await Contact.findOne({ _id: r.contactId, orgId: r.orgId });
  if (!contact) return stop(r, "contact_deleted");
  if (contact.optedOut) return stop(r, "opted_out");

  if (rule.respectSendWindow && org.sendWindow?.enabled && !inWindow(new Date(), org.timezone, org.sendWindow.start, org.sendWindow.end)) {
    return reschedule(r, nextWindowStart(new Date(), org.timezone, org.sendWindow.start, org.sendWindow.end));
  }
  const creds = await numbers.getCredentials(r.numberId, r.orgId);
  const number = creds?.number;
  if (!number || number.status !== "connected" || number.sendPaused || !creds.token) return reschedule(r, new Date(Date.now() + 10 * 60000));

  const s = rule.steps[step];
  const tpl = await Template.findOne({ _id: s.templateId, orgId: r.orgId });
  if (!tpl || tpl.status !== "APPROVED") return stop(r, "template_unavailable");
  const { params, missing } = resolveParams(s.variableMap, tpl.variableCount, contact);
  const { headerParams, missing: hm } = resolveHeaderParams(s.variableMap, tpl.headerVariableCount, contact);
  if (missing || hm) return stop(r, "missing_variable");

  if (!(await gate.takeDaily(number))) { gate.blockNumber(number._id, gate.nextUtcMidnight().getTime()); return reschedule(r, gate.nextUtcMidnight()); }
  if (!(await gate.reserveBulk(r.orgId))) { await gate.giveBackDaily(number); return reschedule(r, new Date(Date.now() + 3600 * 1000)); }
  await gate.pace(number._id);

  try {
    await sendService.deliverTemplate({ org, number, token: creds.token, contact, tpl, params, headerParams, headerMediaUrl: tpl.header?.mediaUrl, source: "followup", campaignId: r.campaignId });
    const nextStep = step + 1;
    const now = new Date();
    if (nextStep < maxSteps) await setState(r, "processing", { [FS]: "scheduled", "followUp.step": nextStep, "followUp.dueAt": new Date(now.getTime() + rule.steps[nextStep].delayMinutes * 60000), "followUp.lastSentAt": now });
    else await setState(r, "processing", { [FS]: "done", "followUp.step": nextStep, "followUp.lastSentAt": now, "followUp.stopReason": "max_reached" });
  } catch (err) {
    const f = sendError(err);
    if (f.uncertain) return stop(r, "unconfirmed_send"); // never risk a duplicate
    await gate.giveBackDaily(number);
    await gate.releaseBulk(r.orgId);
    if (f.kind === "rate_limit") { gate.blockNumber(number._id, Date.now() + 60000); return reschedule(r, new Date(Date.now() + 60000)); }
    if (f.kind === "quota") { gate.blockNumber(number._id, Date.now() + 3600000); return reschedule(r, new Date(Date.now() + 3600000)); }
    if (f.kind === "fatal_pause") { await numbers.flagRuntimeError(number._id, r.orgId, { code: f.code, message: f.message, reconnect: f.reconnect }); return reschedule(r, new Date(Date.now() + 30 * 60000)); }
    if (f.kind === "retry") return reschedule(r, new Date(Date.now() + 5 * 60000));
    if (f.optOut) await Contact.updateOne({ _id: r.contactId, orgId: r.orgId }, { $set: { optedOut: true, optedOutAt: new Date(), optOutSource: "meta_131050" } });
    return stop(r, `send_failed_${f.code || "x"}`);
  }
  return undefined;
}

/** One pass: expires overdue follow-ups, rescues stuck ones, processes a bounded batch. */
async function tick(maxItems = 100) {
  const now = Date.now();
  await CampaignRecipient.updateMany({ [FS]: "scheduled", "followUp.dueAt": { $lt: new Date(now - OVERDUE_MS) } }, { $set: { [FS]: "stopped", "followUp.stopReason": "expired" } });
  await CampaignRecipient.updateMany({ [FS]: "processing", claimedAt: { $lt: new Date(now - STUCK_MS) } }, { $set: { [FS]: "stopped", "followUp.stopReason": "interrupted" } });
  const off = (await Organization.find({ automationEnabled: false }).select("_id").lean()).map((o) => o._id);
  let n = 0;
  while (n < maxItems) {
    const r = await claim(off);
    if (!r) break;
    n += 1;
    try {
      const org = await orgCache.getOrg(r.orgId);
      if (!org) { await stop(r, "workspace_missing"); continue; }
      await tenantContext.run(org, () => handle(r, org));
    } catch (err) {
      logger.error("[followUp] item failed", { error: err.message });
      await reschedule(r, new Date(Date.now() + 10 * 60000)).catch(() => {});
    }
  }
  return n;
}

module.exports = { tick };
