/**
 * Plans and limits. `null` = unlimited.
 *
 * Every limit can be changed from .env without touching code:
 *   <PLAN>_MAX_USERS, <PLAN>_MAX_CONTACTS, <PLAN>_MAX_WHATSAPP_NUMBERS,
 *   <PLAN>_MAX_CAMPAIGNS, <PLAN>_MAX_BULK_MESSAGES, <PLAN>_MAX_AI_REPLIES_PER_CONTACT
 * where <PLAN> = TRIAL | STARTER | GROWTH | ENTERPRISE.
 * A number sets the limit, "unlimited" removes it, empty keeps the default below.
 *
 * Trial limits are TOTALS for the whole trial. Paid plans: campaigns and bulk messages are per calendar month.
 * No prices here: payments are not part of this version (see services/billing/billingProvider.js).
 */
const env = require("./env");

function envLimit(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === "") return fallback;
  const v = String(raw).trim().toLowerCase();
  if (["unlimited", "none", "null", "infinite", "-1"].includes(v)) return null;
  const n = Number.parseInt(v, 10);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function planLimits(code, d) {
  const P = String(code).toUpperCase();
  return {
    users: envLimit(`${P}_MAX_USERS`, d.users),
    contacts: envLimit(`${P}_MAX_CONTACTS`, d.contacts),
    whatsappNumbers: envLimit(`${P}_MAX_WHATSAPP_NUMBERS`, d.whatsappNumbers),
    campaigns: envLimit(`${P}_MAX_CAMPAIGNS`, d.campaigns),
    bulkMessages: envLimit(`${P}_MAX_BULK_MESSAGES`, d.bulkMessages),
    // AI replies sent to ONE contact before the AI stops (a human can still reply)
    aiRepliesPerContact: envLimit(`${P}_MAX_AI_REPLIES_PER_CONTACT`, d.aiRepliesPerContact),
  };
}

const PLAN_CODES = ["trial", "starter", "growth", "enterprise"];

// Lazily built so tests can change process.env before first use.
let cache = null;
function plans() {
  if (cache) return cache;
  cache = {
    trial: {
      code: "trial",
      name: "Free trial",
      limits: planLimits("trial", { users: 2, contacts: 100, whatsappNumbers: 1, campaigns: 2, bulkMessages: 100, aiRepliesPerContact: 10 }),
    },
    starter: {
      code: "starter",
      name: "Starter",
      limits: planLimits("starter", { users: 3, contacts: 5000, whatsappNumbers: 1, campaigns: 30, bulkMessages: 5000, aiRepliesPerContact: 30 }),
    },
    growth: {
      code: "growth",
      name: "Growth",
      limits: planLimits("growth", { users: 10, contacts: 50000, whatsappNumbers: 3, campaigns: 200, bulkMessages: 50000, aiRepliesPerContact: 100 }),
    },
    enterprise: {
      code: "enterprise",
      name: "Enterprise",
      limits: planLimits("enterprise", { users: null, contacts: null, whatsappNumbers: 10, campaigns: null, bulkMessages: null, aiRepliesPerContact: null }),
    },
  };
  return cache;
}

function resetPlanCache() {
  cache = null;
}

function getPlan(code) {
  return plans()[code] || plans().trial;
}

/** Effective limits for an organization: plan defaults + per-organization overrides (operator-set). */
function limitsFor(org) {
  if (org?.lifetimeFreeAccess === true) return { ...getPlan("enterprise").limits }; // highest tier, never expires
  const base = { ...getPlan(org?.plan).limits };
  const over = org?.limitOverrides || {};
  for (const key of Object.keys(base)) {
    if (Object.prototype.hasOwnProperty.call(over, key)) base[key] = over[key];
  }
  return base;
}

const LIMIT_LABELS = {
  users: "team members",
  contacts: "contacts",
  whatsappNumbers: "WhatsApp numbers",
  campaigns: "campaigns",
  bulkMessages: "bulk messages",
  aiRepliesPerContact: "AI replies per contact",
};

module.exports = { PLAN_CODES, plans, getPlan, limitsFor, resetPlanCache, LIMIT_LABELS, TRIAL_DAYS: env.trialDays };
