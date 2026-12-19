/** Protects against bot-to-bot loops, floods and junk. Pure function over recent inbound messages (newest first). */
const AUTO_REPLY_RE = /(this is an? (automated|auto)|auto[- ]?reply|automatic reply|out of office|do not reply to this|we are currently (closed|unavailable)|thank you for contacting .{0,40}(we will|our team)|your message has been received|menu:|press \d)/i;
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const JUNK_RE = /^[\p{P}\p{S}\s]*$/u; // only punctuation / emoji

/** @returns {{ok: boolean, reason?: string, pause?: boolean}} */
function check(recentInbound, now = Date.now()) {
  const msgs = recentInbound.slice(0, 12);
  if (!msgs.length) return { ok: false, reason: "no_inbound" };
  const latest = msgs[0];
  const text = norm(latest.text);
  if (AUTO_REPLY_RE.test(text)) return { ok: false, reason: "auto_reply_detected", pause: true };
  const lastMinute = msgs.filter((m) => now - new Date(m.createdAt).getTime() < 60 * 1000);
  if (lastMinute.length >= 10) return { ok: false, reason: "flood", pause: true };
  const tenMin = msgs.filter((m) => now - new Date(m.createdAt).getTime() < 10 * 60 * 1000);
  if (text && tenMin.filter((m) => norm(m.text) === text).length >= 4) return { ok: false, reason: "repeated_message_loop", pause: true };
  if (text && JUNK_RE.test(text) && !latest.media?.id) {
    const junkStreak = msgs.findIndex((m) => !(norm(m.text) && JUNK_RE.test(norm(m.text))));
    if ((junkStreak === -1 ? msgs.length : junkStreak) >= 3) return { ok: false, reason: "junk_streak" };
  }
  return { ok: true };
}
module.exports = { check, AUTO_REPLY_RE };
