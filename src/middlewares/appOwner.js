const ApiError = require("../utils/ApiError");

// The application owner (not a workspace owner). Checked against the signed-in user loaded from the database.
const OWNER_EMAIL = (process.env.APP_OWNER_EMAIL || "mosn0078600@gmail.com").trim().toLowerCase();
const isAppOwner = (user) => !!user && user.emailVerified === true && String(user.email).toLowerCase() === OWNER_EMAIL;
const requireAppOwner = (req, res, next) => next(isAppOwner(req.user) ? undefined : ApiError.forbidden("Only the application owner can do this.", "NOT_APP_OWNER"));

module.exports = { isAppOwner, requireAppOwner };
