const { ZodError } = require("zod");
const ApiError = require("../utils/ApiError");
const logger = require("../utils/logger");
const env = require("../config/env");

function notFound(req, res, next) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl.split("?")[0]}`));
}

function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (res.headersSent) return next(err);
  let status = err.statusCode || err.status || 500;
  let message = err.message || "Something went wrong.";
  let details = err.details || null;
  let code = err.code && typeof err.code === "string" ? err.code : undefined;

  if (err instanceof ZodError) {
    status = 400;
    message = "Please check the highlighted fields.";
    details = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  } else if (err.name === "ValidationError" && err.errors) {
    status = 400;
    message = "Please check the highlighted fields.";
    details = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message }));
  } else if (err.name === "CastError") {
    status = 400;
    message = "Invalid identifier.";
  } else if (err.code === 11000) {
    status = 409;
    message = "This record already exists.";
    code = "DUPLICATE";
  } else if (err.type === "entity.parse.failed") {
    status = 400;
    message = "Invalid JSON body.";
  } else if (err.type === "entity.too.large" || err.code === "LIMIT_FILE_SIZE") {
    status = 413;
    message = "The upload is too large.";
  } else if (err.name === "MulterError") {
    status = 400;
    message = err.message;
  } else if (err.name === "TokenExpiredError" || err.name === "JsonWebTokenError") {
    status = 401;
    message = "Your session has expired. Please sign in again.";
  }

  if (!err.isOperational && status >= 500) {
    logger.error("Unhandled request error", { method: req.method, path: req.originalUrl.split("?")[0], error: err.message, stack: env.isProd ? undefined : err.stack });
    message = "Something went wrong on our side. Please try again.";
    details = null;
  } else if (status >= 500) {
    logger.error("Request failed", { method: req.method, path: req.originalUrl.split("?")[0], error: err.message });
  }

  res.status(status).json({ success: false, message, ...(code ? { code } : {}), ...(details ? { errors: details } : {}) });
}

module.exports = { notFound, errorHandler };
