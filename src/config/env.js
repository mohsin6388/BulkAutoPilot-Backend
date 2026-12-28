// require("dotenv").config();

// const isOn = (v, def = false) => {
//   if (v === undefined || v === null || String(v).trim() === "") return def;
//   return /^(1|true|yes|on)$/i.test(String(v).trim());
// };
// const intOf = (v, def, { min = -Infinity, max = Infinity } = {}) => {
//   const n = parseInt(String(v ?? ""), 10);
//   if (!Number.isFinite(n)) return def;
//   return Math.min(max, Math.max(min, n));
// };
// const list = (v) =>
//   String(v || "")
//     .split(",")
//     .map((s) => s.trim())
//     .filter(Boolean);
// const stripSlash = (v) => String(v || "").trim().replace(/\/+$/, "");

// const nodeEnv = process.env.NODE_ENV || "development";
// const isProd = nodeEnv === "production";

// // Dev/test fallbacks exist ONLY outside production. In production a missing
// // secret is reported by config/prodEnvCheck.js (and stops the server when STRICT_PROD_ENV=true).
// const devFallback = (name, value) => process.env[name] || (isProd ? "" : value);

// const publicApiUrl = stripSlash(process.env.PUBLIC_API_URL);
// const verifyToken = process.env.META_WHATSAPP_VERIFY_TOKEN || "";

// const env = {
//   nodeEnv,
//   isProd,
//   port: intOf(process.env.PORT, 5030, { min: 1, max: 65535 }),
//   clientUrl: stripSlash(process.env.CLIENT_URL) || "http://localhost:5173",
//   adminUrl: stripSlash(process.env.ADMIN_URL) || "",
//   appBaseUrl: stripSlash(process.env.APP_BASE_URL) || "http://localhost:5173",
//   publicApiUrl,
//   corsOrigins: list(process.env.CORS_ORIGINS),
//   productName: String(process.env.PRODUCT_NAME || "BulkAutopilot").trim(),
//   signupEnabled: isOn(process.env.SIGNUP_ENABLED, true),
//   strictProdEnv: isOn(process.env.STRICT_PROD_ENV, false),
//   runWorkers: isOn(process.env.RUN_WORKERS, true),

//   cookie: {
//     secure: isOn(process.env.COOKIE_SECURE, false),
//     sameSite:
//       process.env.COOKIE_SAME_SITE ||
//       (isOn(process.env.COOKIE_SECURE, false) ? "none" : "lax"),
//     domain: process.env.COOKIE_DOMAIN || undefined,
//   },

//   mongoUri: devFallback("MONGO_URI", "mongodb://127.0.0.1:27017/bulkautopilot"),

//   jwt: {
//     accessSecret: devFallback("JWT_ACCESS_SECRET", "dev_access_secret_change_me_0123456789"),
//     refreshSecret: devFallback("JWT_REFRESH_SECRET", "dev_refresh_secret_change_me_0123456789"),
//     accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "8h",
//     refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
//   },
//   encryptionKey: devFallback("ENCRYPTION_KEY", "dev_encryption_key_change_me_0123456789"),

//   rateLimit: {
//     windowMin: intOf(process.env.RATE_LIMIT_WINDOW_MIN, 15, { min: 1 }),
//     max: intOf(process.env.RATE_LIMIT_MAX, 600, { min: 1 }),
//     authMax: intOf(process.env.AUTH_RATE_LIMIT_MAX, 30, { min: 1 }),
//   },

//   resetTokenExpiresMin: intOf(process.env.RESET_TOKEN_EXPIRES_MIN, 30, { min: 5, max: 1440 }),
//   emailVerificationExpiresHours: intOf(process.env.EMAIL_VERIFICATION_EXPIRES_HOURS, 24, { min: 1, max: 72 }),
//   inviteExpiresDays: intOf(process.env.INVITE_EXPIRES_DAYS, 7, { min: 1, max: 30 }),
//   trialDays: intOf(process.env.TRIAL_DAYS, 7, { min: 1, max: 90 }),
//   disposableEmailDomains: list(process.env.DISPOSABLE_EMAIL_DOMAINS).map((d) => d.toLowerCase().replace(/^@/, "")),

//   brevo: {
//     apiKey: process.env.BREVO_API_KEY || null,
//     fromEmail: String(process.env.BREVO_FROM_EMAIL || "").trim(),
//     fromName: String(process.env.BREVO_FROM_NAME || process.env.PRODUCT_NAME || "BulkAutopilot").trim(),
//     replyTo: String(process.env.EMAIL_REPLY_TO || "").trim(),
//   },

