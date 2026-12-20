// const rateLimit = require("express-rate-limit");
// const env = require("../config/env");

// const json = (message) => (req, res) => res.status(429).json({ success: false, message });

// const apiLimiter = rateLimit({
//   windowMs: env.rateLimit.windowMin * 60 * 1000,
//   max: env.rateLimit.max,
//   standardHeaders: true,
//   legacyHeaders: false,
//   // Meta's webhook must never be throttled (it is protected by signature verification instead).
//   skip: (req) => req.path.startsWith("/whatsapp/webhook") || req.originalUrl.startsWith("/api/whatsapp/webhook") || req.path === "/health",
//   handler: json("Too many requests. Please slow down and try again shortly."),
// });

// const authLimiter = rateLimit({
//   windowMs: env.rateLimit.windowMin * 60 * 1000,
//   max: env.rateLimit.authMax,
//   standardHeaders: true,
//   legacyHeaders: false,
//   handler: json("Too many attempts. Please wait a few minutes and try again."),
// });

// /** Stricter limiter for e-mail sending endpoints (resend verification, forgot password, invites). */
// const mailLimiter = rateLimit({
//   windowMs: 60 * 60 * 1000,
//   max: Math.max(5, Math.floor(env.rateLimit.authMax / 2)),
//   standardHeaders: true,
//   legacyHeaders: false,
//   handler: json("Too many e-mail requests. Please try again in an hour."),
// });

// const uploadLimiter = rateLimit({
//   windowMs: 15 * 60 * 1000,
//   max: 40,
//   standardHeaders: true,
//   legacyHeaders: false,
//   handler: json("Too many uploads. Please wait a few minutes."),
// });

// module.exports = { apiLimiter, authLimiter, mailLimiter, uploadLimiter };

const rateLimit = require("express-rate-limit");
const env = require("../config/env");

const json = (message) => (req, res) =>
  res.status(429).json({ success: false, message });

const apiLimiter = rateLimit({
  windowMs: env.rateLimit.windowMin * 60 * 1000,
  max: env.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  // Webhooks must never be throttled: Meta's is protected by its signature, the forwarded Visitsly one by the internal secret
  // (which has its own failed-attempt throttle).
  skip: (req) =>
    req.path.startsWith("/whatsapp/webhook") ||
    req.originalUrl.startsWith("/api/whatsapp/webhook") ||
    req.path.startsWith("/internal/visitsly") ||
    req.originalUrl.startsWith("/api/internal/visitsly") ||
    req.path === "/health",
  handler: json("Too many requests. Please slow down and try again shortly."),
});

const authLimiter = rateLimit({
  windowMs: env.rateLimit.windowMin * 60 * 1000,
  max: env.rateLimit.authMax,
  standardHeaders: true,
  legacyHeaders: false,
  handler: json("Too many attempts. Please wait a few minutes and try again."),
});

/** Stricter limiter for e-mail sending endpoints (resend verification, forgot password, invites). */
const mailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Math.max(5, Math.floor(env.rateLimit.authMax / 2)),
  standardHeaders: true,
  legacyHeaders: false,
  handler: json("Too many e-mail requests. Please try again in an hour."),
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  handler: json("Too many uploads. Please wait a few minutes."),
});

module.exports = { apiLimiter, authLimiter, mailLimiter, uploadLimiter };
