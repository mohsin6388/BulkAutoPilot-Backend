/**
 * Background jobs (all Mongo-backed; no Redis). Cluster-safe: jobs that must run once per cluster take a distributed lock.
 * Started by server.js (RUN_WORKERS=true) or by worker.js (dedicated worker process).
 */
const logger = require("../../utils/logger");
const env = require("../../config/env");
const { withLock } = require("../../utils/distributedLock");
const { WhatsAppNumber, Organization } = require("../../models");
const tenantContext = require("../../context/tenantContext");

const sendWorker = require("../campaigns/sendWorker");
const campaigns = require("../campaigns/campaignService");
const followUps = require("../followups/followUpWorker");
const aiWorker = require("../ai/aiWorker");
const imports = require("../contacts/importService");
const webhookInbox = require("../whatsapp/webhookInbox");
const templates = require("../templates/templateService");
const connect = require("../whatsapp/connectService");

const timers = [];
let started = false;

/** Runs fn every `ms`, never overlapping itself, never crashing the process. */
function every(name, ms, fn, { lockTtl = 0 } = {}) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { if (lockTtl) await withLock(`job:${name}`, lockTtl, fn); else await fn(); }
    catch (err) { logger.error(`[scheduler] ${name} failed`, { error: err.message }); }
    finally { busy = false; }
  };
  const t = setInterval(run, ms);
  t.unref?.();
  timers.push(t);
  setTimeout(run, 2000).unref?.();
}

async function syncTemplatesAll() {
  const orgIds = await WhatsAppNumber.distinct("orgId", { status: "connected" });
  for (const orgId of orgIds) {
    const org = await Organization.findById(orgId).lean();
    if (!org || org.status === "suspended") continue;
    await tenantContext.run(org, () => templates.sync(orgId)).catch((e) => logger.warn("[scheduler] template sync failed", { error: e.message }));
  }
}

async function refreshHealth() {
  const list = await WhatsAppNumber.find({ status: { $in: ["connected", "error"] } }).select("_id orgId").lean();
  for (const n of list) await connect.healthCheck(n._id, n.orgId).catch(() => {});
}

async function retryCoexistenceSync() {
  const list = await WhatsAppNumber.find({ isCoexistence: true, status: "connected", "coexistence.syncAttempts": { $lt: 5 }, $or: [{ "coexistence.syncRequestedAt": { $exists: false } }, { "coexistence.lastSyncError": { $nin: [null, ""] } }], connectedAt: { $gt: new Date(Date.now() - 23 * 3600 * 1000) } }).select("_id").lean();
  for (const n of list) await connect.startCoexistenceSync(n._id).catch(() => {});
}

function start() {
  if (started) return;
  started = true;
  sendWorker.start();
  aiWorker.start(3);

  every("webhook-sweep", 10 * 1000, () => webhookInbox.sweep());
  every("imports", 5 * 1000, () => imports.tick());
  every("campaign-start", 10 * 1000, () => campaigns.startDue());
  every("followups", 15 * 1000, () => followUps.tick());
  every("recover-send", 60 * 1000, () => sendWorker.recoverStuck());
  every("recover-ai", 60 * 1000, () => aiWorker.recoverStuck());
  // once per cluster
  every("templates-sync", 30 * 60 * 1000, syncTemplatesAll, { lockTtl: 25 * 60 * 1000 });
  every("number-health", 6 * 3600 * 1000, refreshHealth, { lockTtl: 30 * 60 * 1000 });
  every("coexistence-retry", 20 * 60 * 1000, retryCoexistenceSync, { lockTtl: 10 * 60 * 1000 });
  logger.info("[scheduler] background jobs started");
}

async function stop() {
  for (const t of timers) clearInterval(t);
  timers.length = 0;
  await Promise.allSettled([sendWorker.stop(), aiWorker.stop()]);
  started = false;
}

module.exports = { start, stop };
