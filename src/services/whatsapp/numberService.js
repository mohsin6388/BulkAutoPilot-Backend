const { WhatsAppNumber } = require("../../models");
const { encrypt, decrypt } = require("../../utils/crypto");
const ApiError = require("../../utils/ApiError");
const logger = require("../../utils/logger");
const { RECONNECT_CODES } = require("../../utils/metaErrors");
const { notify, dayStamp } = require("../notifications/notificationService");

const TIER_LIMITS = { TIER_50: 50, TIER_250: 250, TIER_1K: 1000, TIER_2K: 2000, TIER_10K: 10000, TIER_100K: 100000, TIER_UNLIMITED: 1000000, TIER_NOT_SET: 250 };
const tierToLimit = (tier) => TIER_LIMITS[String(tier || "").toUpperCase()] || 250;

/** Credentials are fetched explicitly (the token field is select:false) so they never travel with ordinary reads. */
async function getCredentials(numberId, orgId = null) {
  const filter = { _id: numberId };
  if (orgId) filter.orgId = orgId;
  const n = await WhatsAppNumber.findOne(filter).select("+accessTokenEnc");
  if (!n) return null;
  const token = n.accessTokenEnc ? decrypt(n.accessTokenEnc) : null;
  return { number: n, token, phoneNumberId: n.phoneNumberId, wabaId: n.wabaId };
}

async function getConnectedNumbers(orgId) {
  return WhatsAppNumber.find({ orgId, status: { $ne: "disconnected" } }).sort({ isDefault: -1, createdAt: 1 });
}

/** The number to use when none is specified: default, else first connected. */
async function pickSendNumber(orgId, numberId = null) {
  const filter = { orgId, status: "connected" };
  if (numberId) filter._id = numberId;
  return WhatsAppNumber.findOne(filter).sort({ isDefault: -1, createdAt: 1 });
}

/** Cross-organization check: a phone number id may be connected to only ONE organization on the platform. */
async function assertNumberFree(phoneNumberId, orgId) {
  const existing = await WhatsAppNumber.findOne({ phoneNumberId }).select("orgId status").lean();
  if (existing && String(existing.orgId) !== String(orgId)) {
    throw ApiError.conflict("This WhatsApp number is already connected to another workspace. Disconnect it there first.", null, "NUMBER_IN_USE");
  }
  return existing;
}

async function saveNumber(orgId, data, accessToken) {
  const doc = {
    orgId,
    phoneNumberId: data.phoneNumberId,
    wabaId: data.wabaId,
    displayPhone: data.displayPhone || "",
    verifiedName: data.verifiedName || "",
    accessTokenEnc: encrypt(accessToken),
    connectionMethod: data.connectionMethod,
    tokenKind: data.connectionMethod,
    status: "connected",
    isCoexistence: !!data.isCoexistence,
    quality: data.quality || "UNKNOWN",
    messagingTier: data.messagingTier || "",
    dailyLimit: tierToLimit(data.messagingTier),
    nameStatus: data.nameStatus || "",
    sendPaused: false,
    sendPausedReason: "",
    paymentIssue: false,
    lastError: { message: "", reconnectRequired: false },
    connectedAt: new Date(),
  };
  const hasAny = await WhatsAppNumber.countDocuments({ orgId, status: { $ne: "disconnected" } });
  if (!hasAny) doc.isDefault = true;
  try {
    return await WhatsAppNumber.findOneAndUpdate({ phoneNumberId: data.phoneNumberId, orgId }, { $set: doc }, { upsert: true, new: true, setDefaultsOnInsert: true });
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict("This WhatsApp number is already connected to another workspace.", null, "NUMBER_IN_USE");
    throw err;
  }
}

/**
 * Records a failure seen while talking to Meta. Codes meaning "credentials unusable" (190/102/10/200/...) flag the number
 * as needing a reconnect, stop campaigns from using it and tell the user once per day.
 */
async function flagRuntimeError(numberId, orgId, { code, message, reconnect }) {
  const needs = !!reconnect || RECONNECT_CODES.has(Number(code));
  const set = { "lastError.code": code || null, "lastError.message": String(message || "").slice(0, 300), "lastError.at": new Date() };
  if (needs) {
    set["lastError.reconnectRequired"] = true;
    set.status = "error";
    set.sendPaused = true;
    set.sendPausedReason = String(message || "WhatsApp needs to be reconnected.").slice(0, 200);
  }
  if (Number(code) === 131042) set.paymentIssue = true;
  await WhatsAppNumber.updateOne({ _id: numberId, orgId }, { $set: set });
  if (needs) {
    const n = await WhatsAppNumber.findById(numberId).select("displayPhone").lean();
    const tokenExpired = [190, 102].includes(Number(code));
    await notify(orgId, {
      type: tokenExpired ? "token_expired" : "whatsapp_disconnected",
      title: tokenExpired ? "WhatsApp access expired: reconnect required" : "WhatsApp needs attention",
      body: `${n?.displayPhone || "Your WhatsApp number"}: ${message || "Please reconnect WhatsApp."}`,
      link: "/settings/whatsapp",
      dedupeKey: `wa_err:${numberId}:${dayStamp()}`,
    });
  } else if (Number(code) === 131042) {
    await notify(orgId, { type: "payment_issue", title: "WhatsApp payment issue", body: "Meta reports a payment problem on your WhatsApp Business account. Sending is paused until it is fixed.", link: "/settings/whatsapp", dedupeKey: `wa_pay:${numberId}:${dayStamp()}` });
  }
  logger.warn("[whatsapp] runtime error flagged", { numberId: String(numberId), code, reconnect: needs });
}

module.exports = { getCredentials, getConnectedNumbers, pickSendNumber, assertNumberFree, saveNumber, flagRuntimeError, tierToLimit };
