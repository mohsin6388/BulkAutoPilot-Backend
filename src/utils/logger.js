const winston = require("winston");
const env = require("../config/env");
const { redact, scrubText } = require("./mask");

const scrub = winston.format((info) => {
  if (typeof info.message === "string") info.message = scrubText(info.message);
  const { level, message, timestamp, ...meta } = info;
  const clean = redact(meta);
  for (const k of Object.keys(meta)) delete info[k];
  Object.assign(info, clean);
  return info;
});

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || (env.isProd ? "info" : "debug"),
  format: winston.format.combine(winston.format.timestamp(), scrub(), winston.format.errors({ stack: true }), winston.format.json()),
  transports: [
    new winston.transports.Console({
      format: env.isProd
        ? winston.format.json()
        : winston.format.combine(winston.format.colorize(), winston.format.printf(({ level, message, timestamp, ...m }) => `${timestamp} ${level} ${message}${Object.keys(m).length ? " " + JSON.stringify(m) : ""}`)),
    }),
  ],
});

module.exports = logger;
