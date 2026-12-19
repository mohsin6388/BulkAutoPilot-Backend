/** In-memory login lockout: 10 failures / 15 min per (email + ip) and per email. */
const MAX = 10;
const WINDOW = 15 * 60 * 1000;
const store = new Map();

function k(email, ip) { return `${String(email).toLowerCase()}|${ip || ""}`; }
function prune(now) {
  if (store.size < 5000) return;
  for (const [key, v] of store) if (now - v.first > WINDOW) store.delete(key);
}
function isLocked(email, ip) {
  const now = Date.now();
  const v = store.get(k(email, ip));
  if (!v) return 0;
  if (now - v.first > WINDOW) { store.delete(k(email, ip)); return 0; }
  return v.count >= MAX ? Math.ceil((v.first + WINDOW - now) / 1000) : 0;
}
function fail(email, ip) {
  const now = Date.now();
  prune(now);
  const key = k(email, ip);
  const v = store.get(key);
  if (!v || now - v.first > WINDOW) store.set(key, { count: 1, first: now });
  else v.count += 1;
}
function clear(email, ip) { store.delete(k(email, ip)); }
function _reset() { store.clear(); }
module.exports = { isLocked, fail, clear, _reset };
