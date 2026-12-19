/** Lightweight language detection + lock (no external service). Returns codes: en, hi, hinglish, ar, es, fr, pt, de, id, ru, ... */
const SCRIPTS = [
  ["hi", /[\u0900-\u097F]/], ["bn", /[\u0980-\u09FF]/], ["pa", /[\u0A00-\u0A7F]/], ["gu", /[\u0A80-\u0AFF]/], ["ta", /[\u0B80-\u0BFF]/],
  ["te", /[\u0C00-\u0C7F]/], ["kn", /[\u0C80-\u0CFF]/], ["ml", /[\u0D00-\u0D7F]/], ["ar", /[\u0600-\u06FF]/], ["he", /[\u0590-\u05FF]/],
  ["th", /[\u0E00-\u0E7F]/], ["ru", /[\u0400-\u04FF]/], ["el", /[\u0370-\u03FF]/], ["ko", /[\uAC00-\uD7AF]/], ["ja", /[\u3040-\u30FF]/], ["zh", /[\u4E00-\u9FFF]/],
];
const WORDS = {
  hinglish: "hai kya kaise aap mujhe mera meri nahi nahin karo karna chahiye batao bataiye kitna kitne kab kahan abhi bhai haan accha theek hum tum ka ki ke ko se mein me par aur lekin toh bhi tha thi",
  es: "hola gracias por favor quiero cuanto cuesta tiene donde como buenos dias necesito para que es una el la los las con",
  fr: "bonjour merci je voudrais combien est quel quelle avec pour des une les vous nous s'il plait",
  pt: "olá ola obrigado obrigada quero quanto custa tem onde como bom dia preciso para uma com não nao você voce",
  de: "hallo danke bitte ich möchte wie viel kostet haben wo guten tag brauche für eine mit nicht und der die das",
  id: "halo terima kasih tolong saya mau berapa harga ada dimana bagaimana selamat pagi butuh untuk yang dengan tidak dan",
  en: "the is are you your what how much price hello hi please want need can do does have with for this that and thanks thank",
};
const SETS = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, new Set(v.split(" "))]));
const NAMES = { en: "English", hi: "Hindi", hinglish: "Hinglish (Hindi written in English letters)", bn: "Bengali", pa: "Punjabi", gu: "Gujarati", ta: "Tamil", te: "Telugu", kn: "Kannada", ml: "Malayalam", ar: "Arabic", he: "Hebrew", th: "Thai", ru: "Russian", el: "Greek", ko: "Korean", ja: "Japanese", zh: "Chinese", es: "Spanish", fr: "French", pt: "Portuguese", de: "German", id: "Indonesian" };

/** @returns {{code: string|null, confidence: number}} */
function detect(text) {
  const t = String(text || "").trim();
  if (!t) return { code: null, confidence: 0 };
  const letters = t.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return { code: null, confidence: 0 };
  for (const [code, re] of SCRIPTS) {
    const hits = (t.match(new RegExp(re.source, "g")) || []).length;
    if (hits / letters.length > 0.4) return { code, confidence: 0.95 };
  }
  const words = t.toLowerCase().replace(/[^\p{L}\s']/gu, " ").split(/\s+/).filter(Boolean);
  if (words.length < 2) return { code: null, confidence: 0 };
  let best = null, bestHits = 0;
  for (const [code, set] of Object.entries(SETS)) {
    const hits = words.filter((w) => set.has(w)).length;
    if (hits > bestHits) { best = code; bestHits = hits; }
  }
  if (!best || bestHits < 2) return { code: null, confidence: 0 };
  return { code: best, confidence: Math.min(0.9, 0.5 + bestHits / words.length) };
}

/**
 * Decide the reply language for a conversation and whether it stays locked.
 * Locking: the first confident detection locks. A locked language changes only after TWO consecutive confident
 * messages in another language (stops flip-flopping on short or mixed messages).
 */
function decide(state, text) {
  const cur = { code: state?.code || "", locked: !!state?.locked, pendingSwitch: state?.pendingSwitch || "" };
  const d = detect(text);
  if (!d.code || d.confidence < 0.6) return { ...cur, name: NAMES[cur.code] || null, changed: false };
  if (!cur.code) return { code: d.code, locked: true, pendingSwitch: "", name: NAMES[d.code], changed: true };
  if (d.code === cur.code) return { ...cur, pendingSwitch: "", name: NAMES[cur.code], changed: false };
  if (cur.pendingSwitch === d.code) return { code: d.code, locked: true, pendingSwitch: "", name: NAMES[d.code], changed: true };
  return { ...cur, pendingSwitch: d.code, name: NAMES[cur.code], changed: false };
}

const languageName = (code) => NAMES[code] || null;
module.exports = { detect, decide, languageName, NAMES };
