// /**
//  * Production environment checks. Reports the NAME of a bad variable, never its value.
//  * STRICT_PROD_ENV=true  -> server.js exits when a problem is found.
//  * otherwise             -> only a loud warning.
//  */
// const env = require("./env");

// const weak = (v) => !v || /change_me|changeme|example|secret123|password/i.test(String(v)) || String(v).length < 32;

// function getProdEnvProblems() {
//   if (!env.isProd) return [];
//   const problems = [];
//   const add = (name, reason) => problems.push({ name, reason });

//   if (weak(env.jwt.accessSecret)) add("JWT_ACCESS_SECRET", "missing, weak or default (need 32+ random characters)");
//   if (weak(env.jwt.refreshSecret)) add("JWT_REFRESH_SECRET", "missing, weak or default (need 32+ random characters)");
//   if (env.jwt.accessSecret && env.jwt.accessSecret === env.jwt.refreshSecret)
//     add("JWT_REFRESH_SECRET", "must differ from JWT_ACCESS_SECRET");
//   if (weak(env.encryptionKey)) add("ENCRYPTION_KEY", "missing, weak or default (need 32+ random characters)");
//   if (!env.mongoUri || /127\.0\.0\.1|localhost/.test(env.mongoUri)) add("MONGO_URI", "missing or points to localhost");
//   if (!env.meta.appSecret) add("META_WHATSAPP_APP_SECRET", "empty: webhook signatures cannot be verified (all webhooks are rejected)");
//   if (!env.meta.verifyToken) add("META_WHATSAPP_VERIFY_TOKEN", "empty: Meta cannot verify the webhook URL");
//   if (!env.publicApiUrl) add("PUBLIC_API_URL", "empty: the WABA webhook override URL cannot be built");
//   else if (!/^https:\/\//i.test(env.publicApiUrl)) add("PUBLIC_API_URL", "must be a public HTTPS URL");
//   if (env.meta.overrideUrl && env.meta.overrideUrl.length > 200) add("PUBLIC_API_URL", "webhook override URL is longer than Meta's 200 character limit");
//   if (!env.cookie.secure) add("COOKIE_SECURE", "should be true in production (HTTPS)");
//   if (!env.brevo.apiKey || !env.brevo.fromEmail) add("BREVO_API_KEY", "Brevo is not configured: verification e-mails cannot be sent");
//   if (!env.meta.appId) add("META_APP_ID", "empty: Embedded Signup and template media upload will not work");
//   return problems;
// }

// module.exports = { getProdEnvProblems };

/**
 * Production environment checks. Reports the NAME of a bad variable, never its value.
 * STRICT_PROD_ENV=true  -> server.js exits when a problem is found.
 * otherwise             -> only a loud warning.
 */
const env = require("./env");

const weak = (v) =>
  !v ||
  /change_me|changeme|example|secret123|password/i.test(String(v)) ||
  String(v).length < 32;

function getProdEnvProblems() {
  if (!env.isProd) return [];
  const problems = [];
  const add = (name, reason) => problems.push({ name, reason });

  if (weak(env.jwt.accessSecret))
    add(
      "JWT_ACCESS_SECRET",
      "missing, weak or default (need 32+ random characters)",
    );
  if (weak(env.jwt.refreshSecret))
    add(
      "JWT_REFRESH_SECRET",
      "missing, weak or default (need 32+ random characters)",
    );
  if (env.jwt.accessSecret && env.jwt.accessSecret === env.jwt.refreshSecret)
    add("JWT_REFRESH_SECRET", "must differ from JWT_ACCESS_SECRET");
  if (weak(env.encryptionKey))
    add(
      "ENCRYPTION_KEY",
      "missing, weak or default (need 32+ random characters)",
    );
  if (!env.mongoUri || /127\.0\.0\.1|localhost/.test(env.mongoUri))
    add("MONGO_URI", "missing or points to localhost");
  // same Meta app as Visitsly: used for the Embedded Signup token exchange and for (optional) signature checks
  if (!env.meta.appSecret)
    add(
      "META_WHATSAPP_APP_SECRET",
      "empty: Embedded Signup token exchange and webhook signature checks cannot work",
    );
  if (env.meta.forwardedWebhookEnabled && weak(env.internalWebhook.secret))
    add(
      "INTERNAL_WEBHOOK_SECRET",
      "missing or weak (need 32+ random characters): forwarded Visitsly webhooks are rejected without it",
    );
  if (env.meta.directWebhookEnabled && !env.meta.verifyToken)
    add(
      "META_WHATSAPP_VERIFY_TOKEN",
      "empty: Meta cannot verify this API's own webhook URL (WEBHOOK_INGEST_MODE is not 'forwarded')",
    );
  if (env.meta.overrideEnabled) {
    if (!env.publicApiUrl)
      add(
        "PUBLIC_API_URL",
        "empty: the WABA webhook override URL cannot be built",
      );
    else if (!/^https:\/\//i.test(env.publicApiUrl))
      add("PUBLIC_API_URL", "must be a public HTTPS URL");
    if (env.meta.overrideUrl && env.meta.overrideUrl.length > 200)
      add(
        "PUBLIC_API_URL",
        "webhook override URL is longer than Meta's 200 character limit",
      );
  }
  if (!env.cookie.secure)
    add("COOKIE_SECURE", "should be true in production (HTTPS)");
  if (!env.brevo.apiKey || !env.brevo.fromEmail)
    add(
      "BREVO_API_KEY",
      "Brevo is not configured: verification e-mails cannot be sent",
    );
  if (!env.meta.appId)
    add(
      "META_APP_ID",
      "empty: Embedded Signup and template media upload will not work",
    );
  return problems;
}

module.exports = { getProdEnvProblems };
