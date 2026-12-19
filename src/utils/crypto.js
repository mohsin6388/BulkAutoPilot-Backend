const crypto = require("crypto");
const env = require("../config/env");

/** AES-256-GCM, stored as  iv:tag:cipher  (hex). Key = sha256(ENCRYPTION_KEY). */
function key() {
  return crypto.createHash("sha256").update(String(env.encryptionKey)).digest();
}

function encrypt(plain) {
  if (plain === undefined || plain === null || plain === "") return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return `${iv.toString("hex")}:${c.getAuthTag().toString("hex")}:${enc.toString("hex")}`;
}

function isEncrypted(v) {
  return typeof v === "string" && /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]*$/i.test(v);
}

/** Returns null when the value cannot be decrypted (wrong key / corrupt) instead of throwing. */
function decrypt(payload) {
  if (!payload) return payload;
  if (!isEncrypted(payload)) return null;
  try {
    const [ivH, tagH, dataH] = payload.split(":");
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(ivH, "hex"));
    d.setAuthTag(Buffer.from(tagH, "hex"));
    return Buffer.concat([d.update(Buffer.from(dataH, "hex")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

module.exports = { encrypt, decrypt, isEncrypted };
