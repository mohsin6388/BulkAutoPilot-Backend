const crypto = require("crypto");
/** Constant-time string comparison (hash both sides so lengths never leak). */
module.exports = function safeCompare(a, b) {
  const ha = crypto.createHash("sha256").update(String(a ?? "")).digest();
  const hb = crypto.createHash("sha256").update(String(b ?? "")).digest();
  return crypto.timingSafeEqual(ha, hb) && String(a ?? "").length === String(b ?? "").length;
};
