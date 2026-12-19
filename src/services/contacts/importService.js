/**
 * Contact import from CSV / XLSX (simplified Visitsly lead importer).
 * Flow: upload+preview -> (optional) validate with a column mapping -> confirm -> background job -> history.
 */
const mongoose = require("mongoose");
const { ImportJob, Contact } = require("../../models");
const env = require("../../config/env");
const ApiError = require("../../utils/ApiError");
const logger = require("../../utils/logger");
const { parseSheet } = require("../../utils/sheetParser");
const { normalizePhone } = require("../../utils/phone");
const { limitsFor } = require("../../config/plans");
const planService = require("../org/planService");
const orgCache = require("../org/orgCache");
const { notify } = require("../notifications/notificationService");
const { cleanTags } = require("./contactService");

const MAX_STORED_BYTES = 12 * 1024 * 1024; // Mongo 16MB document limit
const BATCH = 500;

const ALIASES = {
  phone: ["phone", "phone number", "phone no", "phone no.", "mobile", "mobile number", "mobile no", "whatsapp", "whatsapp number", "whatsapp no", "number", "contact", "contact number", "cell", "cell phone", "tel", "telephone", "msisdn", "mob", "mobile phone"],
  name: ["name", "full name", "fullname", "customer name", "contact name", "client name", "first name", "firstname"],
  tags: ["tag", "tags", "label", "labels", "group", "segment"],
};
const normHeader = (h) => String(h).toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

function suggestMapping(headers, rows, defaultCountry) {
  const nh = headers.map(normHeader);
  let phone = nh.findIndex((h) => ALIASES.phone.includes(h));
  if (phone < 0) { // sniff: the column whose cells most often look like phone numbers
    let best = -1, bestScore = 0;
    headers.forEach((_, i) => {
      const sample = rows.slice(0, 50).map((r) => r[i]).filter(Boolean);
      const score = sample.filter((v) => normalizePhone(v, defaultCountry)).length;
      if (score > bestScore) { best = i; bestScore = score; }
    });
    if (bestScore >= 3 || (bestScore >= 1 && rows.length < 5)) phone = best;
  }
  const name = nh.findIndex((h, i) => i !== phone && ALIASES.name.includes(h));
  const tags = nh.findIndex((h, i) => i !== phone && i !== name && ALIASES.tags.includes(h));
  const used = new Set([phone, name, tags]);
  const custom = {};
  headers.forEach((h, i) => {
    if (used.has(i) || Object.keys(custom).length >= 20) return;
    const key = normHeader(h).replace(/ /g, "_").slice(0, 40);
    if (key && !/^\d/.test(key)) custom[key] = h;
  });
  return { phone: phone >= 0 ? headers[phone] : null, name: name >= 0 ? headers[name] : null, tags: tags >= 0 ? headers[tags] : null, custom };
}

const colOf = (headers, h) => (h ? headers.indexOf(h) : -1);

function rowToContact(row, headers, map, defaultCountry) {
  const phoneCol = colOf(headers, map.phone);
  const phone = phoneCol >= 0 ? normalizePhone(row[phoneCol], defaultCountry) : null;
  const nameCol = colOf(headers, map.name);
  const tagCol = colOf(headers, map.tags);
  const custom = {};
  for (const [key, header] of Object.entries(map.custom || {})) {
    const i = colOf(headers, header);
    const v = i >= 0 ? String(row[i] ?? "").trim() : "";
    if (v && /^[a-z0-9_]{1,40}$/.test(key)) custom[key] = v.slice(0, 200);
  }
  return {
    phone,
    raw: phoneCol >= 0 ? String(row[phoneCol] ?? "") : "",
    name: nameCol >= 0 ? String(row[nameCol] ?? "").trim().slice(0, 160) : "",
    tags: tagCol >= 0 ? cleanTags(String(row[tagCol] ?? "").split(/[,;|]/)) : [],
    custom,
  };
}

async function existingPhones(orgId, phones) {
  if (!phones.length) return new Set();
  const rows = await Contact.find({ orgId, phone: { $in: phones } }).select("phone").lean();
  return new Set(rows.map((r) => r.phone));
}

