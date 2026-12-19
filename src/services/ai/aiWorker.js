const { Conversation } = require("../../models");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const engine = require("./conversationEngine");

const STUCK_MS = 3 * 60 * 1000;
let running = false;
let loops = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** DB-driven debounce: a conversation becomes claimable `AI_DEBOUNCE_MS` after its LAST inbound message. */
async function claim() {
  const now = new Date();
  const ready = new Date(now.getTime() - env.ai.debounceMs);
  return Conversation.findOneAndUpdate(
    { aiPendingAt: { $lte: ready, $ne: null }, $or: [{ aiProcessingAt: null }, { aiProcessingAt: { $exists: false } }] },
    { $set: { aiProcessingAt: now } },
    { sort: { aiPendingAt: 1 }, new: true }
  );
}

async function recoverStuck() {
  await Conversation.updateMany({ aiProcessingAt: { $lt: new Date(Date.now() - STUCK_MS) } }, { $set: { aiProcessingAt: null } });
}

async function loop(id) {
  while (running) {
    let conv = null;
    try {
      conv = await claim();
      if (!conv) { await sleep(800 + Math.floor(Math.random() * 400)); continue; }
      await engine.processConversation(conv, conv.aiProcessingAt);
    } catch (err) {
      logger.error("[aiWorker] error", { loop: id, error: err.message });
      if (conv) await Conversation.updateOne({ _id: conv._id }, { $set: { aiProcessingAt: null } }).catch(() => {});
      await sleep(1000);
    }
  }
}

function start(concurrency = 3) {
  if (running) return;
  running = true;
  loops = Array.from({ length: concurrency }, (_, i) => loop(i));
  logger.info(`[aiWorker] started with ${concurrency} loop(s)`);
}
async function stop() { running = false; await Promise.allSettled(loops); loops = []; }

module.exports = { start, stop, recoverStuck, claim };
