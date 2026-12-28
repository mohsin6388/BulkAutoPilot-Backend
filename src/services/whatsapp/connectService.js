// const env = require("../../config/env");
// const {
//   WhatsAppNumber,
//   WhatsAppConnectionAttempt,
//   Campaign,
// } = require("../../models");
// const meta = require("./metaClient");
// const numbers = require("./numberService");
// const ApiError = require("../../utils/ApiError");
// const logger = require("../../utils/logger");
// const { encrypt, decrypt } = require("../../utils/crypto");
// const { connectError, metaFields } = require("../../utils/metaErrors");
// const { maskPhone } = require("../../utils/mask");
// const { limitsFor } = require("../../config/plans");
// const planService = require("../org/planService");
// const { notify, dayStamp } = require("../notifications/notificationService");
// const visitslyRegistry = require("./visitslyRegistry");

// const ATTEMPT_TTL_MS = 15 * 60 * 1000;

// const throwMeta = (err, fallbackStatus = 400) => {
//   if (err?.isOperational) throw err;
//   const f = connectError(err);
//   const code = f.reconnect ? "RECONNECT_REQUIRED" : "META_ERROR";
//   throw new ApiError(
//     fallbackStatus,
//     f.message,
//     { metaCode: f.code, metaSubcode: f.subcode, reconnect: f.reconnect },
//     code,
//   );
// };

// async function assertNumberSlot(org) {
//   const limit = limitsFor(org).whatsappNumbers;
//   if (limit === null) return;
//   const count = await WhatsAppNumber.countDocuments({
//     orgId: org._id,
//     status: { $ne: "disconnected" },
//   });
//   if (count >= limit)
//     throw planService.limitError(org, "whatsappNumbers", limit);
// }

// const cleanId = (v) =>
//   String(v ?? "")
//     .trim()
//     .replace(/[^\d]/g, "");

// // ───────────── webhook subscription ─────────────
// /**
//  * The Meta app (and its ONE public webhook) is shared with Visitsly, which forwards this product's events to
//  * /api/internal/visitsly/whatsapp-webhook. So by default (WEBHOOK_INGEST_MODE=forwarded) the WABA is subscribed WITHOUT any
//  * override_callback_uri: the shared app-level callback is never replaced. A WABA-level override is only sent when this product
//  * owns a public webhook (direct/both mode) and META_WEBHOOK_OVERRIDE_ENABLED is on - see config/env.js.
//  */
// async function subscribeWebhook(wabaId, token) {
//   const overrideOn = env.meta.overrideEnabled && env.meta.overrideUrl;
//   if (overrideOn) {
//     if (!env.meta.overrideVerifyToken)
//       throw ApiError.badRequest(
//         "Server webhook configuration is incomplete (META_WHATSAPP_VERIFY_TOKEN).",
//         null,
//         "SERVER_CONFIG",
//       );
//     if (env.meta.overrideUrl.length > 200)
//       throw ApiError.badRequest(
//         "Webhook override URL is longer than Meta's 200 character limit.",
//         null,
//         "SERVER_CONFIG",
//       );
//     if (!/^https:\/\//i.test(env.meta.overrideUrl))
//       throw ApiError.badRequest(
//         "PUBLIC_API_URL must be a public HTTPS URL for Meta to reach the webhook.",
//         null,
//         "SERVER_CONFIG",
//       );
//   }
//   await meta.subscribeWaba(
//     wabaId,
//     token,
//     overrideOn
//       ? {
//           overrideUrl: env.meta.overrideUrl,
//           verifyToken: env.meta.overrideVerifyToken,
//         }
//       : {},
//   );
//   return { overrideActive: !!overrideOn };
// }

// async function trySubscribe(number, token) {
//   if (!env.meta.autoSubscribe)
//     return { subscribed: false, overrideActive: false, skipped: true };
//   try {
//     const r = await subscribeWebhook(number.wabaId, token);
//     await WhatsAppNumber.updateOne(
//       { _id: number._id },
//       {
//         $set: {
//           webhookSubscribed: true,
//           webhookOverrideActive: r.overrideActive,
//           webhookOverrideUrl: r.overrideActive ? env.meta.overrideUrl : "",
//         },
//       },
//     );
//     return { subscribed: true, overrideActive: r.overrideActive };
//   } catch (err) {
//     const f = metaFields(err);
//     logger.warn("[whatsapp] webhook subscription failed", {
//       numberId: String(number._id),
//       code: f.code,
//       error: String(f.message).slice(0, 160),
//     });
//     await WhatsAppNumber.updateOne(
//       { _id: number._id },
//       { $set: { webhookSubscribed: false, webhookOverrideActive: false } },
//     );
//     return {
//       subscribed: false,
//       overrideActive: false,
//       error: connectError(err).message,
//     };
//   }
// }

// // ───────────── Embedded Signup ─────────────
// async function wabaFromToken(token) {
//   // fallback when the front end did not pass waba_id: read the granted business-management target from debug_token
//   const data = await meta.graph("GET", "/debug_token", {
//     params: {
//       input_token: token,
//       access_token: `${env.meta.appId}|${env.meta.appSecret}`,
//     },
//   });
//   const scope = (data?.data?.granular_scopes || []).find(
//     (s) => s.scope === "whatsapp_business_management",
//   );
//   return scope?.target_ids?.[0] || null;
// }

// async function prepareEmbedded({ org, user, code, wabaId }) {
//   planService.assertWritable(org);
//   await assertNumberSlot(org);
//   let token;
//   try {
//     token = await meta.exchangeCode(code);
//   } catch (err) {
//     throwMeta(err);
//   }
//   if (!token)
//     throw ApiError.badRequest(
//       "Meta did not return an access token. Please start again.",
//       null,
//       "META_ERROR",
//     );

//   let waba = cleanId(wabaId);
//   try {
//     if (!waba) waba = (await wabaFromToken(token)) || "";
//     if (!waba)
//       throw ApiError.badRequest(
//         "Could not find your WhatsApp Business Account. Please finish all steps in the Meta popup and try again.",
//         null,
//         "NO_WABA",
//       );
//     const list = await meta.listWabaPhoneNumbers(waba, token);
//     if (!list.length)
//       throw ApiError.badRequest(
//         "No phone number was found on this WhatsApp Business Account. Add a number in the Meta popup and try again.",
//         null,
//         "NO_NUMBERS",
//       );

