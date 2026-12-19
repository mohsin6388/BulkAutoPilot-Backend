class ApiError extends Error {
  constructor(statusCode, message, details = null, code = null) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.details = details;
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace?.(this, this.constructor);
  }
  static badRequest(m, d, c) { return new ApiError(400, m, d, c); }
  static unauthorized(m = "Please sign in to continue.", c) { return new ApiError(401, m, null, c); }
  static paymentRequired(m, d, c) { return new ApiError(402, m, d, c); }
  static forbidden(m = "You do not have permission to do this.", c) { return new ApiError(403, m, null, c); }
  static notFound(m = "Not found.") { return new ApiError(404, m); }
  static conflict(m, d, c) { return new ApiError(409, m, d, c); }
  static tooMany(m = "Too many requests. Please slow down.") { return new ApiError(429, m); }
  static bad(m, d) { return new ApiError(422, m, d); }
}
module.exports = ApiError;