/** Read-only analysis of the whole sheet with a mapping -> counts + first invalid samples. */
async function analyze(org, headers, rows, map) {
  if (!map?.phone || !headers.includes(map.phone)) throw ApiError.badRequest("Choose which column holds the phone number.", null, "PHONE_COLUMN_REQUIRED");
  const report = { valid: 0, invalid: 0, duplicateInFile: 0, existing: 0, overLimit: 0, invalidSamples: [] };
  const seen = new Set();
  let batch = [];
  const flush = async () => {
    const ex = await existingPhones(org._id, batch);
    report.existing += batch.filter((p) => ex.has(p)).length;
    batch = [];
  };
  for (let i = 0; i < rows.length; i++) {
    const c = rowToContact(rows[i], headers, map, org.country);
    if (!c.phone) {
      report.invalid += 1;
      if (report.invalidSamples.length < 50) report.invalidSamples.push({ row: i + 2, value: String(c.raw).slice(0, 30), reason: c.raw ? "Not a valid phone number" : "Phone is empty" });
      continue;
    }
    if (seen.has(c.phone)) { report.duplicateInFile += 1; continue; }
    seen.add(c.phone);
    report.valid += 1;
    batch.push(c.phone);
    if (batch.length >= 1000) await flush();
  }
  if (batch.length) await flush();
  const left = await planService.remaining(org, "contacts");
  const newContacts = report.valid - report.existing;
  report.overLimit = left === null ? 0 : Math.max(0, newContacts - left);
  report.willCreate = Math.max(0, newContacts - report.overLimit);
  return report;
}

async function preview(org, user, file, purpose = "contacts") {
  planService.assertWritable(org);
  if (!file?.buffer?.length) throw ApiError.badRequest("Please choose a .csv or .xlsx file to upload.");
  if (file.buffer.length > MAX_STORED_BYTES) throw ApiError.badRequest(`File is too large. Keep it under ${Math.min(env.import.maxFileMb, 12)} MB (split big lists into several files).`);
  const type = /\.xlsx$/i.test(file.originalname) ? "xlsx" : "csv";
  const { headers, rows } = parseSheet(file.buffer, type, env.import.maxRows);
  const mapping = suggestMapping(headers, rows, org.country);
  const job = await ImportJob.create({ orgId: org._id, createdBy: user._id, fileName: String(file.originalname).slice(0, 200), fileType: type, file: file.buffer, headers, totalRows: rows.length, purpose, mapping, status: "previewed" });
  let report = null;
  if (mapping.phone) report = await analyze(org, headers, rows, mapping);
  if (report) await ImportJob.updateOne({ _id: job._id }, { $set: { report } });
  return { importId: String(job._id), fileName: job.fileName, headers, totalRows: rows.length, sample: rows.slice(0, 10), suggestedMapping: mapping, report };
}

async function loadParsed(job) {
  const full = await ImportJob.findOne({ _id: job._id, orgId: job.orgId }).select("+file");
  if (!full?.file) throw ApiError.badRequest("The uploaded file is no longer available. Please upload it again.", null, "FILE_GONE");
  return { full, ...parseSheet(full.file, full.fileType, env.import.maxRows) };
}

function checkMapping(m) {
  const custom = {};
  for (const [k, v] of Object.entries(m.custom || {})) if (/^[a-z0-9_]{1,40}$/.test(k)) custom[k] = String(v);
  return { phone: m.phone, name: m.name || null, tags: m.tags || null, custom };
}

async function validate(org, id, mapping) {
  const job = await ImportJob.findOne({ _id: id, orgId: org._id });
  if (!job) throw ApiError.notFound("Import not found.");
  if (job.status !== "previewed") throw ApiError.badRequest("This import already started.");
  const { headers, rows } = await loadParsed(job);
  const map = checkMapping(mapping);
  const report = await analyze(org, headers, rows, map);
  await ImportJob.updateOne({ _id: job._id }, { $set: { mapping: map, report } });
  return { importId: String(job._id), mapping: map, report, totalRows: rows.length };
}