//     const mapped = [];
//     for (const p of list) {
//       const existing = await WhatsAppNumber.findOne({ phoneNumberId: p.id })
//         .select("orgId")
//         .lean();
//       mapped.push({
//         phoneNumberId: String(p.id),
//         displayPhone: p.display_phone_number || "",
//         verifiedName: p.verified_name || "",
//         isOnBizApp: !!p.is_on_biz_app,
//         usedByOther: !!existing && String(existing.orgId) !== String(org._id),
//         alreadyConnected:
//           !!existing && String(existing.orgId) === String(org._id),
//       });
//     }
//     const attempt = await WhatsAppConnectionAttempt.create({
//       orgId: org._id,
//       userId: user._id,
//       payloadEnc: encrypt(JSON.stringify({ accessToken: token, wabaId: waba })),
//       wabaId: waba,
//       numbers: mapped.map(
//         ({ phoneNumberId, displayPhone, verifiedName, isOnBizApp }) => ({
//           phoneNumberId,
//           displayPhone,
//           verifiedName,
//           isOnBizApp,
//         }),
//       ),
//       expiresAt: new Date(Date.now() + ATTEMPT_TTL_MS),
//     });
//     return {
//       attemptId: String(attempt._id),
//       wabaId: waba,
//       expiresAt: attempt.expiresAt,
//       needsNumberSelection: mapped.filter((m) => !m.usedByOther).length > 1,
//       numbers: mapped.map((m) => ({ ...m, needsPin: !m.isOnBizApp })), // coexistence numbers need no PIN
//     };
//   } catch (err) {
//     if (err instanceof ApiError) throw err;
//     throwMeta(err);
//   }
// }

// const PIN_RE = /^\d{6}$/;

// async function completeEmbedded({ org, user, attemptId, phoneNumberId, pin }) {
//   planService.assertWritable(org);
//   // atomically claim the attempt (double clicks / parallel requests cannot both run)
//   const attempt = await WhatsAppConnectionAttempt.findOneAndUpdate(
//     {
//       _id: attemptId,
//       orgId: org._id,
//       userId: user._id,
//       status: "pending",
//       expiresAt: { $gt: new Date() },
//     },
//     { $set: { status: "completing" } },
//     { new: true },
//   ).select("+payloadEnc");
//   if (!attempt)
//     throw ApiError.badRequest(
//       "This connection session expired or is already being completed. Please start connecting again.",
//       null,
//       "ATTEMPT_EXPIRED",
//     );

//   const release = () =>
//     WhatsAppConnectionAttempt.updateOne(
//       { _id: attempt._id },
//       { $set: { status: "pending" } },
//     ).catch(() => {}); // lets the user retry the PIN without OAuth
//   try {
//     const payload = JSON.parse(decrypt(attempt.payloadEnc) || "null");
//     if (!payload?.accessToken)
//       throw ApiError.badRequest(
//         "Connection session is invalid. Please start again.",
//         null,
//         "ATTEMPT_EXPIRED",
//       );
//     const chosen =
//       cleanId(phoneNumberId) ||
//       (attempt.numbers.length === 1 ? attempt.numbers[0].phoneNumberId : "");
//     if (!chosen || !attempt.numbers.some((n) => n.phoneNumberId === chosen))
//       throw ApiError.badRequest(
//         "Please choose one of the phone numbers shown.",
//         null,
//         "NUMBER_NOT_IN_LIST",
//       );

//     await numbers.assertNumberFree(chosen, org._id);
//     await assertNumberSlot(org);

//     let info;
//     try {
//       info = await meta.getPhoneInfo(chosen, payload.accessToken);
//     } catch (err) {
//       throwMeta(err);
//     }
//     const coexistence = !!info.is_on_biz_app;

//     if (!coexistence) {
//       if (!PIN_RE.test(String(pin || "")))
//         throw ApiError.badRequest(
//           "Enter the 6-digit PIN (two-step verification) for this number.",
//           null,
//           "PIN_REQUIRED",
//         );
//       try {
//         await meta.registerNumber(chosen, pin, payload.accessToken);
//       } catch (err) {
//         const f = metaFields(err);
//         if (!/already.{0,20}regist/i.test(String(f.message))) throwMeta(err); // "already registered" is fine
//       }
//     }

//     const saved = await numbers.saveNumber(
//       org._id,
//       {
//         phoneNumberId: chosen,
//         wabaId: payload.wabaId,
//         displayPhone: info.display_phone_number,
//         verifiedName: info.verified_name,
//         connectionMethod: "embedded",
//         isCoexistence: coexistence,
//         quality: info.quality_rating,
//         messagingTier: info.messaging_limit_tier,
//         nameStatus: info.name_status,
//       },
//       payload.accessToken,
//     );

//     const registry = await visitslyRegistry.register({
//       phoneNumberId: chosen,
//       wabaId: payload.wabaId,
//       label: `BulkAutoPilot org ${String(org._id)}`,
//     });

//     const sub = await trySubscribe(saved, payload.accessToken);
//     await WhatsAppConnectionAttempt.deleteOne({ _id: attempt._id });
//     if (coexistence)
//       await startCoexistenceSync(saved._id).catch((e) =>
//         logger.warn("[coexistence] initial sync request failed", {
//           error: e.message,
//         }),
//       );
//     logger.info("[whatsapp] number connected", {
//       orgId: String(org._id),
//       phone: maskPhone(info.display_phone_number),
//       coexistence,
//       overrideActive: sub.overrideActive,
//     });
//     const fresh = await WhatsAppNumber.findById(saved._id);
//     return { number: fresh.toSafe(), webhook: sub, coexistence };
//   } catch (err) {
//     await release();
//     throw err;
//   }
// }

// // ───────────── Manual connect ─────────────
// const TOKEN_RE = /^[A-Za-z0-9_\-|.]+$/;

// async function connectManual({ org, phoneNumberId, wabaId, accessToken }) {
//   planService.assertWritable(org);
//   const pid = cleanId(phoneNumberId);
//   const waba = cleanId(wabaId);
//   const token = String(accessToken ?? "")
//     .trim()
//     .replace(/^Bearer\s+/i, "")
//     .replace(/\s+/g, "");
//   if (!pid || pid.length < 8)
//     throw ApiError.badRequest(
//       "Phone Number ID looks wrong. Copy it from WhatsApp Manager > API setup.",
//       null,
//       "BAD_PHONE_NUMBER_ID",
//     );
//   if (!waba || waba.length < 8)
//     throw ApiError.badRequest(
//       "WhatsApp Business Account ID looks wrong.",
//       null,
//       "BAD_WABA_ID",
//     );
//   if (pid === waba)
//     throw ApiError.badRequest(
//       "Phone Number ID and Business Account ID must be different values. You pasted the same ID in both.",
//       null,
//       "IDS_SAME",
//     );
//   if (token.length < 50 || !TOKEN_RE.test(token))
//     throw ApiError.badRequest(
//       "That access token looks incomplete. Use a permanent System User token (it is long, usually starting with EAA).",
//       null,
//       "BAD_TOKEN",
//     );

//   await numbers.assertNumberFree(pid, org._id);
//   await assertNumberSlot(org);

//   let info;
//   try {
//     info = await meta.getPhoneInfo(pid, token);
//   } catch (err) {
//     throwMeta(err);
//   }
//   let list;
//   try {
//     list = await meta.listWabaPhoneNumbers(waba, token);
//   } catch (err) {
//     throwMeta(err);
//   }
//   if (!list.some((p) => String(p.id) === pid))
//     throw ApiError.badRequest(
//       "This phone number does not belong to that WhatsApp Business Account ID.",
//       null,
//       "NUMBER_NOT_IN_WABA",
//     );

