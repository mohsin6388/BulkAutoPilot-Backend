const { User } = require("../models");
const tenantContext = require("../context/tenantContext");
const ApiError = require("../utils/ApiError");
const { verifyAccess } = require("../utils/tokens");
const orgCache = require("../services/org/orgCache");
const { subscriptionState } = require("../services/org/planService");

/**
 * Authenticates a request (Bearer access token), loads user + organization and runs the REST of the request
 * inside that organization's tenant context.
 */
async function authenticate(req, res, next) {
  try {
    const header = req.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    if (!token) throw ApiError.unauthorized();
    let payload;
    try { payload = verifyAccess(token); } catch { throw ApiError.unauthorized("Your session has expired. Please sign in again.", "TOKEN_EXPIRED"); }

    const user = await User.findById(payload.sub);
    if (!user || !user.isActive || !user.emailVerified) throw ApiError.unauthorized();
    if ((user.tokenVersion || 0) !== (payload.tv || 0)) throw ApiError.unauthorized("Your session has expired. Please sign in again.", "TOKEN_EXPIRED");
    if (!user.orgId) throw ApiError.forbidden("No workspace is attached to this account.");

    const org = await orgCache.getOrg(user.orgId);
    if (!org) throw ApiError.forbidden("Workspace not found.");
    if (org.status === "suspended") throw ApiError.forbidden("This workspace is suspended. Please contact support.", "ORG_SUSPENDED");

    req.user = user;
    req.org = org;
    req.subscription = subscriptionState(org);
    tenantContext.run(org, () => next());
  } catch (err) {
    next(err);
  }
}

/** Multer finishes in a stream callback that no longer carries the tenant context: re-enter it after file uploads. */
const withTenant = (req, res, next) => (req.org ? tenantContext.run(req.org, () => next()) : next());

module.exports = { authenticate, withTenant };
