// const express = require("express");
// const helmet = require("helmet");
// const compression = require("compression");
// const cors = require("cors");
// const cookieParser = require("cookie-parser");
// const mongoSanitize = require("express-mongo-sanitize");
// const morgan = require("morgan");
// const mongoose = require("mongoose");

// const env = require("./config/env");
// require("./models"); // registers the tenant-scope plugin BEFORE any model is compiled
// const logger = require("./utils/logger");
// const { apiLimiter } = require("./middlewares/rateLimit");
// const { notFound, errorHandler } = require("./middlewares/errorHandler");

// function createApp() {
//   const app = express();
//   app.disable("x-powered-by");
//   app.set("trust proxy", 1); // behind nginx

//   app.use(helmet());
//   app.use(compression());

//   const allowed = new Set([env.clientUrl, env.adminUrl, ...env.corsOrigins].filter(Boolean));
//   app.use(
//     cors({
//       origin: (origin, cb) => (!origin || allowed.has(origin) ? cb(null, true) : cb(null, false)),
//       credentials: true,
//       methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
//       allowedHeaders: ["Content-Type", "Authorization"],
//       maxAge: 600,
//     })
//   );

//   // never log query strings (they may carry one-time tokens) or bodies
//   morgan.token("safe-url", (req) => String(req.originalUrl || req.url).split("?")[0]);
//   app.use(morgan(env.isProd ? ":method :safe-url :status :res[content-length] - :response-time ms" : "dev", { stream: { write: (m) => logger.http ? logger.http(m.trim()) : logger.info(m.trim()) }, skip: (req) => req.path === "/health" }));

//   // Raw body is captured for the webhook signature check. History-sync payloads can be large.
//   const capture = (req, res, buf) => { req.rawBody = buf; };
//   app.use("/api/whatsapp/webhook", express.json({ limit: "10mb", verify: capture }));
//   app.use(express.json({ limit: "1mb", verify: capture }));
//   app.use(cookieParser());
//   app.use(mongoSanitize());

//   app.get("/health", (req, res) => {
//     const dbUp = mongoose.connection.readyState === 1;
//     res.status(dbUp ? 200 : 503).json({ status: dbUp ? "ok" : "degraded", db: dbUp ? "up" : "down", uptime: Math.round(process.uptime()), product: env.productName, time: new Date().toISOString() });
//   });

//   app.use("/api", apiLimiter);
//   app.get("/api/health", (req, res) => res.redirect(307, "/health"));
//   app.use("/api", require("./routes"));

//   app.use(notFound);
//   app.use(errorHandler);
//   return app;
// }

// module.exports = createApp;

const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const mongoSanitize = require("express-mongo-sanitize");
const morgan = require("morgan");
const mongoose = require("mongoose");

const env = require("./config/env");
require("./models"); // registers the tenant-scope plugin BEFORE any model is compiled
const logger = require("./utils/logger");
const { apiLimiter } = require("./middlewares/rateLimit");
const { notFound, errorHandler } = require("./middlewares/errorHandler");

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind nginx

  app.use(helmet());
  app.use(compression());

  const allowed = new Set(
    [env.clientUrl, env.adminUrl, ...env.corsOrigins].filter(Boolean),
  );
  app.use(
    cors({
      origin: (origin, cb) =>
        !origin || allowed.has(origin) ? cb(null, true) : cb(null, false),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    }),
  );

  // never log query strings (they may carry one-time tokens) or bodies
  morgan.token(
    "safe-url",
    (req) => String(req.originalUrl || req.url).split("?")[0],
  );
  app.use(
    morgan(
      env.isProd
        ? ":method :safe-url :status :res[content-length] - :response-time ms"
        : "dev",
      {
        stream: {
          write: (m) =>
            logger.http ? logger.http(m.trim()) : logger.info(m.trim()),
        },
        skip: (req) => req.path === "/health",
      },
    ),
  );

  // Raw body is captured for the webhook signature check. History-sync payloads can be large.
  const capture = (req, res, buf) => {
    req.rawBody = buf;
  };
  app.use(
    "/api/whatsapp/webhook",
    express.json({ limit: "10mb", verify: capture }),
  );
  // Forwarded Meta events (Visitsly -> BulkAutopilot): same size allowance, raw body kept for the HMAC check
  app.use(
    env.internalWebhook.path,
    require("./middlewares/verifyInternalWebhook").preflight,
    express.json({
      limit: `${env.internalWebhook.maxBodyMb}mb`,
      verify: capture,
    }),
  );
  app.use(express.json({ limit: "1mb", verify: capture }));
  app.use(cookieParser());
  app.use(mongoSanitize());

  app.get("/health", (req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res
      .status(dbUp ? 200 : 503)
      .json({
        status: dbUp ? "ok" : "degraded",
        db: dbUp ? "up" : "down",
        uptime: Math.round(process.uptime()),
        product: env.productName,
        time: new Date().toISOString(),
      });
  });

  app.use("/api", apiLimiter);
  app.get("/api/health", (req, res) => res.redirect(307, "/health"));
  app.use("/api", require("./routes"));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = createApp;
