const asyncHandler = require("../utils/asyncHandler");
const ApiResponse = require("../utils/ApiResponse");
const ApiError = require("../utils/ApiError");
const env = require("../config/env");
const { WhatsAppNumber } = require("../models");
const connect = require("../services/whatsapp/connectService");
const { audit } = require("../services/audit/auditService");

const config = asyncHandler(async (req, res) => {
  ApiResponse.ok(res, {
    appId: env.meta.appId,
    configId: env.meta.esConfigId,
    solutionId: env.meta.esSolutionId,
    apiVersion: env.meta.apiVersion,
    embeddedSignupAvailable: !!(env.meta.appId && env.meta.esConfigId),
    webhookUrl: env.meta.overrideEnabled ? env.meta.overrideUrl || null : null,
  });
});

const list = asyncHandler(async (req, res) => {
  const items = await WhatsAppNumber.find({ orgId: req.org._id, status: { $ne: "disconnected" } }).sort({ isDefault: -1, createdAt: 1 });
  ApiResponse.ok(res, { items: items.map((n) => n.toSafe()) });
});

const prepare = asyncHandler(async (req, res) => {
  const data = await connect.prepareEmbedded({ org: req.org, user: req.user, code: req.body.code, wabaId: req.body.wabaId });
  ApiResponse.ok(res, data, "Choose the number to connect.");
});

const complete = asyncHandler(async (req, res) => {
  const data = await connect.completeEmbedded({ org: req.org, user: req.user, attemptId: req.body.attemptId, phoneNumberId: req.body.phoneNumberId, pin: req.body.pin });
  await audit(req, "whatsapp.connect", { entity: "whatsapp_number", entityId: data.number.id, meta: { method: "embedded", coexistence: data.coexistence, phone: data.number.displayPhone } });
  ApiResponse.created(res, data, "WhatsApp connected.");
});

const manual = asyncHandler(async (req, res) => {
  const data = await connect.connectManual({ org: req.org, ...req.body }); // token is never written to the audit log
  await audit(req, "whatsapp.connect", { entity: "whatsapp_number", entityId: data.number.id, meta: { method: "manual", phone: data.number.displayPhone } });
  ApiResponse.created(res, data, "WhatsApp connected.");
});

const health = asyncHandler(async (req, res) => ApiResponse.ok(res, await connect.healthCheck(req.params.id, req.org._id)));
const diagnostics = asyncHandler(async (req, res) => ApiResponse.ok(res, await connect.diagnostics(req.params.id, req.org._id)));
const resubscribe = asyncHandler(async (req, res) => {
  const data = await connect.resubscribe(req.params.id, req.org._id);
  await audit(req, "whatsapp.resubscribe", { entity: "whatsapp_number", entityId: req.params.id });
  ApiResponse.ok(res, data, "Webhook subscription refreshed.");
});
const setDefault = asyncHandler(async (req, res) => ApiResponse.ok(res, await connect.setDefault(req.params.id, req.org._id), "Default number updated."));
const syncCoexistence = asyncHandler(async (req, res) => {
  const n = await WhatsAppNumber.findOne({ _id: req.params.id, orgId: req.org._id });
  if (!n) throw ApiError.notFound("WhatsApp number not found.");
  if (!n.isCoexistence) throw ApiError.badRequest("This number is not in coexistence mode.");
  ApiResponse.ok(res, await connect.startCoexistenceSync(n._id), "Sync requested.");
});
const disconnect = asyncHandler(async (req, res) => {
  const data = await connect.disconnect(req.params.id, req.org._id);
  await audit(req, "whatsapp.disconnect", { entity: "whatsapp_number", entityId: req.params.id });
  ApiResponse.ok(res, data, "WhatsApp number disconnected.");
});

module.exports = { config, list, prepare, complete, manual, health, diagnostics, resubscribe, setDefault, syncCoexistence, disconnect };
