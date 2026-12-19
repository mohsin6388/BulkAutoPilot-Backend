const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const env = require("../config/env");

const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("hex");

/** One-time token: raw goes in the e-mail link, only the hash is stored. */
function oneTimeToken(bytes = 32) {
  const raw = randomToken(bytes);
  return { raw, hash: sha256(raw) };
}

function signAccess(user) {
  return jwt.sign(
    { sub: String(user._id), org: user.orgId ? String(user.orgId) : null, role: user.role, tv: user.tokenVersion || 0 },
    env.jwt.accessSecret,
    { expiresIn: env.jwt.accessExpiresIn, issuer: "bulkautopilot", audience: "access" }
  );
}
function signRefresh(user, jti) {
  return jwt.sign({ sub: String(user._id), tv: user.tokenVersion || 0, jti }, env.jwt.refreshSecret, {
    expiresIn: env.jwt.refreshExpiresIn,
    issuer: "bulkautopilot",
    audience: "refresh",
  });
}
const verifyAccess = (t) => jwt.verify(t, env.jwt.accessSecret, { issuer: "bulkautopilot", audience: "access" });
const verifyRefresh = (t) => jwt.verify(t, env.jwt.refreshSecret, { issuer: "bulkautopilot", audience: "refresh" });

module.exports = { sha256, randomToken, oneTimeToken, signAccess, signRefresh, verifyAccess, verifyRefresh };