async function confirm(org, id, { mapping, defaultTags = [], updateExisting = false }) {
  planService.assertWritable(org);
  const job = await ImportJob.findOne({ _id: id, orgId: org._id });
  if (!job) throw ApiError.notFound("Import not found.");
  const map = checkMapping(mapping || job.mapping || {});
  if (!map.phone || !job.headers.includes(map.phone)) throw ApiError.badRequest("Choose which column holds the phone number.", null, "PHONE_COLUMN_REQUIRED");
  const claimed = await ImportJob.findOneAndUpdate(
    { _id: job._id, orgId: org._id, status: "previewed" },
    { $set: { status: "queued", mapping: { ...map, updateExisting: !!updateExisting }, defaultTags: cleanTags(defaultTags), expiresAt: null } },
    { new: true }
  );
  if (!claimed) throw ApiError.conflict("This import was already started.", null, "ALREADY_STARTED");
  return summary(claimed);
}

const summary = (j) => ({
  id: String(j._id), fileName: j.fileName, fileType: j.fileType, purpose: j.purpose, status: j.status, totalRows: j.totalRows, processed: j.processed,
  report: j.report, result: j.result, error: j.error || undefined, startedAt: j.startedAt, finishedAt: j.finishedAt, createdAt: j.createdAt,
  audienceTag: j.purpose === "audience" ? audienceTag(j._id) : undefined,
});
const audienceTag = (id) => `import-${id}`;

async function listJobs(orgId, { page, limit }) {
  const filter = { orgId, status: { $ne: "previewed" } };
  const [items, total] = await Promise.all([ImportJob.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), ImportJob.countDocuments(filter)]);
  return { items: items.map(summary), page, limit, total, pages: Math.ceil(total / limit) };
}
async function getJob(orgId, id) {
  const j = await ImportJob.findOne({ _id: id, orgId });
  if (!j) throw ApiError.notFound("Import not found.");
  return summary(j);
}

// ───────────── background processing ─────────────
async function claimNext() {
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000);
  // crash recovery: a job "processing" for >10 minutes goes back to the queue (idempotent: existing contacts are skipped)
  await ImportJob.updateMany({ status: "processing", claimedAt: { $lt: staleBefore }, attempts: { $lt: 3 } }, { $set: { status: "queued" } });
  await ImportJob.updateMany({ status: "processing", claimedAt: { $lt: staleBefore }, attempts: { $gte: 3 } }, { $set: { status: "failed", error: "Import stopped unexpectedly. Please try again.", finishedAt: new Date() }, $unset: { file: 1 } });
  return ImportJob.findOneAndUpdate({ status: "queued" }, { $set: { status: "processing", claimedAt: new Date(), startedAt: new Date() }, $inc: { attempts: 1 } }, { new: true, sort: { createdAt: 1 } }).select("+file");
}

async function processJob(job) {
  const org = await orgCache.getOrg(job.orgId);
  if (!org) { await ImportJob.updateOne({ _id: job._id }, { $set: { status: "failed", error: "Workspace not found.", finishedAt: new Date() }, $unset: { file: 1 } }); return; }
  const tenantContext = require("../../context/tenantContext");
  return tenantContext.run(org, () => runJob(job, org));
}

