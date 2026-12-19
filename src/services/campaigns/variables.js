const ApiError = require("../../utils/ApiError");

/** variableMap entries: { index, source: "name"|"phone"|"field"|"static", value, fallback } */
const SOURCES = ["name", "phone", "field", "static"];

function resolveOne(entry, contact) {
  let v = "";
  if (entry.source === "name") v = contact.name || "";
  else if (entry.source === "phone") v = contact.phone ? `+${contact.phone}` : "";
  else if (entry.source === "field") {
    const cf = contact.customFields;
    v = (cf instanceof Map ? cf.get(entry.value) : cf?.[entry.value]) || "";
  } else if (entry.source === "static") v = entry.value || "";
  v = String(v).replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  if (!v) v = String(entry.fallback || "").trim();
  return v.slice(0, 1000);
}

/** @returns {{params: string[], missing: number|null}} params ordered {{1}}..{{n}}; missing = first unresolved index */
function resolveParams(variableMap, count, contact) {
  const params = [];
  for (let i = 1; i <= count; i++) {
    const entry = (variableMap || []).find((e) => e.index === i);
    const v = entry ? resolveOne(entry, contact) : "";
    if (!v) return { params, missing: i };
    params.push(v);
  }
  return { params, missing: null };
}

/** Header text variable ({{1}} in a TEXT header) uses entries with index 101. */
function resolveHeaderParams(variableMap, headerCount, contact) {
  if (!headerCount) return { headerParams: [], missing: null };
  const entry = (variableMap || []).find((e) => e.index === 101);
  const v = entry ? resolveOne(entry, contact) : "";
  return v ? { headerParams: [v], missing: null } : { headerParams: [], missing: 101 };
}

function validateMap(variableMap, count, headerCount = 0) {
  for (let i = 1; i <= count; i++) {
    const e = (variableMap || []).find((x) => x.index === i);
    if (!e) throw ApiError.badRequest(`Choose what to fill into variable {{${i}}}.`, null, "VARIABLE_UNMAPPED");
    if (!SOURCES.includes(e.source)) throw ApiError.badRequest(`Variable {{${i}}} has an invalid source.`);
    if ((e.source === "static" || e.source === "field") && !String(e.value || "").trim()) throw ApiError.badRequest(`Variable {{${i}}} needs a ${e.source === "static" ? "fixed text" : "field name"}.`);
  }
  if (headerCount && !(variableMap || []).find((x) => x.index === 101)) throw ApiError.badRequest("Choose what to fill into the header variable.", null, "VARIABLE_UNMAPPED");
}

module.exports = { resolveParams, resolveHeaderParams, validateMap, SOURCES };
