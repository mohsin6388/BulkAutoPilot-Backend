/**
 * Thin Meta Graph API client. The customer's access token travels ONLY in the Authorization header
 * (never in the URL), so it cannot leak through logs or proxies. Errors are normalized by utils/metaErrors.
 */
const axios = require("axios");
const env = require("../../config/env");

const base = () => `https://graph.facebook.com/${env.meta.apiVersion}`;

async function graph(method, path, { token, params, data, headers, timeout = 20000, absolute = false } = {}) {
  const res = await axios.request({
    method,
    url: absolute ? path : `${base()}${path.startsWith("/") ? path : "/" + path}`,
    params,
    data,
    timeout,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(headers || {}) },
    maxBodyLength: 20 * 1024 * 1024,
  });
  return res.data;
}

// ── OAuth ──
async function exchangeCode(code) {
  if (!env.meta.appId || !env.meta.appSecret) throw Object.assign(new Error("META_APP_ID / META_WHATSAPP_APP_SECRET are not configured."), { statusCode: 500, isOperational: true });
  const data = await graph("GET", "/oauth/access_token", { params: { client_id: env.meta.appId, client_secret: env.meta.appSecret, code } });
  return data.access_token;
}

// ── WABA / numbers ──
const PHONE_FIELDS = "id,display_phone_number,verified_name,quality_rating,name_status,code_verification_status,platform_type,is_on_biz_app,messaging_limit_tier,throughput,status";

async function listWabaPhoneNumbers(wabaId, token) {
  const out = [];
  let next = null;
  let guard = 0;
  do {
    const data = next
      ? await graph("GET", next, { token, absolute: true })
      : await graph("GET", `/${wabaId}/phone_numbers`, { token, params: { fields: PHONE_FIELDS, limit: 50 } });
    out.push(...(data.data || []));
    next = data.paging?.next || null;
    guard += 1;
  } while (next && guard < 20);
  return out;
}

const getPhoneInfo = (phoneNumberId, token) => graph("GET", `/${phoneNumberId}`, { token, params: { fields: PHONE_FIELDS } });
const getWaba = (wabaId, token) => graph("GET", `/${wabaId}`, { token, params: { fields: "id,name,currency,message_template_namespace,account_review_status" } });

/** Used by manual connect to confirm the token can see this WABA's numbers. */
const registerNumber = (phoneNumberId, pin, token) =>
  graph("POST", `/${phoneNumberId}/register`, { token, data: { messaging_product: "whatsapp", pin: String(pin) } });

const requestCoexistenceSync = (phoneNumberId, syncType, token) =>
  graph("POST", `/${phoneNumberId}/smb_app_data`, { token, data: { messaging_product: "whatsapp", sync_type: syncType } });

// ── Webhook subscription (WABA level, with override) ──
async function subscribeWaba(wabaId, token, { overrideUrl, verifyToken } = {}) {
  const body = overrideUrl ? { override_callback_uri: overrideUrl, verify_token: verifyToken } : undefined;
  return graph("POST", `/${wabaId}/subscribed_apps`, { token, data: body });
}
const getWabaSubscriptions = (wabaId, token) => graph("GET", `/${wabaId}/subscribed_apps`, { token });
const unsubscribeWaba = (wabaId, token) => graph("DELETE", `/${wabaId}/subscribed_apps`, { token });
/** Phone-number-level override (takes precedence over the WABA one). Read only: used by diagnostics. */
const getPhoneWebhookConfig = (phoneNumberId, token) => graph("GET", `/${phoneNumberId}`, { token, params: { fields: "webhook_configuration" } });

// ── Sending ──
const sendMessagePayload = (phoneNumberId, payload, token) =>
  graph("POST", `/${phoneNumberId}/messages`, { token, data: { messaging_product: "whatsapp", recipient_type: "individual", ...payload }, timeout: 25000 });

const sendText = (phoneNumberId, to, body, token, { previewUrl = false } = {}) =>
  sendMessagePayload(phoneNumberId, { to, type: "text", text: { body, preview_url: previewUrl } }, token);

function buildTemplateComponents({ headerFormat, headerMediaUrl, headerParams = [], bodyParams = [], buttonParams = [] }) {
  const components = [];
  if (headerFormat && headerFormat !== "NONE" && headerFormat !== "TEXT" && headerMediaUrl) {
    const kind = headerFormat.toLowerCase(); // image | video | document
    components.push({ type: "header", parameters: [{ type: kind, [kind]: { link: headerMediaUrl } }] });
  } else if (headerFormat === "TEXT" && headerParams.length) {
    components.push({ type: "header", parameters: headerParams.map((t) => ({ type: "text", text: String(t) })) });
  }
  if (bodyParams.length) components.push({ type: "body", parameters: bodyParams.map((t) => ({ type: "text", text: String(t) })) });
  for (const b of buttonParams) {
    components.push({ type: "button", sub_type: "url", index: String(b.index), parameters: [{ type: "text", text: String(b.text) }] });
  }
  return components;
}

const sendTemplate = (phoneNumberId, to, { name, language, components }, token) =>
  sendMessagePayload(phoneNumberId, { to, type: "template", template: { name, language: { code: language }, ...(components?.length ? { components } : {}) } }, token);

const markRead = (phoneNumberId, wamid, token) =>
  graph("POST", `/${phoneNumberId}/messages`, { token, data: { messaging_product: "whatsapp", status: "read", message_id: wamid }, timeout: 10000 });

// ── Templates ──
const TEMPLATE_FIELDS = "id,name,language,status,category,components,rejected_reason,quality_score";
async function listTemplates(wabaId, token) {
  const out = [];
  let next = null;
  let guard = 0;
  do {
    const data = next
      ? await graph("GET", next, { token, absolute: true })
      : await graph("GET", `/${wabaId}/message_templates`, { token, params: { fields: TEMPLATE_FIELDS, limit: 100 } });
    out.push(...(data.data || []));
    next = data.paging?.next || null;
    guard += 1;
  } while (next && guard < 30);
  return out;
}
const createTemplate = (wabaId, body, token) => graph("POST", `/${wabaId}/message_templates`, { token, data: body, timeout: 30000 });
const deleteTemplate = (wabaId, name, token) => graph("DELETE", `/${wabaId}/message_templates`, { token, params: { name } });

/** Resumable upload for template header examples -> returns the upload handle ("h"). */
async function uploadTemplateMedia(buffer, mimeType, fileName, token) {
  if (!env.meta.appId) throw Object.assign(new Error("META_APP_ID is not configured."), { statusCode: 500, isOperational: true });
  const session = await graph("POST", `/${env.meta.appId}/uploads`, { token, params: { file_length: buffer.length, file_type: mimeType, file_name: fileName } });
  const up = await axios.post(`${base()}/${session.id}`, buffer, {
    headers: { Authorization: `OAuth ${token}`, file_offset: "0", "Content-Type": "application/octet-stream" },
    timeout: 60000,
    maxBodyLength: 30 * 1024 * 1024,
  });
  return up.data.h;
}

module.exports = {
  graph, exchangeCode, listWabaPhoneNumbers, getPhoneInfo, getWaba, registerNumber, requestCoexistenceSync,
  subscribeWaba, getWabaSubscriptions, unsubscribeWaba, getPhoneWebhookConfig,
  sendMessagePayload, sendText, sendTemplate, buildTemplateComponents, markRead,
  listTemplates, createTemplate, deleteTemplate, uploadTemplateMedia, PHONE_FIELDS,
};
