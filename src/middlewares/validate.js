const { ZodError } = require("zod");
const ApiError = require("../utils/ApiError");

/** validate({ body, query, params }) with zod schemas. Parsed values replace the originals. */
module.exports = (schemas) => (req, res, next) => {
  try {
    if (schemas.params) req.params = schemas.params.parse(req.params);
    if (schemas.query) {
      const q = schemas.query.parse(req.query);
      Object.defineProperty(req, "query", { value: q, writable: true, configurable: true, enumerable: true });
    }
    if (schemas.body) req.body = schemas.body.parse(req.body ?? {});
    next();
  } catch (err) {
    if (err instanceof ZodError) return next(err);
    next(ApiError.badRequest("Invalid request."));
  }
};