//   ai: {
//     useOpenai: isOn(process.env.CHATBOT_USE_OPENAI, false),
//     // Gemini is the default provider when nothing is set (same switch logic as Visitsly).
//     useGemini: isOn(process.env.CHATBOT_USE_GEMINI, true),
//     openai: {
//       apiKey: String(process.env.OPENAI_API_KEY || "").trim() || null,
//       models: list((process.env.OPENAI_MODELS || "").replace(/\s+/g, ",")),
//       timeoutMs: intOf(process.env.OPENAI_TIMEOUT_MS, 25000, { min: 3000 }),
//     },
//     gemini: {
//       apiKey: String(process.env.GEMINI_API_KEY || "").trim() || null,
//       models: list((process.env.GEMINI_MODEL || "").replace(/\s+/g, ",")),
//       timeoutMs: intOf(process.env.GEMINI_TIMEOUT_MS, 25000, { min: 3000 }),
//     },
//     groq: {
//       apiKey: String(process.env.GROQ_API_KEY || "").trim() || null,
//       model: String(process.env.GROQ_MODEL || "").trim(),
//       timeoutMs: intOf(process.env.GROQ_TIMEOUT_MS, 20000, { min: 3000 }),
//     },
//     maxOutputTokens: intOf(process.env.AI_MAX_OUTPUT_TOKENS, 700, { min: 100, max: 4000 }),
//     debounceMs: intOf(process.env.AI_DEBOUNCE_MS, 4000, { min: 0, max: 30000 }),
//     historyLimit: intOf(process.env.AI_HISTORY_LIMIT, 20, { min: 4, max: 60 }),
//   },

//   // Platform-level Meta app values. There is deliberately NO platform access token / phone number:
//   // every customer connects their own WhatsApp (credentials live encrypted on WhatsAppNumber).
//   meta: {
//     appId: process.env.META_APP_ID || null,
//     esConfigId: process.env.META_ES_CONFIG_ID || null,
//     esSolutionId: process.env.META_ES_SOLUTION_ID || null,
//     appSecret: process.env.META_WHATSAPP_APP_SECRET || null,
//     apiVersion: process.env.META_WHATSAPP_API_VERSION || "v23.0",
//     verifyToken,
//     autoSubscribe: isOn(process.env.META_WHATSAPP_AUTO_SUBSCRIBE, true),
//     overrideEnabled: isOn(process.env.META_WEBHOOK_OVERRIDE_ENABLED, true),
//     // Meta limits the override URL to 200 characters.
//     overrideUrl: stripSlash(process.env.META_WEBHOOK_OVERRIDE_URL) || (publicApiUrl ? `${publicApiUrl}/api/whatsapp/webhook` : ""),
//     overrideVerifyToken: process.env.META_WEBHOOK_OVERRIDE_VERIFY_TOKEN || verifyToken,
//   },

//   cloudinary: {
//     cloudName: process.env.CLOUDINARY_CLOUD_NAME || null,
//     apiKey: process.env.CLOUDINARY_API_KEY || null,
//     apiSecret: process.env.CLOUDINARY_API_SECRET || null,
//   },

//   worker: {
//     concurrency: intOf(process.env.BULK_WORKER_CONCURRENCY, 4, { min: 1, max: 32 }),
//     // gap between two messages from the SAME WhatsApp number
//     sendIntervalMs: intOf(process.env.BULK_SEND_INTERVAL_MS, 250, { min: 0, max: 60000 }),
//   },

//   import: {
//     maxRows: intOf(process.env.IMPORT_MAX_ROWS, 100000, { min: 100 }),
//     maxFileMb: intOf(process.env.IMPORT_MAX_FILE_MB, 15, { min: 1, max: 100 }),
//   },

//   redisUrl: process.env.REDIS_URL || "",
// };

// env.meta.webhookPath = "/api/whatsapp/webhook";

// module.exports = env;

require("dotenv").config();

const isOn = (v, def = false) => {
  if (v === undefined || v === null || String(v).trim() === "") return def;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
};
const intOf = (v, def, { min = -Infinity, max = Infinity } = {}) => {
  const n = parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};
