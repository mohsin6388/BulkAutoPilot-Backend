const { WebhookInbox } = require("../../models");
const processor = require("./webhookProcessor");
const logger = require("../../utils/logger");

const MAX_ATTEMPTS = 6;
const STUCK_MS = 2 * 60 * 1000;

async function enqueue(payload) {
  const doc = await WebhookInbox.create({ payload });
  return doc._id;
}

/** Claim one item (pending -> processing) and run it. Safe to call from many places / instances. */
async function processItem(id) {
  const doc = await WebhookInbox.findOneAndUpdate({ _id: id, status: "pending" }, { $set: { status: "processing", claimedAt: new Date() }, $inc: { attempts: 1 } }, { new: true });
  if (!doc) return false;
  await run(doc);
  return true;
}

async function run(doc) {
  try {
    await processor.processPayload(doc.payload);
    // payload emptied once handled: no customer message text lingers in this technical collection
    await WebhookInbox.updateOne({ _id: doc._id }, { $set: { status: "done", lastError: "", payload: {} } });
  } catch (err) {
    const final = doc.attempts >= MAX_ATTEMPTS || (!err.retryLater && doc.attempts >= 3);
    await WebhookInbox.updateOne({ _id: doc._id }, { $set: { status: final ? "failed" : "pending", lastError: String(err.message).slice(0, 300), claimedAt: new Date() } });
    if (final && !err.retryLater) logger.error("[webhook] payload failed permanently", { id: String(doc._id), error: err.message });
  }
}

/** Retries pending items (after a back-off) and rescues items stuck in "processing" after a crash. */
async function sweep(limit = 50) {
  const now = Date.now();
  const candidates = await WebhookInbox.find({
    $or: [
      { status: "pending", attempts: 0, receivedAt: { $lte: new Date(now - 15 * 1000) } },
      { status: "pending", attempts: { $gt: 0 }, claimedAt: { $lte: new Date(now - 5 * 1000) } },
      { status: "processing", claimedAt: { $lte: new Date(now - STUCK_MS) } },
    ],
  }).sort({ receivedAt: 1 }).limit(limit).select("_id status").lean();
  let n = 0;
  for (const c of candidates) {
    if (c.status === "processing") await WebhookInbox.updateOne({ _id: c._id, status: "processing" }, { $set: { status: "pending" } });
    if (await processItem(c._id)) n += 1;
  }
  return n;
}

module.exports = { enqueue, processItem, sweep };