//   const saved = await numbers.saveNumber(
//     org._id,
//     {
//       phoneNumberId: pid,
//       wabaId: waba,
//       displayPhone: info.display_phone_number,
//       verifiedName: info.verified_name,
//       connectionMethod: "manual",
//       isCoexistence: !!info.is_on_biz_app,
//       quality: info.quality_rating,
//       messagingTier: info.messaging_limit_tier,
//       nameStatus: info.name_status,
//     },
//     token,
//   );
//   const sub = await trySubscribe(saved, token);
//   if (info.is_on_biz_app) await startCoexistenceSync(saved._id).catch(() => {});
//   const fresh = await WhatsAppNumber.findById(saved._id);
//   const warnings = [];
//   if (!sub.subscribed)
//     warnings.push(
//       sub.error ||
//         "Webhook subscription could not be created. Use 'Re-subscribe webhook' after fixing it.",
//     );
//   if (
//     info.code_verification_status &&
//     info.code_verification_status !== "VERIFIED"
//   )
//     warnings.push(
//       "This number is not verified/registered yet in WhatsApp Manager.",
//     );
//   return { number: fresh.toSafe(), webhook: sub, warnings };
// }

// // ───────────── Coexistence ─────────────
// async function startCoexistenceSync(numberId) {
//   const creds = await numbers.getCredentials(numberId);
//   if (!creds?.token) return { skipped: true };
//   const n = creds.number;
//   // Meta allows the contacts/history sync request only once (first 24h after onboarding)
//   if (n.coexistence?.syncRequestedAt && !n.coexistence?.lastSyncError)
//     return { skipped: true, reason: "already_requested" };
//   const set = { "coexistence.syncRequestedAt": new Date() };
//   try {
//     const a = await meta.requestCoexistenceSync(
//       n.phoneNumberId,
//       "smb_app_state_sync",
//       creds.token,
//     );
//     set["coexistence.contactsSyncId"] = a?.request_id || "";
//     const b = await meta.requestCoexistenceSync(
//       n.phoneNumberId,
//       "history",
//       creds.token,
//     );
//     set["coexistence.historySyncId"] = b?.request_id || "";
//     set["coexistence.lastSyncError"] = "";
//   } catch (err) {
//     set["coexistence.lastSyncError"] = connectError(err).message;
//     await WhatsAppNumber.updateOne(
//       { _id: n._id },
//       { $set: set, $inc: { "coexistence.syncAttempts": 1 } },
//     );
//     throw err;
//   }
//   await WhatsAppNumber.updateOne({ _id: n._id }, { $set: set });
//   return { requested: true };
// }

// // ───────────── Health, diagnostics, re-subscribe ─────────────
// async function healthCheck(numberId, orgId) {
//   const creds = await numbers.getCredentials(numberId, orgId);
//   if (!creds) throw ApiError.notFound("WhatsApp number not found.");
//   const { number: n, token } = creds;
//   const steps = [];
//   const add = (key, ok, message, extra = {}) =>
//     steps.push({ key, ok, message, ...extra });
//   if (!token) {
//     add(
//       "token",
//       false,
//       "The stored access token cannot be read. Please reconnect WhatsApp.",
//     );
//     await numbers.flagRuntimeError(n._id, orgId, {
//       code: 190,
//       message: "Stored token unreadable.",
//       reconnect: true,
//     });
//     return {
//       ok: false,
//       steps,
//       number: (await WhatsAppNumber.findById(n._id)).toSafe(),
//     };
//   }
//   let info = null;
//   try {
//     info = await meta.getPhoneInfo(n.phoneNumberId, token);
//     add("token", true, "Access token is valid.");
//   } catch (err) {
//     const f = connectError(err);
//     add("token", false, f.message, { metaCode: f.code });
//     if (f.reconnect)
//       await numbers.flagRuntimeError(n._id, orgId, {
//         code: f.code || 190,
//         message: f.message,
//         reconnect: true,
//       });
//     else
//       await WhatsAppNumber.updateOne(
//         { _id: n._id },
//         { $set: { lastHealthAt: new Date() } },
//       );
//     return {
//       ok: false,
//       steps,
//       number: (await WhatsAppNumber.findById(n._id)).toSafe(),
//     };
//   }
//   add(
//     "registered",
//     info.code_verification_status
//       ? info.code_verification_status === "VERIFIED"
//       : true,
//     info.code_verification_status === "VERIFIED"
//       ? "Number is verified."
//       : `Verification status: ${info.code_verification_status || "unknown"}.`,
//   );
//   add(
//     "coexistence",
//     true,
//     info.is_on_biz_app
//       ? "Number is also active in the WhatsApp Business app (coexistence)."
//       : "Cloud API only number.",
//   );
//   add(
//     "quality",
//     info.quality_rating !== "RED",
//     `Quality rating: ${info.quality_rating || "UNKNOWN"}.`,
//   );
//   add(
//     "displayName",
//     !info.name_status ||
//       ["APPROVED", "AVAILABLE_WITHOUT_REVIEW"].includes(info.name_status),
//     `Display name status: ${info.name_status || "unknown"}.`,
//   );
//   add(
//     "tier",
//     true,
//     `Messaging limit: ${info.messaging_limit_tier || "not reported"} (about ${numbers.tierToLimit(info.messaging_limit_tier)} new contacts / 24h).`,
//   );

//   let subOk = false;
//   try {
//     const d = await diagnose(n, token);
//     subOk = d.ok;
//     add("webhook", d.ok, d.summary, { details: d });
//   } catch (err) {
//     add("webhook", false, connectError(err).message);
//   }
//   add(
//     "payment",
//     !n.paymentIssue,
//     n.paymentIssue
//       ? "Meta reported a payment issue (131042). Fix billing in Meta Business Manager."
//       : "No payment issue reported.",
//   );
//   add(
//     "activity",
//     true,
//     n.lastWebhookAt
//       ? `Last webhook received ${n.lastWebhookAt.toISOString()}.`
//       : "No webhook received yet.",
//   );

//   const healthy = steps.every(
//     (s) => s.ok || ["quality", "activity"].includes(s.key),
//   );
//   const set = {
//     lastHealthAt: new Date(),
//     quality: info.quality_rating || n.quality,
//     messagingTier: info.messaging_limit_tier || n.messagingTier,
//     dailyLimit: numbers.tierToLimit(
//       info.messaging_limit_tier || n.messagingTier,
//     ),
//     nameStatus: info.name_status || n.nameStatus,
//     isCoexistence: !!info.is_on_biz_app,
//     displayPhone: info.display_phone_number || n.displayPhone,
//     verifiedName: info.verified_name || n.verifiedName,
//     webhookSubscribed: subOk,
//   };
//   // token works again -> clear a previous "reconnect required" state
//   if (n.status === "error" && n.lastError?.reconnectRequired) {
//     set.status = "connected";
//     set.sendPaused = false;
//     set.sendPausedReason = "";
//     set["lastError.reconnectRequired"] = false;
//     set["lastError.message"] = "";
//   }
//   await WhatsAppNumber.updateOne({ _id: n._id }, { $set: set });
//   return {
//     ok: healthy,
//     steps,
//     number: (await WhatsAppNumber.findById(n._id)).toSafe(),
//   };
// }

