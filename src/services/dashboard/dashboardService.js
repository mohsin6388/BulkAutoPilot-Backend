/** Dashboard from daily rollups (MessageStat) + exact counters (Organization / Campaign): no collection scans over messages. */
const {
  MessageStat,
  Organization,
  Campaign,
  WhatsAppNumber,
  Conversation,
} = require("../../models");
const ApiError = require("../../utils/ApiError");
const { priceUsage } = require("../../config/metaPricing");

const dayStr = (d) => d.toISOString().slice(0, 10);

function range({ from, to }) {
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getTime() - 29 * 86400000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
    throw ApiError.badRequest("Invalid date range.");
  if (start > end)
    throw ApiError.badRequest("The start date must be before the end date.");
  if (end.getTime() - start.getTime() > 366 * 86400000)
    throw ApiError.badRequest("The date range can be at most one year.");
  return { start, end, fromDay: dayStr(start), toDay: dayStr(end) };
}

async function get(org, q) {
  const r = range(q);
  const orgId = org._id;
  const [agg, daily, fresh, activeCampaigns, numbers, unreadConv] =
    await Promise.all([
      MessageStat.aggregate([
        { $match: { orgId, day: { $gte: r.fromDay, $lte: r.toDay } } },
        {
          $group: {
            _id: null,
            marketing: { $sum: "$marketingSent" },
            utility: { $sum: "$utilitySent" },
            auth: { $sum: "$authSent" },
            service: { $sum: "$serviceSent" },
            delivered: { $sum: "$delivered" },
            read: { $sum: "$read" },
            failed: { $sum: "$failed" },
            inbound: { $sum: "$inbound" },
            ai: { $sum: "$aiReplies" },
            campaign: { $sum: "$campaignSent" },
          },
        },
      ]),
      MessageStat.find({ orgId, day: { $gte: r.fromDay, $lte: r.toDay } })
        .sort({ day: 1 })
        .lean(),
      Organization.findById(orgId)
        .select("counters automationEnabled plan trialEndsAt lifetimeFreeAccess")
        .lean(),
      Campaign.countDocuments({
        orgId,
        status: { $in: ["running", "scheduled", "paused"] },
      }),
      WhatsAppNumber.find({ orgId, status: { $ne: "disconnected" } })
        .select(
          "status displayPhone quality sendPaused lastError messagingTier dailyLimit webhookSubscribed",
        )
        .lean(),
      Conversation.countDocuments({ orgId, unreadCount: { $gt: 0 } }),
    ]);
  const a = agg[0] || {};
  const promotional = a.marketing || 0;
  const service = (a.utility || 0) + (a.auth || 0) + (a.service || 0);
  const sentTotal = promotional + service;
  const pct = (x, y) => (y ? Math.round((x / y) * 1000) / 10 : 0);
  const connected = numbers.filter(
    (n) => n.status === "connected" && !n.sendPaused,
  ).length;
  return {
    range: { from: r.fromDay, to: r.toDay },
    messages: {
      promotionalSent: promotional,
      serviceSent: service,
      breakdown: {
        marketing: a.marketing || 0,
        utility: a.utility || 0,
        authentication: a.auth || 0,
        freeForm: a.service || 0,
      },
      sent: sentTotal,
      delivered: a.delivered || 0,
      read: a.read || 0,
      failed: a.failed || 0,
      repliesReceived: a.inbound || 0,
      replyRate: pct(a.inbound || 0, a.campaign || 0), // replies vs. campaign messages sent in the period
      deliveryRate: pct(a.delivered || 0, sentTotal),
      readRate: pct(a.read || 0, a.delivered || 0),
    },
    totals: {
      contacts: fresh?.counters?.contacts || 0,
      messagesSentAllTime: fresh?.counters?.messagesSentTotal || 0,
      campaignsCreated: fresh?.counters?.campaignsTotal || 0,
    },
    activeCampaigns,
    ai: {
      repliesSent: a.ai || 0,
      repliesAllTime: fresh?.counters?.aiReplies || 0,
    },
    automation: { enabled: fresh?.automationEnabled !== false },
    whatsapp: {
      status: !numbers.length
        ? "not_connected"
        : connected
          ? "connected"
          : "attention_needed",
      numbers: numbers.map((n) => ({
        id: String(n._id),
        displayPhone: n.displayPhone,
        status: n.status,
        quality: n.quality,
        tier: n.messagingTier,
        sendPaused: n.sendPaused,
        webhookSubscribed: n.webhookSubscribed,
        reconnectRequired: !!n.lastError?.reconnectRequired,
      })),
    },
    inbox: { unreadConversations: unreadConv },
    // Meta bills these to the customer's own WhatsApp Business account. Counted from this organization's own sent messages
    // (billing is per DELIVERED message, so this is an upper bound). Same block for every organization.
    metaPricing: {
      ...priceUsage({
        marketing: a.marketing || 0,
        utility: a.utility || 0,
        authentication: a.auth || 0,
        service: a.service || 0,
      }),
      basis: "sent",
    },
    series: daily.map((d) => ({
      day: d.day,
      promotional: d.marketingSent || 0,
      service: (d.utilitySent || 0) + (d.authSent || 0) + (d.serviceSent || 0),
      delivered: d.delivered || 0,
      read: d.read || 0,
      failed: d.failed || 0,
      replies: d.inbound || 0,
      aiReplies: d.aiReplies || 0,
    })),
  };
}
module.exports = { get, range };
