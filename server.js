const http = require("http");
const env = require("./src/config/env");
const logger = require("./src/utils/logger");
const { getProdEnvProblems } = require("./src/config/prodEnvCheck");

const problems = getProdEnvProblems();
if (problems.length) {
  for (const p of problems) logger[env.strictProdEnv ? "error" : "warn"](`[env] ${p.name}: ${p.reason}`);
  if (env.strictProdEnv) {
    logger.error("[env] STRICT_PROD_ENV=true and the production environment is incomplete. Exiting.");
    process.exit(1);
  }
}

const connectDB = require("./src/config/db");
const createApp = require("./src/app");
const initSockets = require("./src/sockets");
const scheduler = require("./src/services/scheduler/scheduler");

let server;
let shuttingDown = false;

async function main() {
  await connectDB();
  const app = createApp();
  server = http.createServer(app);
  await initSockets(server);
  await new Promise((resolve) => server.listen(env.port, resolve));
  logger.info(`[server] ${env.productName} API listening on :${env.port} (${env.nodeEnv})`);
  if (env.runWorkers) scheduler.start();
  else logger.info("[server] RUN_WORKERS=false: this process serves the API only (run worker.js separately)");
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[server] ${signal} received, shutting down gracefully`);
  const force = setTimeout(() => { logger.error("[server] forced exit after 10s"); process.exit(1); }, 10000);
  force.unref();
  try {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
    await scheduler.stop();
    await require("./src/config/db").disconnectDB();
  } catch (err) {
    logger.error("[server] error during shutdown", { error: err.message });
  }
  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => logger.error("[process] unhandledRejection", { error: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error && !env.isProd ? reason.stack : undefined }));
process.on("uncaughtException", (err) => { logger.error("[process] uncaughtException", { error: err.message }); shutdown("uncaughtException"); });

main().catch((err) => {
  logger.error("[server] failed to start", { error: err.message });
  process.exit(1);
});
