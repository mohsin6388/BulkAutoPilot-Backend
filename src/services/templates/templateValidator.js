const ApiError = require("../../utils/ApiError");

const VAR_RE = /\{\{\s*(\d+)\s*\}\}/g;
const NAME_RE = /^[a-z0-9_]{1,512}$/;

const variablesOf = (text) => [...String(text || "").matchAll(VAR_RE)].map((m) => parseInt(m[1], 10));

/** Meta needs {{1}}..{{n}} with no gaps. */
function checkSequential(text, where) {
  const nums = variablesOf(text);
  if (!nums.length) return 0;
  const unique = [...new Set(nums)].sort((a, b) => a - b);
  unique.forEach((n, i) => { if (n !== i + 1) throw ApiError.badRequest(`${where}: variables must be numbered {{1}}, {{2}}, {{3}} without gaps.`, null, "TEMPLATE_INVALID"); });
  return unique.length;
}

/** Visitsly-style template validation. Throws friendly ApiErrors; returns normalized counts. */
function validateTemplateInput(t) {
  const fail = (m) => { throw ApiError.badRequest(m, null, "TEMPLATE_INVALID"); };
  if (!NAME_RE.test(t.name)) fail("Template name can only use lowercase letters, numbers and underscores (for example: diwali_offer_2025).");
  if (t.category === "AUTHENTICATION") return { variableCount: 1, headerVariableCount: 0 };

  const body = String(t.body?.text || "").trim();
  if (!body) fail("Message body is required.");
  if (body.length > 1024) fail("Body can be at most 1024 characters.");
  if (/\n{3,}/.test(body)) fail("Body cannot contain more than 2 blank lines in a row.");
  if (/[ \t]{4,}/.test(body)) fail("Body cannot contain 4 or more consecutive spaces.");
  const variableCount = checkSequential(body, "Body");
  if (variableCount) {
    if (/^\s*\{\{\s*\d+\s*\}\}/.test(body) || /\{\{\s*\d+\s*\}\}\s*[.!?]?\s*$/.test(body)) fail("Body cannot start or end with a variable. Add some text before the first and after the last variable.");
    if (variableCount > 20) fail("A body can have at most 20 variables.");
    const ex = t.body?.examples || [];
    if (ex.length < variableCount || ex.slice(0, variableCount).some((e) => !String(e).trim())) fail(`Provide a sample value for each of the ${variableCount} variable(s). Meta needs examples to review the template.`);
    if (body.replace(VAR_RE, "").trim().length < variableCount * 3) fail("Add more text around the variables.");
  }

  const h = t.header || { format: "NONE" };
  let headerVariableCount = 0;
  if (h.format === "TEXT") {
    if (!String(h.text || "").trim()) fail("Header text is required when the header type is TEXT.");
    if (h.text.length > 60) fail("Header text can be at most 60 characters.");
    headerVariableCount = checkSequential(h.text, "Header");
    if (headerVariableCount > 1) fail("The header can have at most one variable.");
    if (headerVariableCount && !String(h.example || "").trim()) fail("Provide a sample value for the header variable.");
  } else if (["IMAGE", "VIDEO", "DOCUMENT"].includes(h.format)) {
    if (!h.handle || !h.mediaUrl) fail("Upload a sample file for the media header first.");
  }
  if (t.footer) {
    if (t.footer.length > 60) fail("Footer can be at most 60 characters.");
    if (variablesOf(t.footer).length) fail("Footer cannot contain variables.");
  }
  const buttons = t.buttons || [];
  if (buttons.filter((b) => b.type === "URL").length > 2) fail("At most 2 URL buttons are allowed.");
  if (buttons.filter((b) => b.type === "PHONE_NUMBER").length > 1) fail("Only 1 phone button is allowed.");
  const texts = buttons.map((b) => b.text.toLowerCase());
  if (new Set(texts).size !== texts.length) fail("Button texts must be different.");
  for (const b of buttons) {
    if (b.type === "URL") {
      const v = variablesOf(b.url);
      if (v.length > 1 || (v.length === 1 && (v[0] !== 1 || !/\{\{1\}\}$/.test(b.url)))) fail("A URL button can have one variable {{1}} and only at the very end of the URL.");
      if (v.length && !b.example) fail("Provide an example URL for the URL button variable.");
    }
    if (b.type === "PHONE_NUMBER" && !/^\+?[\d\s-]{6,20}$/.test(b.phone)) fail("Phone button number is not valid (include the country code).");
  }
  // quick replies must be together (Meta rejects interleaved groups)
  const seq = buttons.map((b) => (b.type === "QUICK_REPLY" ? "Q" : "O")).join("");
  if (/Q.*O.*Q/.test(seq)) fail("Put all quick-reply buttons together, before or after the other buttons.");
  return { variableCount, headerVariableCount };
}