const list = (v) =>
  String(v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const stripSlash = (v) =>
  String(v || "")
    .trim()
    .replace(/\/+$/, "");
const oneOf = (v, allowed, def) => {
  const x = String(v ?? "")
    .trim()
    .toLowerCase();
  return allowed.includes(x) ? x : def;
};

const nodeEnv = process.env.NODE_ENV || "development";
const isProd = nodeEnv === "production";

// Dev/test fallbacks exist ONLY outside production. In production a missing
// secret is reported by config/prodEnvCheck.js (and stops the server when STRICT_PROD_ENV=true).
const devFallback = (name, value) => process.env[name] || (isProd ? "" : value);

const publicApiUrl = stripSlash(process.env.PUBLIC_API_URL);
const verifyToken = process.env.META_WHATSAPP_VERIFY_TOKEN || "";

// How Meta webhook events reach THIS product:
//   forwarded (default) - the shared Meta app's ONE public webhook (owned by Visitsly) forwards BulkAutopilot's events to
//                         POST /api/internal/visitsly/whatsapp-webhook. The product's own public Meta webhook is switched off.
//   direct              - legacy: Meta calls POST /api/whatsapp/webhook of this API itself (own Meta app / WABA override).
//   both                - both entrances are open (migration period).
const ingestMode = oneOf(
  process.env.WEBHOOK_INGEST_MODE,
  ["forwarded", "direct", "both"],
  "forwarded",
);
const directWebhookEnabled = ingestMode !== "forwarded";
const forwardedWebhookEnabled = ingestMode !== "direct";

const env = {
  nodeEnv,
  isProd,
  port: intOf(process.env.PORT, 5030, { min: 1, max: 65535 }),
  clientUrl: stripSlash(process.env.CLIENT_URL) || "http://localhost:5173",
  adminUrl: stripSlash(process.env.ADMIN_URL) || "",
  appBaseUrl: stripSlash(process.env.APP_BASE_URL) || "http://localhost:5173",
  publicApiUrl,
  corsOrigins: list(process.env.CORS_ORIGINS),
  productName: String(process.env.PRODUCT_NAME || "BulkAutopilot").trim(),
  signupEnabled: isOn(process.env.SIGNUP_ENABLED, true),
  strictProdEnv: isOn(process.env.STRICT_PROD_ENV, false),
  runWorkers: isOn(process.env.RUN_WORKERS, true),

  cookie: {
    secure: isOn(process.env.COOKIE_SECURE, false),
    sameSite:
      process.env.COOKIE_SAME_SITE ||
      (isOn(process.env.COOKIE_SECURE, false) ? "none" : "lax"),
    domain: process.env.COOKIE_DOMAIN || undefined,
  },

  mongoUri: devFallback("MONGO_URI", "mongodb://127.0.0.1:27017/bulkautopilot"),

  jwt: {
    accessSecret: devFallback(
      "JWT_ACCESS_SECRET",
      "dev_access_secret_change_me_0123456789",
    ),
    refreshSecret: devFallback(
      "JWT_REFRESH_SECRET",
      "dev_refresh_secret_change_me_0123456789",
    ),
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "8h",
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
  },
  encryptionKey: devFallback(
    "ENCRYPTION_KEY",
    "dev_encryption_key_change_me_0123456789",
  ),

  rateLimit: {
    windowMin: intOf(process.env.RATE_LIMIT_WINDOW_MIN, 15, { min: 1 }),
    max: intOf(process.env.RATE_LIMIT_MAX, 600, { min: 1 }),
    authMax: intOf(process.env.AUTH_RATE_LIMIT_MAX, 30, { min: 1 }),
  },

  resetTokenExpiresMin: intOf(process.env.RESET_TOKEN_EXPIRES_MIN, 30, {
    min: 5,
    max: 1440,
  }),
  emailVerificationExpiresHours: intOf(
    process.env.EMAIL_VERIFICATION_EXPIRES_HOURS,
    24,
    { min: 1, max: 72 },
  ),
  inviteExpiresDays: intOf(process.env.INVITE_EXPIRES_DAYS, 7, {
    min: 1,
    max: 30,
  }),
  trialDays: intOf(process.env.TRIAL_DAYS, 7, { min: 1, max: 90 }),
  disposableEmailDomains: list(process.env.DISPOSABLE_EMAIL_DOMAINS).map((d) =>
    d.toLowerCase().replace(/^@/, ""),
  ),

  brevo: {
    apiKey: process.env.BREVO_API_KEY || null,
    fromEmail: String(process.env.BREVO_FROM_EMAIL || "").trim(),
    fromName: String(
      process.env.BREVO_FROM_NAME ||
        process.env.PRODUCT_NAME ||
        "BulkAutopilot",
    ).trim(),
    replyTo: String(process.env.EMAIL_REPLY_TO || "").trim(),
  },

  ai: {
    useOpenai: isOn(process.env.CHATBOT_USE_OPENAI, false),
    // Gemini is the default provider when nothing is set (same switch logic as Visitsly).
    useGemini: isOn(process.env.CHATBOT_USE_GEMINI, true),
    openai: {
      apiKey: String(process.env.OPENAI_API_KEY || "").trim() || null,
      models: list((process.env.OPENAI_MODELS || "").replace(/\s+/g, ",")),
      timeoutMs: intOf(process.env.OPENAI_TIMEOUT_MS, 25000, { min: 3000 }),
    },
    gemini: {
      apiKey: String(process.env.GEMINI_API_KEY || "").trim() || null,
      models: list((process.env.GEMINI_MODELS || process.env.GEMINI_MODEL || "").replace(/\s+/g, ",")),
      timeoutMs: intOf(process.env.GEMINI_TIMEOUT_MS, 25000, { min: 3000 }),
    },
    groq: {
      apiKey: String(process.env.GROQ_API_KEY || "").trim() || null,
      model: String(process.env.GROQ_MODEL || "").trim(),
      timeoutMs: intOf(process.env.GROQ_TIMEOUT_MS, 20000, { min: 3000 }),
    },
    maxOutputTokens: intOf(process.env.AI_MAX_OUTPUT_TOKENS, 2048, {
      min: 100,
      max: 4000,
    }),
    debounceMs: intOf(process.env.AI_DEBOUNCE_MS, 4000, { min: 0, max: 30000 }),
    historyLimit: intOf(process.env.AI_HISTORY_LIMIT, 20, { min: 4, max: 60 }),
  },

  // Platform-level Meta app values. There is deliberately NO platform access token / phone number:
  // every customer connects their own WhatsApp (credentials live encrypted on WhatsAppNumber).
  meta: {
    appId: process.env.META_APP_ID || null,
    esConfigId: process.env.META_ES_CONFIG_ID || null,
    esSolutionId: process.env.META_ES_SOLUTION_ID || null,
    appSecret: process.env.META_WHATSAPP_APP_SECRET || null,
    apiVersion: process.env.META_WHATSAPP_API_VERSION || "v23.0",
    verifyToken,
    autoSubscribe: isOn(process.env.META_WHATSAPP_AUTO_SUBSCRIBE, true),
    ingestMode,
    directWebhookEnabled,
    forwardedWebhookEnabled,
    // URL of the ONE shared public Meta webhook (informational: used by diagnostics, never called and never written to Meta).
    sharedWebhookUrl: stripSlash(process.env.SHARED_META_WEBHOOK_URL),
    // WABA-level override_callback_uri is only ever sent when this product owns a public webhook (direct/both mode) AND it is
    // explicitly enabled. In forwarded mode it is NEVER sent, so the shared webhook is never touched.
    overrideEnabled:
      directWebhookEnabled &&
      isOn(process.env.META_WEBHOOK_OVERRIDE_ENABLED, ingestMode === "direct"),
    // Meta limits the override URL to 200 characters.
    overrideUrl:
      stripSlash(process.env.META_WEBHOOK_OVERRIDE_URL) ||
      (publicApiUrl ? `${publicApiUrl}/api/whatsapp/webhook` : ""),
    overrideVerifyToken:
      process.env.META_WEBHOOK_OVERRIDE_VERIFY_TOKEN || verifyToken,
  },

  // Server-to-server entrance used by the Visitsly backend to forward Meta events (never called by Meta itself).
  internalWebhook: {
    path: "/api/internal/visitsly",
    secret: process.env.INTERNAL_WEBHOOK_SECRET || "",
    previousSecret: process.env.INTERNAL_WEBHOOK_SECRET_PREVIOUS || "", // optional: accepted during a secret rotation
    authMode: oneOf(
      process.env.INTERNAL_WEBHOOK_AUTH_MODE,
      ["either", "hmac", "secret"],
      "either",
    ),
    toleranceSec: intOf(process.env.INTERNAL_WEBHOOK_TOLERANCE_SEC, 300, {
      min: 30,
      max: 3600,
    }),
    requireMetaSignature: isOn(
      process.env.INTERNAL_WEBHOOK_REQUIRE_META_SIGNATURE,
      false,
    ),
    allowedIps: list(process.env.INTERNAL_WEBHOOK_ALLOWED_IPS),
    maxBodyMb: intOf(process.env.INTERNAL_WEBHOOK_MAX_BODY_MB, 10, {
      min: 1,
      max: 25,
    }),
  },

  visitslyRegistry: {
    url: stripSlash(process.env.BULKAUTOPILOT_REGISTRY_URL),
    secret: String(process.env.BULKAUTOPILOT_REGISTRY_SECRET || "").trim(),
  },

  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || null,
    apiKey: process.env.CLOUDINARY_API_KEY || null,
    apiSecret: process.env.CLOUDINARY_API_SECRET || null,
  },

  worker: {
    concurrency: intOf(process.env.BULK_WORKER_CONCURRENCY, 4, {
      min: 1,
      max: 32,
    }),
    // gap between two messages from the SAME WhatsApp number
    sendIntervalMs: intOf(process.env.BULK_SEND_INTERVAL_MS, 250, {
      min: 0,
      max: 60000,
    }),
  },

  import: {
    maxRows: intOf(process.env.IMPORT_MAX_ROWS, 100000, { min: 100 }),
    maxFileMb: intOf(process.env.IMPORT_MAX_FILE_MB, 15, { min: 1, max: 100 }),
  },

  redisUrl: process.env.REDIS_URL || "",
};

env.meta.webhookPath = "/api/whatsapp/webhook";

module.exports = env;
