// const { WebhookInbox } = require("../../models");
// const processor = require("./webhookProcessor");
// const logger = require("../../utils/logger");

// const MAX_ATTEMPTS = 6;
// const STUCK_MS = 2 * 60 * 1000;

// async function enqueue(payload) {
//   const doc = await WebhookInbox.create({ payload });
//   return doc._id;
// }

// /** Claim one item (pending -> processing) and run it. Safe to call from many places / instances. */
// async function processItem(id) {
//   const doc = await WebhookInbox.findOneAndUpdate({ _id: id, status: "pending" }, { $set: { status: "processing", claimedAt: new Date() }, $inc: { attempts: 1 } }, { new: true });
//   if (!doc) return false;
//   await run(doc);
//   return true;
// }

// async function run(doc) {
//   try {
//     await processor.processPayload(doc.payload);
//     // payload emptied once handled: no customer message text lingers in this technical collection
//     await WebhookInbox.updateOne({ _id: doc._id }, { $set: { status: "done", lastError: "", payload: {} } });
//   } catch (err) {
//     const final = doc.attempts >= MAX_ATTEMPTS || (!err.retryLater && doc.attempts >= 3);
//     await WebhookInbox.updateOne({ _id: doc._id }, { $set: { status: final ? "failed" : "pending", lastError: String(err.message).slice(0, 300), claimedAt: new Date() } });
//     if (final && !err.retryLater) logger.error("[webhook] payload failed permanently", { id: String(doc._id), error: err.message });
//   }
// }

// /** Retries pending items (after a back-off) and rescues items stuck in "processing" after a crash. */
// async function sweep(limit = 50) {
//   const now = Date.now();
//   const candidates = await WebhookInbox.find({
//     $or: [
//       { status: "pending", attempts: 0, receivedAt: { $lte: new Date(now - 15 * 1000) } },
//       { status: "pending", attempts: { $gt: 0 }, claimedAt: { $lte: new Date(now - 5 * 1000) } },
//       { status: "processing", claimedAt: { $lte: new Date(now - STUCK_MS) } },
//     ],
//   }).sort({ receivedAt: 1 }).limit(limit).select("_id status").lean();
//   let n = 0;
//   for (const c of candidates) {
//     if (c.status === "processing") await WebhookInbox.updateOne({ _id: c._id, status: "processing" }, { $set: { status: "pending" } });
//     if (await processItem(c._id)) n += 1;
//   }
//   return n;
// }

// module.exports = { enqueue, processItem, sweep };

const { WebhookInbox } = require("../../models");
const processor = require("./webhookProcessor");
const logger = require("../../utils/logger");

const MAX_ATTEMPTS = 8;
const STUCK_MS = 2 * 60 * 1000;
const BACKOFF_BASE_MS = 5 * 1000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;

/** Delay before retry number `attempts` (1-based): 5s, 10s, 20s ... capped at 5 min. */
const backoffMs = (attempts) =>
  Math.min(
    BACKOFF_MAX_MS,
    BACKOFF_BASE_MS * 2 ** Math.max(0, Number(attempts || 1) - 1),
  );

async function enqueue(payload) {
  const doc = await WebhookInbox.create({ payload });
  return doc._id;
}

/**
 * Idempotent enqueue used by the forwarded (Visitsly) entrance.
 * The same eventId is stored only once. Returns { id, duplicate, requeued }.
 *  - duplicate:true  -> already received (pending / processing / done): nothing to do, the sender just gets its 200.
 *  - requeued:true   -> the earlier copy had failed permanently; a redelivery gives it a fresh set of attempts.
 */
async function enqueueUnique(payload, { source = "visitsly", eventId } = {}) {
  try {
    const doc = await WebhookInbox.create({
      payload,
      source,
      ...(eventId ? { eventId } : {}),
    });
    return { id: doc._id, duplicate: false, requeued: false };
  } catch (err) {
    if (err?.code !== 11000 || !eventId) throw err;
    const revived = await WebhookInbox.findOneAndUpdate(
      { eventId, status: "failed" },
      {
        $set: { status: "pending", attempts: 0, lastError: "" },
        $unset: { nextAttemptAt: 1 },
      },
      { new: true },
    )
      .select("_id")
      .lean();
    if (revived) return { id: revived._id, duplicate: true, requeued: true };
    const existing = await WebhookInbox.findOne({ eventId })
      .select("_id")
      .lean();
    return { id: existing?._id || null, duplicate: true, requeued: false };
  }
}

/** Claim one item (pending -> processing) and run it. Safe to call from many places / instances. */
async function processItem(id) {
  const doc = await WebhookInbox.findOneAndUpdate(
    { _id: id, status: "pending" },
    {
      $set: { status: "processing", claimedAt: new Date() },
      $inc: { attempts: 1 },
    },
    { new: true },
  );
  if (!doc) return false;
  await run(doc);
  return true;
}

async function run(doc) {
  try {
    await processor.processPayload(doc.payload);
    // payload emptied once handled: no customer message text lingers in this technical collection
    await WebhookInbox.updateOne(
      { _id: doc._id },
      {
        $set: { status: "done", lastError: "", payload: {} },
        $unset: { nextAttemptAt: 1 },
      },
    );
  } catch (err) {
    const final =
      doc.attempts >= MAX_ATTEMPTS || (!err.retryLater && doc.attempts >= 3);
    const set = {
      status: final ? "failed" : "pending",
      lastError: String(err.message).slice(0, 300),
      claimedAt: new Date(),
    };
    const update = final
      ? { $set: set, $unset: { nextAttemptAt: 1 } }
      : {
          $set: {
            ...set,
            nextAttemptAt: new Date(Date.now() + backoffMs(doc.attempts)),
          },
        };
    await WebhookInbox.updateOne({ _id: doc._id }, update);
    if (final)
      logger.error("[webhook] payload failed permanently", {
        id: String(doc._id),
        source: doc.source || "meta",
        attempts: doc.attempts,
        error: String(err.message).slice(0, 160),
      });
    else
      logger.warn("[webhook] processing failed, will retry", {
        id: String(doc._id),
        source: doc.source || "meta",
        attempts: doc.attempts,
        retryInMs: backoffMs(doc.attempts),
        error: String(err.message).slice(0, 160),
      });
  }
}

/** Retries pending items (after their back-off) and rescues items stuck in "processing" after a crash. */
async function sweep(limit = 50) {
  const now = Date.now();
  const candidates = await WebhookInbox.find({
    $or: [
      { status: "pending", nextAttemptAt: { $lte: new Date(now) } },
      // never started (the immediate processing after the 200 did not happen, e.g. a crash)
      {
        status: "pending",
        nextAttemptAt: { $exists: false },
        attempts: 0,
        receivedAt: { $lte: new Date(now - 15 * 1000) },
      },
      // items written before back-off existed
      {
        status: "pending",
        nextAttemptAt: { $exists: false },
        attempts: { $gt: 0 },
        claimedAt: { $lte: new Date(now - 5 * 1000) },
      },
      { status: "processing", claimedAt: { $lte: new Date(now - STUCK_MS) } },
    ],
  })
    .sort({ receivedAt: 1 })
    .limit(limit)
    .select("_id status")
    .lean();
  let n = 0;
  for (const c of candidates) {
    if (c.status === "processing")
      await WebhookInbox.updateOne(
        { _id: c._id, status: "processing" },
        { $set: { status: "pending" } },
      );
    if (await processItem(c._id)) n += 1;
  }
  return n;
}

module.exports = { enqueue, enqueueUnique, processItem, sweep, backoffMs };
