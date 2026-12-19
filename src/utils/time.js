/** Timezone-safe helpers (no external deps). */
function isValidTimezone(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}
function partsIn(date, tz) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, min: +o.minute, s: +o.second };
}
/** Minutes since local midnight in tz. */
function minutesOfDay(date, tz) {
  const p = partsIn(date, tz);
  return p.h * 60 + p.min;
}
/** "YYYY-MM-DD" in tz. */
function dayKey(date, tz = "UTC") {
  const p = partsIn(date, tz);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}
function monthKey(date = new Date(), tz = "UTC") {
  return dayKey(date, tz).slice(0, 7);
}
/** Converts a wall-clock time in tz ("2026-03-01T09:30") into a UTC Date. */
function zonedToUtc(local, tz) {
  const m = String(local).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)];
  let guess = Date.UTC(y, mo - 1, d, h, mi, s);
  for (let i = 0; i < 2; i++) {
    const p = partsIn(new Date(guess), tz);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
    guess += Date.UTC(y, mo - 1, d, h, mi, s) - asUtc;
  }
  return new Date(guess);
}
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
function hhmmToMin(v) {
  const m = HHMM.exec(String(v || ""));
  return m ? +m[1] * 60 + +m[2] : null;
}
/** Is `date` inside the daily window [start,end) in tz? start>end spans midnight. */
function inWindow(date, tz, start, end) {
  const s = hhmmToMin(start), e = hhmmToMin(end);
  if (s === null || e === null || s === e) return true;
  const now = minutesOfDay(date, tz);
  return s < e ? now >= s && now < e : now >= s || now < e;
}
/** Next instant (>= date) that falls inside the window. */
function nextWindowStart(date, tz, start, end) {
  if (inWindow(date, tz, start, end)) return date;
  const s = hhmmToMin(start);
  for (let add = 1; add <= 48 * 60; add += 1) {
    const t = new Date(date.getTime() + add * 60000);
    if (minutesOfDay(t, tz) === s) return t;
  }
  return new Date(date.getTime() + 60 * 60000);
}
module.exports = { isValidTimezone, partsIn, minutesOfDay, dayKey, monthKey, zonedToUtc, hhmmToMin, inWindow, nextWindowStart };