// /** Checks which webhook URL Meta will really use for this WABA / number. */
// async function diagnose(n, token) {
//   const overrideMode = !!env.meta.overrideEnabled; // this product owns a public webhook and overrides the WABA's callback
//   const expected = overrideMode ? env.meta.overrideUrl : "";
//   const shared = env.meta.sharedWebhookUrl || "";
//   const subs = await meta.getWabaSubscriptions(n.wabaId, token);
//   const rows = subs?.data || [];
//   const wabaOverride =
//     rows.map((r) => r.override_callback_uri).find(Boolean) || null;
//   let phoneOverride = null;
//   try {
//     const cfg = await meta.getPhoneWebhookConfig(n.phoneNumberId, token);
//     phoneOverride = cfg?.webhook_configuration?.override_callback_uri || null;
//   } catch {
//     /* field may be unavailable: informational only */
//   }
//   const effective =
//     phoneOverride ||
//     wabaOverride ||
//     shared ||
//     "(app-level webhook configured in the Meta dashboard)";
//   const appSubscribed = rows.length > 0;
//   const notes = [];
//   let ok = appSubscribed;
//   if (!appSubscribed)
//     notes.push(
//       "The app is not subscribed to this WhatsApp Business Account. Use 'Re-subscribe webhook'.",
//     );
//   if (overrideMode) {
//     if (phoneOverride && phoneOverride !== expected) {
//       ok = false;
//       notes.push(
//         "A phone-number-level override points to a different URL and takes precedence over the WABA override.",
//       );
//     } else if (!phoneOverride && wabaOverride !== expected) {
//       ok = false;
//       notes.push(
//         wabaOverride
//           ? "The WABA override points to a different URL (another product may have set it). Re-subscribe to take it over."
//           : "No WABA-level override is set: events go to the app-level webhook, which belongs to the other product.",
//       );
//     }
//   } else {
//     // forwarded mode: events must reach the shared app-level webhook (Visitsly), which forwards them to this API.
//     // Any override that points anywhere else (for example a stale one from the old direct setup) bypasses that forwarding.
//     for (const [label, url] of [
//       ["phone-number-level", phoneOverride],
//       ["WABA-level", wabaOverride],
//     ]) {
//       if (url && url !== shared) {
//         ok = false;
//         notes.push(
//           `A ${label} override_callback_uri is set (${url}). Meta sends this number's events there instead of the shared webhook, so they will not be forwarded. Re-subscribe, then re-check.`,
//         );
//       }
//     }
//   }
//   const okSummary = overrideMode
//     ? "Webhook is subscribed and points to this API."
//     : "App is subscribed. Events arrive through the shared Meta webhook and are forwarded to this API.";
//   return {
//     ok,
//     mode: env.meta.ingestMode,
//     expectedUrl: expected || null,
//     sharedUrl: shared || null,
//     wabaOverride,
//     phoneOverride,
//     effectiveUrl: effective,
//     appSubscribed,
//     notes,
//     summary: ok
//       ? okSummary
//       : notes[0] || "Webhook is not configured correctly.",
//   };
// }

// async function diagnostics(numberId, orgId) {
//   const creds = await numbers.getCredentials(numberId, orgId);
//   if (!creds) throw ApiError.notFound("WhatsApp number not found.");
//   if (!creds.token)
//     throw ApiError.badRequest(
//       "Stored token unreadable. Please reconnect.",
//       null,
//       "RECONNECT_REQUIRED",
//     );
//   try {
//     return await diagnose(creds.number, creds.token);
//   } catch (err) {
//     throwMeta(err);
//   }
// }

// async function resubscribe(numberId, orgId) {
//   const creds = await numbers.getCredentials(numberId, orgId);
//   if (!creds) throw ApiError.notFound("WhatsApp number not found.");
//   if (!creds.token)
//     throw ApiError.badRequest(
//       "Stored token unreadable. Please reconnect.",
//       null,
//       "RECONNECT_REQUIRED",
//     );
//   try {
//     const r = await subscribeWebhook(creds.number.wabaId, creds.token);
//     await WhatsAppNumber.updateOne(
//       { _id: creds.number._id },
//       {
//         $set: {
//           webhookSubscribed: true,
//           webhookOverrideActive: r.overrideActive,
//           webhookOverrideUrl: r.overrideActive ? env.meta.overrideUrl : "",
//         },
//       },
//     );
//     return { subscribed: true, overrideActive: r.overrideActive };
//   } catch (err) {
//     throwMeta(err);
//   }
// }

// // ───────────── Disconnect ─────────────
// async function disconnect(numberId, orgId) {
//   const n = await WhatsAppNumber.findOne({ _id: numberId, orgId }).select(
//     "+accessTokenEnc",
//   );
//   if (!n) throw ApiError.notFound("WhatsApp number not found.");
//   const busy = await Campaign.countDocuments({
//     orgId,
//     numberId: n._id,
//     status: { $in: ["running", "scheduled"] },
//   });
//   if (busy)
//     throw ApiError.conflict(
//       "This number has running or scheduled campaigns. Pause or cancel them first.",
//       { campaigns: busy },
//       "NUMBER_BUSY",
//     );
//   const others = await WhatsAppNumber.countDocuments({
//     wabaId: n.wabaId,
//     _id: { $ne: n._id },
//   });
//   const token = n.accessTokenEnc ? decrypt(n.accessTokenEnc) : null;
//   if (!others && token)
//     await meta.unsubscribeWaba(n.wabaId, token).catch((e) =>
//       logger.warn("[whatsapp] unsubscribe on disconnect failed", {
//         code: metaFields(e).code,
//       }),
//     );
//   await WhatsAppNumber.deleteOne({ _id: n._id, orgId });
//   if (n.isDefault) {
//     const next = await WhatsAppNumber.findOne({ orgId }).sort({ createdAt: 1 });
//     if (next)
//       await WhatsAppNumber.updateOne(
//         { _id: next._id },
//         { $set: { isDefault: true } },
//       );
//   }
//   await notify(orgId, {
//     type: "whatsapp_disconnected",
//     title: "WhatsApp number disconnected",
//     body: `${n.displayPhone || "A number"} was disconnected.`,
//     link: "/settings/whatsapp",
//     dedupeKey: `wa_disc:${n._id}:${dayStamp()}`,
//   });
//   return { disconnected: true };
// }

// async function setDefault(numberId, orgId) {
//   const n = await WhatsAppNumber.findOne({
//     _id: numberId,
//     orgId,
//     status: { $ne: "disconnected" },
//   });
//   if (!n) throw ApiError.notFound("WhatsApp number not found.");
//   await WhatsAppNumber.updateMany({ orgId }, { $set: { isDefault: false } });
//   await WhatsAppNumber.updateOne({ _id: n._id }, { $set: { isDefault: true } });
//   return (await WhatsAppNumber.findById(n._id)).toSafe();
// }

// module.exports = {
//   prepareEmbedded,
//   completeEmbedded,
//   connectManual,
//   startCoexistenceSync,
//   healthCheck,
//   diagnostics,
//   resubscribe,
//   disconnect,
//   setDefault,
//   subscribeWebhook,
//   assertNumberSlot,
// };

