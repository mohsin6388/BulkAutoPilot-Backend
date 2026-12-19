/**
 * Phone normalization for many countries (not only India).
 * Output = E.164 digits WITHOUT "+" (what the WhatsApp Cloud API wants), e.g. "919876543210".
 * Handles: spreadsheet scientific notation (9.19876543210E+11), wrapper text ("Phone: ..."), "00" prefix,
 * "+" prefix, spaces/dashes/brackets, national numbers (using a default country), several numbers in one cell.
 */
const { parsePhoneNumberFromString, getCountries } = require("libphonenumber-js/max");

const COUNTRIES = new Set(getCountries());

function expandScientific(s) {
  const m = String(s).trim().match(/^(\d+(?:\.\d+)?)[eE]\+?(\d+)$/);
  if (!m) return s;
  const [intPart, frac = ""] = m[1].split(".");
  const exp = parseInt(m[2], 10);
  if (exp > 25) return s;
  const digits = intPart + frac;
  const zeros = exp - frac.length;
  return zeros >= 0 ? digits + "0".repeat(zeros) : digits.slice(0, digits.length + zeros);
}

function normalizeCountry(c) {
  const up = String(c || "").trim().toUpperCase();
  return COUNTRIES.has(up) ? up : null;
}

/** @returns {string|null} digits e.g. "919876543210" or null when not a valid number */
function normalizePhone(input, defaultCountry) {
  if (input === undefined || input === null) return null;
  let s = typeof input === "number" ? (Number.isSafeInteger(input) ? String(input) : input.toLocaleString("fullwide", { useGrouping: false })) : String(input);
  s = expandScientific(s.trim());
  if (!s) return null;
  // keep only the first number if several are glued together
  const first = s.split(/[,;/|\n]/)[0];
  let cleaned = first.replace(/[^\d+]/g, "");
  if (!cleaned) return null;
  if (cleaned.startsWith("00")) cleaned = "+" + cleaned.slice(2);
  const country = normalizeCountry(defaultCountry) || undefined;
  let parsed = null;
  try {
    if (cleaned.startsWith("+")) parsed = parsePhoneNumberFromString(cleaned);
    else {
      parsed = country ? parsePhoneNumberFromString(cleaned, country) : null;
      // already contains a country code but written without "+"?
      if ((!parsed || !parsed.isValid()) && cleaned.length >= 9) {
        const alt = parsePhoneNumberFromString("+" + cleaned);
        if (alt && alt.isValid()) parsed = alt;
      }
    }
  } catch {
    parsed = null;
  }
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number.replace(/^\+/, "");
}

/** Every valid number found in a free-text cell. */
function extractPhones(input, defaultCountry) {
  const out = [];
  for (const part of String(input ?? "").split(/[,;/|\n]/)) {
    const n = normalizePhone(part, defaultCountry);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

function countryOf(digits) {
  try {
    return parsePhoneNumberFromString("+" + digits)?.country || null;
  } catch {
    return null;
  }
}

/** Same-person key tolerant to a missing leading "+" only (digits are already canonical). */
const formatE164 = (digits) => (digits ? `+${digits}` : "");

module.exports = { normalizePhone, extractPhones, expandScientific, normalizeCountry, countryOf, formatE164 };