/** Build the Meta `components` array from our input. */
function buildMetaComponents(t) {
  const comps = [];
  if (t.category === "AUTHENTICATION") {
    const a = t.auth || { addSecurityRecommendation: true, otpText: "Copy code" };
    comps.push({ type: "BODY", add_security_recommendation: a.addSecurityRecommendation !== false });
    if (a.codeExpirationMinutes) comps.push({ type: "FOOTER", code_expiration_minutes: a.codeExpirationMinutes });
    comps.push({ type: "BUTTONS", buttons: [{ type: "OTP", otp_type: "COPY_CODE", text: a.otpText || "Copy code" }] });
    return comps;
  }
  const h = t.header || { format: "NONE" };
  if (h.format === "TEXT") {
    const c = { type: "HEADER", format: "TEXT", text: h.text };
    if (variablesOf(h.text).length) c.example = { header_text: [h.example] };
    comps.push(c);
  } else if (["IMAGE", "VIDEO", "DOCUMENT"].includes(h.format)) comps.push({ type: "HEADER", format: h.format, example: { header_handle: [h.handle] } });
  const body = { type: "BODY", text: t.body.text.trim() };
  const n = new Set(variablesOf(body.text)).size;
  if (n) body.example = { body_text: [t.body.examples.slice(0, n).map(String)] };
  comps.push(body);
  if (t.footer) comps.push({ type: "FOOTER", text: t.footer });
  if (t.buttons?.length) {
    comps.push({
      type: "BUTTONS",
      buttons: t.buttons.map((b) => {
        if (b.type === "QUICK_REPLY") return { type: "QUICK_REPLY", text: b.text };
        if (b.type === "PHONE_NUMBER") return { type: "PHONE_NUMBER", text: b.text, phone_number: "+" + String(b.phone).replace(/\D/g, "") };
        const o = { type: "URL", text: b.text, url: b.url };
        if (variablesOf(b.url).length) o.example = [b.example];
        return o;
      }),
    });
  }
  return comps;
}

/** Map Meta's component list back to our stored shape (used by sync). */
function parseMetaComponents(components = []) {
  const out = { header: { format: "NONE" }, body: { text: "", examples: [] }, footer: "", buttons: [], variableCount: 0, headerVariableCount: 0 };
  for (const c of components) {
    if (c.type === "HEADER") {
      out.header = { format: c.format || "TEXT", text: c.text, example: c.example?.header_text?.[0], handle: c.example?.header_handle?.[0] };
      out.headerVariableCount = variablesOf(c.text).length ? 1 : 0;
    } else if (c.type === "BODY") {
      out.body = { text: c.text || (c.add_security_recommendation ? "{{1}} is your verification code." : ""), examples: c.example?.body_text?.[0] || [] };
      out.variableCount = new Set(variablesOf(out.body.text)).size;
    } else if (c.type === "FOOTER") out.footer = c.text || (c.code_expiration_minutes ? `This code expires in ${c.code_expiration_minutes} minutes.` : "");
    else if (c.type === "BUTTONS") {
      out.buttons = (c.buttons || []).map((b) => ({ type: b.type === "OTP" ? "QUICK_REPLY" : b.type, text: b.text, url: b.url, phone: b.phone_number, example: b.example?.[0] })).filter((b) => ["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(b.type));
    }
  }
  return out;
}

module.exports = { validateTemplateInput, buildMetaComponents, parseMetaComponents, variablesOf, VAR_RE };
