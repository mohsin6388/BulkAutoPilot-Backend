const mongoose = require("mongoose");
const env = require("./env");
const logger = require("../utils/logger");

let connected = false;

async function connectDB() {
  if (connected && mongoose.connection.readyState === 1) return mongoose.connection;
  mongoose.set("strictQuery", true);

  await mongoose.connect(env.mongoUri, {
    // Indexes are built by scripts/ensureIndexes (called below) in every environment,
    // so a production deploy never depends on autoIndex.
    autoIndex: false,
    serverSelectionTimeoutMS: 15000,
    maxPoolSize: 30,
  });
  connected = true;
  logger.info(`[db] MongoDB connected -> ${mongoose.connection.host}/${mongoose.connection.name}`);

  mongoose.connection.on("disconnected", () => logger.warn("[db] MongoDB disconnected"));
  mongoose.connection.on("reconnected", () => logger.info("[db] MongoDB reconnected"));
  mongoose.connection.on("error", (err) => logger.error("[db] MongoDB error", { error: err.message }));

  await ensureIndexes();
  return mongoose.connection;
}

/** Builds every schema index (idempotent). Failures are logged per model, never fatal. */
async function ensureIndexes() {
  require("../models");
  for (const name of mongoose.modelNames()) {
    try {
      await mongoose.model(name).createIndexes();
    } catch (err) {
      logger.error(`[db] Could not build indexes for ${name}`, { error: err.message });
    }
  }
}

async function disconnectDB() {
  connected = false;
  await mongoose.disconnect().catch(() => {});
}

module.exports = connectDB;
module.exports.connectDB = connectDB;
module.exports.disconnectDB = disconnectDB;
module.exports.ensureIndexes = ensureIndexes;
