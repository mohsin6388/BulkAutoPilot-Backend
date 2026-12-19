/**
 * CSV and XLSX reading without heavy dependencies.
 *  - CSV via papaparse.
 *  - XLSX: tiny ZIP + XML reader (shared strings, ordered sheets, inline strings, scientific-notation numbers).
 * Output: { headers: string[], rows: string[][] }  (all cells strings; first non-empty row = header)
 */
const zlib = require("zlib");
const Papa = require("papaparse");
const ApiError = require("./ApiError");

const MAX_INFLATED = 120 * 1024 * 1024; // zip-bomb guard

// ───────── ZIP ─────────
function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw ApiError.badRequest("This file is not a valid .xlsx workbook.");
  const count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count && ptr + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOff = buf.readUInt32LE(ptr + 42);
    const name = buf.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    entries.set(name, { method, compSize, localOff });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function entryData(buf, e) {
  if (!e) return null;
  if (buf.readUInt32LE(e.localOff) !== 0x04034b50) return null;
  const nameLen = buf.readUInt16LE(e.localOff + 26);
  const extraLen = buf.readUInt16LE(e.localOff + 28);
  const start = e.localOff + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + e.compSize);
  if (e.method === 0) return raw;
  if (e.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: MAX_INFLATED });
  throw ApiError.badRequest("Unsupported compression inside the .xlsx file.");
}

// ───────── XML helpers ─────────
const decode = (s) =>
  String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, g) => {
    const l = g.toLowerCase();
    if (l === "amp") return "&"; if (l === "lt") return "<"; if (l === "gt") return ">"; if (l === "quot") return '"'; if (l === "apos") return "'";
    const code = l.startsWith("#x") ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    try { return String.fromCodePoint(code); } catch { return ""; }
  });
const textOf = (xml) => { let out = ""; const re = /<t[^>]*>([\s\S]*?)<\/t>/g; let m; while ((m = re.exec(xml))) out += decode(m[1]); return out; };
const colIndex = (ref) => { const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() || "A"; let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

function sharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  const re = /<si[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) out.push(textOf(m[1]));
  return out;
}

function firstSheetPath(zip, buf) {
  const wb = entryData(buf, zip.get("xl/workbook.xml"))?.toString("utf8") || "";
  const rels = entryData(buf, zip.get("xl/_rels/workbook.xml.rels"))?.toString("utf8") || "";
  const sheet = /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb);
  if (sheet) {
    const relRe = new RegExp(`<Relationship\\b[^>]*Id="${sheet[1]}"[^>]*>`);
    const rel = relRe.exec(rels)?.[0];
    const target = rel && /Target="([^"]+)"/.exec(rel)?.[1];
    if (target) return target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }
  return [...zip.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
}

function parseXlsx(buf, maxRows) {
  const zip = readZipEntries(buf);
  const shared = sharedStrings(entryData(buf, zip.get("xl/sharedStrings.xml"))?.toString("utf8"));
  const path = firstSheetPath(zip, buf);
  const xml = entryData(buf, zip.get(path))?.toString("utf8");
  if (!xml) throw ApiError.badRequest("The workbook has no readable sheet.");
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const cells = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[1]))) {
      const attrs = cm[1];
      const inner = cm[2] || "";
      const ref = /\br="([A-Z]+\d+)"/i.exec(attrs)?.[1];
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      let val = "";
      if (type === "s") val = shared[parseInt(/<v>([^<]*)<\/v>/.exec(inner)?.[1], 10)] ?? "";
      else if (type === "inlineStr") val = textOf(inner);
      else if (type === "b") val = /<v>1<\/v>/.test(inner) ? "TRUE" : "FALSE";
      else val = decode(/<v>([^<]*)<\/v>/.exec(inner)?.[1] ?? "");
      const idx = ref ? colIndex(ref) : cells.length;
      cells[idx] = val;
    }
    rows.push(Array.from(cells, (c) => (c === undefined ? "" : String(c))));
    if (rows.length > maxRows + 1) throw ApiError.badRequest(`The sheet has more than ${maxRows} rows. Split it into smaller files.`);
  }
  return rows;
}

function parseCsv(buf, maxRows) {
  let text = buf.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const parsed = Papa.parse(text, { skipEmptyLines: "greedy", delimiter: "" });
  const rows = parsed.data;
  if (rows.length > maxRows + 1) throw ApiError.badRequest(`The file has more than ${maxRows} rows. Split it into smaller files.`);
  return rows.map((r) => r.map((c) => (c === undefined || c === null ? "" : String(c))));
}

/** @returns {{headers: string[], rows: string[][]}} */
function parseSheet(buf, type, maxRows) {
  let all;
  try {
    all = type === "xlsx" ? parseXlsx(buf, maxRows) : parseCsv(buf, maxRows);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw ApiError.badRequest("We could not read this file. Save it again as .csv or .xlsx and retry.");
  }
  const nonEmpty = all.filter((r) => r.some((c) => String(c).trim() !== ""));
  if (nonEmpty.length < 2) throw ApiError.badRequest("The file needs a header row and at least one data row.");
  const width = Math.max(...nonEmpty.slice(0, 50).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => String(nonEmpty[0][i] ?? "").trim() || `Column ${i + 1}`);
  // de-duplicate header names
  const seen = new Map();
  const unique = headers.map((h) => { const n = (seen.get(h) || 0) + 1; seen.set(h, n); return n === 1 ? h : `${h} (${n})`; });
  return { headers: unique, rows: nonEmpty.slice(1) };
}

module.exports = { parseSheet, parseXlsx, parseCsv };
