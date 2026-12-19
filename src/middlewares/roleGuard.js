const ApiError = require("../utils/ApiError");
const { assertWritable } = require("../services/org/planService");

/**
 * Permission matrix. `owner` can do everything; `member` is a day-to-day operator (no billing/team/disconnect/danger actions).
 * Every protected route declares what it needs, so the matrix is the single place to change policy.
 */
const PERMISSIONS = {
  owner: new Set(["*"]),
  member: new Set([
    "dashboard.read", "contacts.read", "contacts.write", "contacts.import",
    "templates.read", "templates.write", "campaigns.read", "campaigns.write",
    "inbox.read", "inbox.reply", "ai.read", "leads.read", "leads.write",
    "followups.read", "followups.write", "notifications.read", "whatsapp.read", "settings.read", "team.read",
  ]),
};

const can = (role, permission) => {
  const set = PERMISSIONS[role];
  return !!set && (set.has("*") || set.has(permission));
};

/** requirePermission("campaigns.write") */
const requirePermission = (permission) => (req, res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (!can(req.user.role, permission)) return next(ApiError.forbidden("You do not have permission to do this. Ask the workspace owner."));
  next();
};

const requireOwner = (req, res, next) => {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role !== "owner") return next(ApiError.forbidden("Only the workspace owner can do this."));
  next();
};

/** Blocks write actions once the trial / plan expired (HTTP 402). Use on routes that create or send things. */
const requireActiveSubscription = (req, res, next) => {
  try { assertWritable(req.org); next(); } catch (err) { next(err); }
};

module.exports = { PERMISSIONS, can, requirePermission, requireOwner, requireActiveSubscription };
