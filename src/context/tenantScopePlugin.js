/**
 * Defense in depth for multi-tenancy.
 *
 * Any query / aggregation / save on a model that has an `orgId` path, running inside a company's
 * tenant context, is automatically limited to (and stamped with) that company's id, even if the
 * calling code forgot `orgId` in the filter. Outside a tenant context (webhook routing, workers
 * that claim jobs across companies, scripts) queries are untouched, so those code paths must
 * always filter by orgId themselves.
 *
 * Opt out per schema with `schema.set("tenantScope", false)` (User, Organization-level lookups).
 */
const mongoose = require("mongoose");

const QUERY_HOOKS = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "countDocuments",
  "distinct",
  "updateOne",
  "updateMany",
  "deleteOne",
  "deleteMany",
  "replaceOne",
];

module.exports = function tenantScopePlugin(schema) {
  if (schema.get("tenantScope") === false) return;
  if (!schema.path("orgId")) return;
  const tenantContext = require("./tenantContext");

  schema.pre(QUERY_HOOKS, function scopeToTenant() {
    const orgId = tenantContext.orgId();
    if (!orgId) return;
    const filter = this.getFilter ? this.getFilter() : this.getQuery();
    if (filter && filter.orgId === undefined) this.where({ orgId });
  });

  schema.pre("aggregate", function scopeAggregate() {
    const orgId = tenantContext.orgId();
    if (!orgId) return;
    const pipeline = this.pipeline();
    const first = pipeline[0];
    if (first && first.$match && first.$match.orgId !== undefined) return;
    pipeline.unshift({ $match: { orgId: new mongoose.Types.ObjectId(String(orgId)) } });
  });

  schema.pre("validate", function stampOrg() {
    if (this.orgId) return;
    const orgId = tenantContext.orgId();
    if (orgId) this.orgId = orgId;
  });

  // insertMany skips document validation hooks: stamp here too.
  schema.pre("insertMany", function stampMany(next, docs) {
    const orgId = tenantContext.orgId();
    if (orgId && Array.isArray(docs)) {
      for (const d of docs) if (d && d.orgId === undefined) d.orgId = orgId;
    }
    next();
  });
};
