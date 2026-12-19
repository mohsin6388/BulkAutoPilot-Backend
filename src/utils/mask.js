/** Masking helpers: secrets, tokens, PINs and full phone numbers must never reach logs or audit trails. */
const SENSITIVE_KEY = /(token|secret|password|authorization|cookie|api[_-]?key|signature|encryption|otp|(^|[_-])pin$|verification_?code|auth_?code)/i;

function maskPhone(p) {
  const s = String(p ?? "").replace(/\D/g, "");
  if (!s) return "";
  if (s.length <= 4) return "****";
  return `+${s.slice(0, Math.min(2, s.length - 4))}${"*".repeat(Math.max(0, s.length - 6))}${s.slice(-4)}`;
}
function maskEmail(e) {
  const [u, d] = String(e ?? "").split("@");
  if (!d) return "***";
  return `${u.slice(0, 1)}***@${d}`;
}
function maskSecret(v) {
  const s = String(v ?? "");
  if (!s) return "";
  return s.length <= 8 ? "****" : `${s.slice(0, 2)}…${s.slice(-2)}`;
}

/** Deep-clone an object with sensitive keys redacted and phone-looking fields masked. */
function redact(value, depth = 0) {
  if (value == null || depth > 6) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(k) && !/^(tokenVersion)$/i.test(k)) out[k] = "[REDACTED]";
      else if (/^(phone|phoneNumber|waId|wa_id|from|to|recipient|msisdn|display_phone_number)$/i.test(k) && typeof v === "string") out[k] = maskPhone(v);
      else out[k] = redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Replace bearer tokens / long digit runs inside free text (error messages, URLs). */
function scrubText(text) {
  return String(text ?? "")
    .replace(/(access_token=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1[REDACTED]")
    .replace(/\bEAA[A-Za-z0-9]{20,}/g, "[REDACTED]")
    .replace(/\+?\d{10,15}/g, (m) => maskPhone(m));
}

module.exports = { maskPhone, maskEmail, maskSecret, redact, scrubText };
