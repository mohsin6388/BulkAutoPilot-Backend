/** Mongo-backed lock so only ONE instance runs a periodic job at a time. */
const mongoose = require("mongoose");
const os = require("os");
const crypto = require("crypto");

const owner = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString("hex")}`;
const col = () => mongoose.connection.collection("scheduler_locks");

async function tryAcquire(name, ttlMs) {
  const now = new Date();
  const until = new Date(now.getTime() + ttlMs);
  try {
    const r = await col().findOneAndUpdate(
      { _id: name, $or: [{ lockedUntil: { $lte: now } }, { owner }] },
      { $set: { owner, lockedUntil: until, updatedAt: now } },
      { upsert: true, returnDocument: "after" }
    );
    const doc = r?.value !== undefined ? r.value : r;
    return !!doc && doc.owner === owner;
  } catch (err) {
    if (err && err.code === 11000) return false; // someone else holds it
    throw err;
  }
}
async function release(name) {
  await col().updateOne({ _id: name, owner }, { $set: { lockedUntil: new Date(0) } }).catch(() => {});
}
/** Runs fn only if the lock was acquired; returns undefined when skipped. */
async function withLock(name, ttlMs, fn) {
  if (!(await tryAcquire(name, ttlMs))) return undefined;
  try { return await fn(); } finally { await release(name); }
}
module.exports = { withLock, tryAcquire, release, owner };