const env = require("../../config/env");
const {
  WhatsAppNumber,
  WhatsAppConnectionAttempt,
  Campaign,
} = require("../../models");
const meta = require("./metaClient");
const numbers = require("./numberService");
const ApiError = require("../../utils/ApiError");
const logger = require("../../utils/logger");
const { encrypt, decrypt } = require("../../utils/crypto");
const { connectError, metaFields } = require("../../utils/metaErrors");
const { maskPhone } = require("../../utils/mask");
const { limitsFor } = require("../../config/plans");
const planService = require("../org/planService");
const { notify, dayStamp } = require("../notifications/notificationService");
const visitslyRegistry = require("./visitslyRegistry");

const ATTEMPT_TTL_MS = 15 * 60 * 1000;

const throwMeta = (err, fallbackStatus = 400) => {
  if (err?.isOperational) throw err;
  const f = connectError(err);
  const code = f.reconnect ? "RECONNECT_REQUIRED" : "META_ERROR";
  throw new ApiError(
    fallbackStatus,
    f.message,
    { metaCode: f.code, metaSubcode: f.subcode, reconnect: f.reconnect },
    code,
  );
};

async function assertNumberSlot(org) {
  const limit = limitsFor(org).whatsappNumbers;
  if (limit === null) return;
  const count = await WhatsAppNumber.countDocuments({
    orgId: org._id,
    status: { $ne: "disconnected" },
  });
  if (count >= limit)
    throw planService.limitError(org, "whatsappNumbers", limit);
}

const cleanId = (v) =>
  String(v ?? "")
    .trim()
    .replace(/[^\d]/g, "");

// ───────────── Visitsly route registration ─────────────

async function registerVisitslyRoute({ phoneNumberId, wabaId, orgId }) {
  try {
    const result = await visitslyRegistry.register({
      phoneNumberId,
      wabaId,
      label: `BulkAutoPilot org ${String(orgId)}`,
    });

    if (!result?.registered) {
      logger.warn("[visitsly-registry] Route registration unsuccessful", {
        phoneNumberId: String(phoneNumberId),
        wabaId: String(wabaId),
        error: result?.error || "Unknown registration error",
      });

      return {
        registered: false,
        error: result?.error || "Visitsly route registration failed",
      };
    }

    logger.info("[visitsly-registry] Route registration successful", {
      phoneNumberId: String(phoneNumberId),
      wabaId: String(wabaId),
    });

    return result;
  } catch (err) {
    logger.warn("[visitsly-registry] Registration exception", {
      phoneNumberId: String(phoneNumberId),
      wabaId: String(wabaId),
      error: String(err.message || err).slice(0, 180),
    });

    return {
      registered: false,
      error: "Visitsly route registration failed",
    };
  }
}

// ───────────── webhook subscription ─────────────

/**
 * The Meta app (and its ONE public webhook) is shared with Visitsly, which forwards this product's events to
 * /api/internal/visitsly/whatsapp-webhook. So by default (WEBHOOK_INGEST_MODE=forwarded) the WABA is subscribed WITHOUT any
 * override_callback_uri: the shared app-level callback is never replaced. A WABA-level override is only sent when this product
 * owns a public webhook (direct/both mode) and META_WEBHOOK_OVERRIDE_ENABLED is on - see config/env.js.
 */
