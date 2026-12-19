/** Dedicated background-worker process (campaign sending, AI replies, imports, follow-ups, webhook sweeper). Use with RUN_WORKERS=false on the API. */
const logger = require("./src/utils/logger");
const connectDB = require("./src/config/db");
require("./src/models");
const scheduler = require("./src/services/scheduler/scheduler");

let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  logger.info(`[worker] ${signal}: stopping`);
  setTimeout(() => process.exit(1), 10000).unref();
  await scheduler.stop();
  await require("./src/config/db").disconnectDB();
  process.exit(0);
}
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
process.on("unhandledRejection", (r) => logger.error("[worker] unhandledRejection", { error: r instanceof Error ? r.message : String(r) }));

connectDB().then(() => { scheduler.start(); logger.info("[worker] running"); }).catch((e) => { logger.error("[worker] failed to start", { error: e.message }); process.exit(1); });
