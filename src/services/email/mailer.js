const axios = require("axios");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const { maskEmail } = require("../../utils/mask");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function layout(title, bodyHtml, ctaText, ctaUrl) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:10px;padding:32px">
<tr><td><h2 style="margin:0 0 16px;font-size:20px">${esc(title)}</h2>${bodyHtml}
${ctaUrl ? `<p style="margin:28px 0"><a href="${esc(ctaUrl)}" style="background:#16a34a;color:#fff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:bold">${esc(ctaText)}</a></p>
<p style="font-size:12px;color:#6b7280">If the button does not work, copy this link:<br>${esc(ctaUrl)}</p>` : ""}
<p style="font-size:12px;color:#9ca3af;margin-top:24px">${esc(env.productName)}</p></td></tr></table></td></tr></table></body></html>`;
}

/** Sends through Brevo's transactional API. Returns { sent, skipped?, error? } and never throws. */
async function sendMail({ to, subject, html, text }) {
  if (!env.brevo.apiKey || !env.brevo.fromEmail) {
    logger.warn("[mail] Brevo not configured: e-mail not sent", { to: maskEmail(to), subject });
    return { sent: false, skipped: true };
  }
  try {
    await axios.post(
      "https://api.brevo.com/v3/smtp/email",
      {
        sender: { name: env.brevo.fromName, email: env.brevo.fromEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text || undefined,
        ...(env.brevo.replyTo ? { replyTo: { email: env.brevo.replyTo } } : {}),
      },
      { headers: { "api-key": env.brevo.apiKey, "content-type": "application/json", accept: "application/json" }, timeout: 15000 }
    );
    return { sent: true };
  } catch (err) {
    logger.error("[mail] Brevo send failed", { to: maskEmail(to), status: err.response?.status, error: err.response?.data?.message || err.message });
    return { sent: false, error: "mail_failed" };
  }
}

const link = (path, token) => `${env.appBaseUrl}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;

const sendVerificationEmail = (to, name, token) =>
  sendMail({
    to,
    subject: `Verify your email for ${env.productName}`,
    html: layout(`Welcome${name ? ", " + name : ""}!`, `<p>Please confirm your email address to activate your ${esc(env.productName)} workspace. This link expires in ${env.emailVerificationExpiresHours} hours.</p>`, "Verify email", link("/verify-email", token)),
    text: `Verify your email: ${link("/verify-email", token)}`,
  });

const sendPasswordResetEmail = (to, name, token) =>
  sendMail({
    to,
    subject: `Reset your ${env.productName} password`,
    html: layout("Reset your password", `<p>We received a request to reset your password. This link expires in ${env.resetTokenExpiresMin} minutes. If this was not you, ignore this email.</p>`, "Reset password", link("/reset-password", token)),
    text: `Reset your password: ${link("/reset-password", token)}`,
  });

const sendInviteEmail = (to, inviterName, orgName, token) =>
  sendMail({
    to,
    subject: `${inviterName || "A teammate"} invited you to ${orgName} on ${env.productName}`,
    html: layout("You have been invited", `<p>${esc(inviterName || "A teammate")} invited you to join <b>${esc(orgName)}</b> on ${esc(env.productName)}. This invitation expires in ${env.inviteExpiresDays} days.</p>`, "Accept invitation", link("/accept-invite", token)),
    text: `Accept your invitation: ${link("/accept-invite", token)}`,
  });

module.exports = { sendMail, sendVerificationEmail, sendPasswordResetEmail, sendInviteEmail };
