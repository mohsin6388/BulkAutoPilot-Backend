const { Organization } = require("../../models");
const tenantContext = require("../../context/tenantContext");

/** 30s snapshot of an organization (plain object, never contains WhatsApp tokens). */
const TTL = 30 * 1000;
const cache = new Map();

async function getOrg(orgId) {
  const key = String(orgId);
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.org;
  const doc = await Organization.findById(key).lean();
  if (!doc) return null;
  cache.set(key, { org: doc, exp: Date.now() + TTL });
  if (cache.size > 2000) for (const [k, v] of cache) if (v.exp < Date.now()) cache.delete(k);
  return doc;
}
const invalidate = (orgId) => cache.delete(String(orgId));
const clear = () => cache.clear();

/** Run fn inside the tenant context of an org (loads the snapshot). */
async function withOrg(orgId, fn) {
  const org = await getOrg(orgId);
  if (!org) return undefined;
  return tenantContext.run(org, () => fn(org));
}
module.exports = { getOrg, invalidate, clear, withOrg };
