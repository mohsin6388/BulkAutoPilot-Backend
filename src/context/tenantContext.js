const { AsyncLocalStorage } = require("async_hooks");

/**
 * Tenant (organization) context.
 *
 * Every authenticated HTTP request, webhook change, queue job and scheduler tick for a company
 * runs inside `run(org, fn)`. Code below it can ask "which company am I working for?" without
 * threading the org through every function, and the Mongoose plugin (tenantScopePlugin) uses it as
 * defense in depth: queries on tenant models are limited to that company even if a filter forgot orgId.
 *
 * The store holds a plain snapshot (never a Mongoose document) and NEVER contains WhatsApp tokens.
 */
const als = new AsyncLocalStorage();

function run(org, fn) {
  return als.run({ org }, fn);
}

function getOrg() {
  return als.getStore()?.org || null;
}

function orgId() {
  const org = getOrg();
  return org && org._id ? String(org._id) : null;
}

/** Runs fn outside any tenant (platform-level lookups such as webhook routing). */
function runUnscoped(fn) {
  return als.run({ org: null }, fn);
}

module.exports = { run, runUnscoped, getOrg, orgId, als };

// Register the auto-scoping plugin before any model is compiled (config/env users load this file first via models/index).
require("mongoose").plugin(require("./tenantScopePlugin"));