async function runJob(job, org) {
  const map = job.mapping || {};
  const result = { inserted: 0, updated: 0, skipped: 0, failed: 0 };
  const tag = job.purpose === "audience" ? audienceTag(job._id) : null;
  try {
    const { headers, rows } = parseSheet(job.file, job.fileType, env.import.maxRows);
    const seen = new Set();
    let processed = 0;
    for (let start = 0; start < rows.length; start += BATCH) {
      const slice = rows.slice(start, start + BATCH);
      const items = [];
      for (const r of slice) {
        const c = rowToContact(r, headers, map, org.country);
        if (!c.phone || seen.has(c.phone)) { result.skipped += 1; continue; }
        seen.add(c.phone);
        items.push(c);
      }
      const ex = await existingPhones(org._id, items.map((i) => i.phone));
      const fresh = items.filter((i) => !ex.has(i.phone));
      const existing = items.filter((i) => ex.has(i.phone));

      // plan limit: reserve as many new contacts as the plan still allows
      const left = await planService.remaining(org, "contacts");
      const allowed = left === null ? fresh.length : Math.min(fresh.length, left);
      const toInsert = fresh.slice(0, allowed);
      result.skipped += fresh.length - toInsert.length;
      let reserved = 0;
      if (toInsert.length) {
        const limit = limitsFor(org).contacts;
        const r = await planService.reserve(org._id, "counters.contacts", toInsert.length, limit);
        if (r) reserved = toInsert.length; else result.skipped += toInsert.length;
      }
      if (reserved) {
        const docs = toInsert.map((c) => ({
          orgId: org._id, phone: c.phone, name: c.name, tags: cleanTags([...(job.defaultTags || []), ...c.tags, ...(tag ? [tag] : [])]),
          customFields: c.custom, source: "import", importJobId: job._id, createdBy: job.createdBy,
        }));
        let inserted = 0;
        try {
          const res = await Contact.insertMany(docs, { ordered: false, rawResult: true });
          inserted = res.insertedCount ?? docs.length;
        } catch (err) {
          // duplicate races (E11000) are fine: count what really went in
          inserted = err?.insertedCount ?? err?.result?.insertedCount ?? err?.insertedDocs?.length ?? 0;
          if (err?.code !== 11000 && !err?.writeErrors) throw err;
          if (tag) await Contact.updateMany({ orgId: org._id, phone: { $in: docs.map((d) => d.phone) } }, { $addToSet: { tags: tag } });
        }
        result.inserted += inserted;
        result.skipped += reserved - inserted;
        if (reserved - inserted > 0) await planService.release(org._id, "counters.contacts", reserved - inserted);
      }
      if (existing.length) {
        const ops = existing.map((c) => ({
          updateOne: {
            filter: { orgId: org._id, phone: c.phone },
            update: {
              $addToSet: { tags: { $each: cleanTags([...(tag ? [tag] : []), ...(map.updateExisting ? [...(job.defaultTags || []), ...c.tags] : [])]) } },
              ...(map.updateExisting ? { $set: { ...(c.name ? { name: c.name } : {}), ...Object.fromEntries(Object.entries(c.custom).map(([k, v]) => [`customFields.${k}`, v])) } } : {}),
            },
          },
        })).filter((o) => o.updateOne.update.$addToSet.tags.$each.length || o.updateOne.update.$set);
        if (ops.length) await Contact.bulkWrite(ops, { ordered: false });
        if (map.updateExisting) result.updated += existing.length; else result.skipped += existing.length;
      }
      processed += slice.length;
      await ImportJob.updateOne({ _id: job._id }, { $set: { processed, result } });
    }
    await ImportJob.updateOne({ _id: job._id }, { $set: { status: "completed", result, processed: rows.length, finishedAt: new Date() }, $unset: { file: 1 } });
    await notify(org._id, { type: "import_finished", title: "Contact import finished", body: `${result.inserted} added, ${result.skipped} skipped.`, link: `/contacts/imports/${job._id}`, dedupeKey: `import:${job._id}` });
  } catch (err) {
    logger.error("[import] job failed", { jobId: String(job._id), error: err.message });
    const retry = job.attempts < 3 && !(err instanceof ApiError);
    await ImportJob.updateOne({ _id: job._id }, retry ? { $set: { status: "queued", result } } : { $set: { status: "failed", error: String(err.message).slice(0, 300), result, finishedAt: new Date() }, $unset: { file: 1 } });
  }
}

/** One worker tick: processes queued imports until none are left. */
async function tick() {
  let n = 0;
  for (;;) {
    const job = await claimNext();
    if (!job) break;
    await processJob(job);
    n += 1;
    if (n >= 5) break;
  }
  return n;
}

module.exports = { preview, validate, confirm, listJobs, getJob, tick, suggestMapping, rowToContact, analyze, audienceTag, summary, processJob };