async function subscribeWebhook(wabaId, token) {
  const overrideOn = env.meta.overrideEnabled && env.meta.overrideUrl;

  if (overrideOn) {
    if (!env.meta.overrideVerifyToken)
      throw ApiError.badRequest(
        "Server webhook configuration is incomplete (META_WHATSAPP_VERIFY_TOKEN).",
        null,
        "SERVER_CONFIG",
      );

    if (env.meta.overrideUrl.length > 200)
      throw ApiError.badRequest(
        "Webhook override URL is longer than Meta's 200 character limit.",
        null,
        "SERVER_CONFIG",
      );

    if (!/^https:\/\//i.test(env.meta.overrideUrl))
      throw ApiError.badRequest(
        "PUBLIC_API_URL must be a public HTTPS URL for Meta to reach the webhook.",
        null,
        "SERVER_CONFIG",
      );
  }

  await meta.subscribeWaba(
    wabaId,
    token,
    overrideOn
      ? {
          overrideUrl: env.meta.overrideUrl,
          verifyToken: env.meta.overrideVerifyToken,
        }
      : {},
  );

  return { overrideActive: !!overrideOn };
}

async function trySubscribe(number, token) {
  if (!env.meta.autoSubscribe)
    return { subscribed: false, overrideActive: false, skipped: true };

  try {
    const r = await subscribeWebhook(number.wabaId, token);

    await WhatsAppNumber.updateOne(
      { _id: number._id },
      {
        $set: {
          webhookSubscribed: true,
          webhookOverrideActive: r.overrideActive,
          webhookOverrideUrl: r.overrideActive ? env.meta.overrideUrl : "",
        },
      },
    );

    return { subscribed: true, overrideActive: r.overrideActive };
  } catch (err) {
    const f = metaFields(err);

    logger.warn("[whatsapp] webhook subscription failed", {
      numberId: String(number._id),
      code: f.code,
      error: String(f.message).slice(0, 160),
    });

    await WhatsAppNumber.updateOne(
      { _id: number._id },
      { $set: { webhookSubscribed: false, webhookOverrideActive: false } },
    );

    return {
      subscribed: false,
      overrideActive: false,
      error: connectError(err).message,
    };
  }
}

// ───────────── Embedded Signup ─────────────

async function wabaFromToken(token) {
  // fallback when the front end did not pass waba_id: read the granted business-management target from debug_token
  const data = await meta.graph("GET", "/debug_token", {
    params: {
      input_token: token,
      access_token: `${env.meta.appId}|${env.meta.appSecret}`,
    },
  });

  const scope = (data?.data?.granular_scopes || []).find(
    (s) => s.scope === "whatsapp_business_management",
  );

  return scope?.target_ids?.[0] || null;
}

async function prepareEmbedded({ org, user, code, wabaId }) {
  planService.assertWritable(org);
  await assertNumberSlot(org);

  let token;

  try {
    token = await meta.exchangeCode(code);
  } catch (err) {
    throwMeta(err);
  }

  if (!token)
    throw ApiError.badRequest(
      "Meta did not return an access token. Please start again.",
      null,
      "META_ERROR",
    );

  let waba = cleanId(wabaId);

  try {
    if (!waba) waba = (await wabaFromToken(token)) || "";

    if (!waba)
      throw ApiError.badRequest(
        "Could not find your WhatsApp Business Account. Please finish all steps in the Meta popup and try again.",
        null,
        "NO_WABA",
      );

    const list = await meta.listWabaPhoneNumbers(waba, token);

    if (!list.length)
      throw ApiError.badRequest(
        "No phone number was found on this WhatsApp Business Account. Add a number in the Meta popup and try again.",
        null,
        "NO_NUMBERS",
      );

    const mapped = [];

    for (const p of list) {
      const existing = await WhatsAppNumber.findOne({ phoneNumberId: p.id })
        .select("orgId")
        .lean();

      mapped.push({
        phoneNumberId: String(p.id),
        displayPhone: p.display_phone_number || "",
        verifiedName: p.verified_name || "",
        isOnBizApp: !!p.is_on_biz_app,
        usedByOther: !!existing && String(existing.orgId) !== String(org._id),
        alreadyConnected:
          !!existing && String(existing.orgId) === String(org._id),
      });
    }

    const attempt = await WhatsAppConnectionAttempt.create({
      orgId: org._id,
      userId: user._id,
      payloadEnc: encrypt(JSON.stringify({ accessToken: token, wabaId: waba })),
      wabaId: waba,
      numbers: mapped.map(
        ({ phoneNumberId, displayPhone, verifiedName, isOnBizApp }) => ({
          phoneNumberId,
          displayPhone,
          verifiedName,
          isOnBizApp,
        }),
      ),
      expiresAt: new Date(Date.now() + ATTEMPT_TTL_MS),
    });

    return {
      attemptId: String(attempt._id),
      wabaId: waba,
      expiresAt: attempt.expiresAt,
      needsNumberSelection: mapped.filter((m) => !m.usedByOther).length > 1,
      numbers: mapped.map((m) => ({ ...m, needsPin: !m.isOnBizApp })),
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throwMeta(err);
  }
}

const PIN_RE = /^\d{6}$/;

async function completeEmbedded({ org, user, attemptId, phoneNumberId, pin }) {
  planService.assertWritable(org);

  // atomically claim the attempt (double clicks / parallel requests cannot both run)
  const attempt = await WhatsAppConnectionAttempt.findOneAndUpdate(
    {
      _id: attemptId,
      orgId: org._id,
      userId: user._id,
      status: "pending",
      expiresAt: { $gt: new Date() },
    },
    { $set: { status: "completing" } },
    { new: true },
  ).select("+payloadEnc");

  if (!attempt)
    throw ApiError.badRequest(
      "This connection session expired or is already being completed. Please start connecting again.",
      null,
      "ATTEMPT_EXPIRED",
    );

  const release = () =>
    WhatsAppConnectionAttempt.updateOne(
      { _id: attempt._id },
      { $set: { status: "pending" } },
    ).catch(() => {});

  try {
    const payload = JSON.parse(decrypt(attempt.payloadEnc) || "null");

    if (!payload?.accessToken)
      throw ApiError.badRequest(
        "Connection session is invalid. Please start again.",
        null,
        "ATTEMPT_EXPIRED",
      );

    const chosen =
      cleanId(phoneNumberId) ||
      (attempt.numbers.length === 1 ? attempt.numbers[0].phoneNumberId : "");

    if (!chosen || !attempt.numbers.some((n) => n.phoneNumberId === chosen))
      throw ApiError.badRequest(
        "Please choose one of the phone numbers shown.",
        null,
        "NUMBER_NOT_IN_LIST",
      );

    await numbers.assertNumberFree(chosen, org._id);
    await assertNumberSlot(org);

    let info;

    try {
      info = await meta.getPhoneInfo(chosen, payload.accessToken);
    } catch (err) {
      throwMeta(err);
    }

    const coexistence = !!info.is_on_biz_app;

    if (!coexistence) {
      if (!PIN_RE.test(String(pin || "")))
        throw ApiError.badRequest(
          "Enter the 6-digit PIN (two-step verification) for this number.",
          null,
          "PIN_REQUIRED",
        );

      try {
        await meta.registerNumber(chosen, pin, payload.accessToken);
      } catch (err) {
        const f = metaFields(err);
        if (!/already.{0,20}regist/i.test(String(f.message))) throwMeta(err);
      }
    }

    const saved = await numbers.saveNumber(
      org._id,
      {
        phoneNumberId: chosen,
        wabaId: payload.wabaId,
        displayPhone: info.display_phone_number,
        verifiedName: info.verified_name,
        connectionMethod: "embedded",
        isCoexistence: coexistence,
        quality: info.quality_rating,
        messagingTier: info.messaging_limit_tier,
        nameStatus: info.name_status,
      },
      payload.accessToken,
    );

    // Register this number in Visitsly so the shared Meta webhook can route events to BulkAutoPilot.
    const registry = await registerVisitslyRoute({
      phoneNumberId: chosen,
      wabaId: payload.wabaId,
      orgId: org._id,
    });

    const sub = await trySubscribe(saved, payload.accessToken);

    await WhatsAppConnectionAttempt.deleteOne({ _id: attempt._id });

    if (coexistence)
      await startCoexistenceSync(saved._id).catch((e) =>
        logger.warn("[coexistence] initial sync request failed", {
          error: e.message,
        }),
      );

    logger.info("[whatsapp] number connected", {
      orgId: String(org._id),
      phone: maskPhone(info.display_phone_number),
      coexistence,
      overrideActive: sub.overrideActive,
      registryRegistered: registry.registered,
    });

    const fresh = await WhatsAppNumber.findById(saved._id);

    const warnings = [];
    if (!sub.subscribed && !sub.skipped)
      warnings.push(sub.error || "Webhook subscription could not be created.");
    if (env.meta.forwardedWebhookEnabled && !registry.registered)
      warnings.push(registry.error);

    return {
      warnings,
      number: fresh.toSafe(),
      webhook: sub,
      coexistence,
      registry,
    };
  } catch (err) {
    await release();
    throw err;
  }
}

// ───────────── Manual connect ─────────────

const TOKEN_RE = /^[A-Za-z0-9_\-|.]+$/;

async function connectManual({ org, phoneNumberId, wabaId, accessToken }) {
  planService.assertWritable(org);

  const pid = cleanId(phoneNumberId);
  const waba = cleanId(wabaId);

  const token = String(accessToken ?? "")
    .trim()
    .replace(/^Bearer\s+/i, "")
    .replace(/\s+/g, "");

  if (!pid || pid.length < 8)
    throw ApiError.badRequest(
      "Phone Number ID looks wrong. Copy it from WhatsApp Manager > API setup.",
      null,
      "BAD_PHONE_NUMBER_ID",
    );

  if (!waba || waba.length < 8)
    throw ApiError.badRequest(
      "WhatsApp Business Account ID looks wrong.",
      null,
      "BAD_WABA_ID",
    );

  if (pid === waba)
    throw ApiError.badRequest(
      "Phone Number ID and Business Account ID must be different values. You pasted the same ID in both.",
      null,
      "IDS_SAME",
    );

  if (token.length < 50 || !TOKEN_RE.test(token))
    throw ApiError.badRequest(
      "That access token looks incomplete. Use a permanent System User token (it is long, usually starting with EAA).",
      null,
      "BAD_TOKEN",
    );

  await numbers.assertNumberFree(pid, org._id);
  await assertNumberSlot(org);

  let info;

  try {
    info = await meta.getPhoneInfo(pid, token);
  } catch (err) {
    throwMeta(err);
  }

  let list;

  try {
    list = await meta.listWabaPhoneNumbers(waba, token);
  } catch (err) {
    throwMeta(err);
  }

  if (!list.some((p) => String(p.id) === pid))
    throw ApiError.badRequest(
      "This phone number does not belong to that WhatsApp Business Account ID.",
      null,
      "NUMBER_NOT_IN_WABA",
    );

  const saved = await numbers.saveNumber(
    org._id,
    {
      phoneNumberId: pid,
      wabaId: waba,
      displayPhone: info.display_phone_number,
      verifiedName: info.verified_name,
      connectionMethod: "manual",
      isCoexistence: !!info.is_on_biz_app,
      quality: info.quality_rating,
      messagingTier: info.messaging_limit_tier,
      nameStatus: info.name_status,
    },
    token,
  );

  // Register this number in Visitsly so the shared Meta webhook can route events to BulkAutoPilot.
  const registry = await registerVisitslyRoute({
    phoneNumberId: pid,
    wabaId: waba,
    orgId: org._id,
  });

  const sub = await trySubscribe(saved, token);

  if (info.is_on_biz_app) await startCoexistenceSync(saved._id).catch(() => {});

  const fresh = await WhatsAppNumber.findById(saved._id);
  const warnings = [];

  if (!sub.subscribed)
    warnings.push(
      sub.error ||
        "Webhook subscription could not be created. Use 'Re-subscribe webhook' after fixing it.",
    );

  if (!registry.registered)
    warnings.push(registry.error || "Visitsly route registration failed.");

  if (
    info.code_verification_status &&
    info.code_verification_status !== "VERIFIED"
  )
    warnings.push(
      "This number is not verified/registered yet in WhatsApp Manager.",
    );

  return {
    number: fresh.toSafe(),
    webhook: sub,
    warnings,
    registry,
  };
}

// ───────────── Coexistence ─────────────

async function startCoexistenceSync(numberId) {
  const creds = await numbers.getCredentials(numberId);

  if (!creds?.token) return { skipped: true };

  const n = creds.number;

  // Meta allows the contacts/history sync request only once (first 24h after onboarding)
  if (n.coexistence?.syncRequestedAt && !n.coexistence?.lastSyncError)
    return { skipped: true, reason: "already_requested" };

  const set = { "coexistence.syncRequestedAt": new Date() };

  try {
    const a = await meta.requestCoexistenceSync(
      n.phoneNumberId,
      "smb_app_state_sync",
      creds.token,
    );

    set["coexistence.contactsSyncId"] = a?.request_id || "";

    const b = await meta.requestCoexistenceSync(
      n.phoneNumberId,
      "history",
      creds.token,
    );

    set["coexistence.historySyncId"] = b?.request_id || "";
    set["coexistence.lastSyncError"] = "";
  } catch (err) {
    set["coexistence.lastSyncError"] = connectError(err).message;

    await WhatsAppNumber.updateOne(
      { _id: n._id },
      { $set: set, $inc: { "coexistence.syncAttempts": 1 } },
    );

    throw err;
  }

  await WhatsAppNumber.updateOne({ _id: n._id }, { $set: set });

  return { requested: true };
}

// ───────────── Health, diagnostics, re-subscribe ─────────────

async function healthCheck(numberId, orgId) {
  const creds = await numbers.getCredentials(numberId, orgId);

  if (!creds) throw ApiError.notFound("WhatsApp number not found.");

  const { number: n, token } = creds;
  const steps = [];

  const add = (key, ok, message, extra = {}) =>
    steps.push({ key, ok, message, ...extra });

  if (!token) {
    add(
      "token",
      false,
      "The stored access token cannot be read. Please reconnect WhatsApp.",
    );

    await numbers.flagRuntimeError(n._id, orgId, {
      code: 190,
      message: "Stored token unreadable.",
      reconnect: true,
    });

    return {
      ok: false,
      steps,
      number: (await WhatsAppNumber.findById(n._id)).toSafe(),
    };
  }

  let info = null;

  try {
    info = await meta.getPhoneInfo(n.phoneNumberId, token);
    add("token", true, "Access token is valid.");
  } catch (err) {
    const f = connectError(err);

    add("token", false, f.message, { metaCode: f.code });

    if (f.reconnect)
      await numbers.flagRuntimeError(n._id, orgId, {
        code: f.code || 190,
        message: f.message,
        reconnect: true,
      });
    else
      await WhatsAppNumber.updateOne(
        { _id: n._id },
        { $set: { lastHealthAt: new Date() } },
      );

    return {
      ok: false,
      steps,
      number: (await WhatsAppNumber.findById(n._id)).toSafe(),
    };
  }

  add(
    "registered",
    info.code_verification_status
      ? info.code_verification_status === "VERIFIED"
      : true,
    info.code_verification_status === "VERIFIED"
      ? "Number is verified."
      : `Verification status: ${info.code_verification_status || "unknown"}.`,
  );

  add(
    "coexistence",
    true,
    info.is_on_biz_app
      ? "Number is also active in the WhatsApp Business app (coexistence)."
      : "Cloud API only number.",
  );

  add(
    "quality",
    info.quality_rating !== "RED",
    `Quality rating: ${info.quality_rating || "UNKNOWN"}.`,
  );

  add(
    "displayName",
    !info.name_status ||
      ["APPROVED", "AVAILABLE_WITHOUT_REVIEW"].includes(info.name_status),
    `Display name status: ${info.name_status || "unknown"}.`,
  );

  add(
    "tier",
    true,
    `Messaging limit: ${info.messaging_limit_tier || "not reported"} (about ${numbers.tierToLimit(info.messaging_limit_tier)} new contacts / 24h).`,
  );

  let subOk = false;

  try {
    const d = await diagnose(n, token);
    subOk = d.ok;
    add("webhook", d.ok, d.summary, { details: d });
  } catch (err) {
    add("webhook", false, connectError(err).message);
  }

  // Without this route Visitsly keeps the number's messages. Registering is idempotent, so it also repairs it.
  if (env.meta.forwardedWebhookEnabled) {
    const route = await registerVisitslyRoute({ phoneNumberId: n.phoneNumberId, wabaId: n.wabaId, orgId });
    add("route", route.registered, route.registered ? "Incoming messages are routed to this app." : route.error);
  }

  add(
    "payment",
    !n.paymentIssue,
    n.paymentIssue
      ? "Meta reported a payment issue (131042). Fix billing in Meta Business Manager."
      : "No payment issue reported.",
  );

  add(
    "activity",
    true,
    n.lastWebhookAt
      ? `Last webhook received ${n.lastWebhookAt.toISOString()}.`
      : "No webhook received yet.",
  );

  const healthy = steps.every(
    (s) => s.ok || ["quality", "activity"].includes(s.key),
  );

  const set = {
    lastHealthAt: new Date(),
    quality: info.quality_rating || n.quality,
    messagingTier: info.messaging_limit_tier || n.messagingTier,
    dailyLimit: numbers.tierToLimit(
      info.messaging_limit_tier || n.messagingTier,
    ),
    nameStatus: info.name_status || n.nameStatus,
    isCoexistence: !!info.is_on_biz_app,
    displayPhone: info.display_phone_number || n.displayPhone,
    verifiedName: info.verified_name || n.verifiedName,
    webhookSubscribed: subOk,
  };

  // token works again -> clear a previous "reconnect required" state
  if (n.status === "error" && n.lastError?.reconnectRequired) {
    set.status = "connected";
    set.sendPaused = false;
    set.sendPausedReason = "";
    set["lastError.reconnectRequired"] = false;
    set["lastError.message"] = "";
  }

  await WhatsAppNumber.updateOne({ _id: n._id }, { $set: set });

  return {
    ok: healthy,
    steps,
    number: (await WhatsAppNumber.findById(n._id)).toSafe(),
  };
}

/** Checks which webhook URL Meta will really use for this WABA / number. */
async function diagnose(n, token) {
  const overrideMode = !!env.meta.overrideEnabled;
  const expected = overrideMode ? env.meta.overrideUrl : "";
  const shared = env.meta.sharedWebhookUrl || "";

  const subs = await meta.getWabaSubscriptions(n.wabaId, token);
  const rows = subs?.data || [];

  const wabaOverride =
    rows.map((r) => r.override_callback_uri).find(Boolean) || null;

  let phoneOverride = null;

  try {
    const cfg = await meta.getPhoneWebhookConfig(n.phoneNumberId, token);
    phoneOverride = cfg?.webhook_configuration?.override_callback_uri || null;
  } catch {
    /* field may be unavailable: informational only */
  }

  const effective =
    phoneOverride ||
    wabaOverride ||
    shared ||
    "(app-level webhook configured in the Meta dashboard)";

  const appSubscribed = rows.length > 0;
  const notes = [];
  let ok = appSubscribed;

  if (!appSubscribed)
    notes.push(
      "The app is not subscribed to this WhatsApp Business Account. Use 'Re-subscribe webhook'.",
    );

  if (overrideMode) {
    if (phoneOverride && phoneOverride !== expected) {
      ok = false;
      notes.push(
        "A phone-number-level override points to a different URL and takes precedence over the WABA override.",
      );
    } else if (!phoneOverride && wabaOverride !== expected) {
      ok = false;
      notes.push(
        wabaOverride
          ? "The WABA override points to a different URL (another product may have set it). Re-subscribe to take it over."
          : "No WABA-level override is set: events go to the app-level webhook, which belongs to the other product.",
      );
    }
  } else {
    // forwarded mode: events must reach the shared app-level webhook (Visitsly), which forwards them to this API.
    // Any override that points anywhere else bypasses that forwarding.
    for (const [label, url] of [
      ["phone-number-level", phoneOverride],
      ["WABA-level", wabaOverride],
    ]) {
      if (url && url !== shared) {
        ok = false;
        notes.push(
          `A ${label} override_callback_uri is set (${url}). Meta sends this number's events there instead of the shared webhook, so they will not be forwarded. Re-subscribe, then re-check.`,
        );
      }
    }
  }

  const okSummary = overrideMode
    ? "Webhook is subscribed and points to this API."
    : "App is subscribed. Events arrive through the shared Meta webhook and are forwarded to this API.";

  return {
    ok,
    mode: env.meta.ingestMode,
    expectedUrl: expected || null,
    sharedUrl: shared || null,
    wabaOverride,
    phoneOverride,
    effectiveUrl: effective,
    appSubscribed,
    notes,
    summary: ok
      ? okSummary
      : notes[0] || "Webhook is not configured correctly.",
  };
}

async function diagnostics(numberId, orgId) {
  const creds = await numbers.getCredentials(numberId, orgId);

  if (!creds) throw ApiError.notFound("WhatsApp number not found.");

  if (!creds.token)
    throw ApiError.badRequest(
      "Stored token unreadable. Please reconnect.",
      null,
      "RECONNECT_REQUIRED",
    );

  try {
    return await diagnose(creds.number, creds.token);
  } catch (err) {
    throwMeta(err);
  }
}

async function resubscribe(numberId, orgId) {
  const creds = await numbers.getCredentials(numberId, orgId);

  if (!creds) throw ApiError.notFound("WhatsApp number not found.");

  if (!creds.token)
    throw ApiError.badRequest(
      "Stored token unreadable. Please reconnect.",
      null,
      "RECONNECT_REQUIRED",
    );

  try {
    const r = await subscribeWebhook(creds.number.wabaId, creds.token);

    await WhatsAppNumber.updateOne(
      { _id: creds.number._id },
      {
        $set: {
          webhookSubscribed: true,
          webhookOverrideActive: r.overrideActive,
          webhookOverrideUrl: r.overrideActive ? env.meta.overrideUrl : "",
        },
      },
    );

    const warnings = [];
    if (env.meta.forwardedWebhookEnabled) {
      const route = await registerVisitslyRoute({ phoneNumberId: creds.number.phoneNumberId, wabaId: creds.number.wabaId, orgId });
      if (!route.registered) warnings.push(route.error);
    }

    return { subscribed: true, overrideActive: r.overrideActive, warnings };
  } catch (err) {
    throwMeta(err);
  }
}

// ───────────── Disconnect ─────────────

async function disconnect(numberId, orgId) {
  const n = await WhatsAppNumber.findOne({ _id: numberId, orgId }).select(
    "+accessTokenEnc",
  );

  if (!n) throw ApiError.notFound("WhatsApp number not found.");

  const busy = await Campaign.countDocuments({
    orgId,
    numberId: n._id,
    status: { $in: ["running", "scheduled"] },
  });

  if (busy)
    throw ApiError.conflict(
      "This number has running or scheduled campaigns. Pause or cancel them first.",
      { campaigns: busy },
      "NUMBER_BUSY",
    );

  const others = await WhatsAppNumber.countDocuments({
    wabaId: n.wabaId,
    _id: { $ne: n._id },
  });

  const token = n.accessTokenEnc ? decrypt(n.accessTokenEnc) : null;

  if (!others && token)
    await meta.unsubscribeWaba(n.wabaId, token).catch((e) =>
      logger.warn("[whatsapp] unsubscribe on disconnect failed", {
        code: metaFields(e).code,
      }),
    );

  await WhatsAppNumber.deleteOne({ _id: n._id, orgId });

  if (n.isDefault) {
    const next = await WhatsAppNumber.findOne({ orgId }).sort({ createdAt: 1 });

    if (next)
      await WhatsAppNumber.updateOne(
        { _id: next._id },
        { $set: { isDefault: true } },
      );
  }

  await notify(orgId, {
    type: "whatsapp_disconnected",
    title: "WhatsApp number disconnected",
    body: `${n.displayPhone || "A number"} was disconnected.`,
    link: "/settings/whatsapp",
    dedupeKey: `wa_disc:${n._id}:${dayStamp()}`,
  });

  return { disconnected: true };
}

async function setDefault(numberId, orgId) {
  const n = await WhatsAppNumber.findOne({
    _id: numberId,
    orgId,
    status: { $ne: "disconnected" },
  });

  if (!n) throw ApiError.notFound("WhatsApp number not found.");

  await WhatsAppNumber.updateMany({ orgId }, { $set: { isDefault: false } });
  await WhatsAppNumber.updateOne({ _id: n._id }, { $set: { isDefault: true } });

  return (await WhatsAppNumber.findById(n._id)).toSafe();
}

module.exports = {
  prepareEmbedded,
  completeEmbedded,
  connectManual,
  startCoexistenceSync,
  healthCheck,
  diagnostics,
  resubscribe,
  disconnect,
  setDefault,
  subscribeWebhook,
  assertNumberSlot,
};
