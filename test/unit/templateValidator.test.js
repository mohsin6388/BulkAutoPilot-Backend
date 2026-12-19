require("../helpers/env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateTemplateInput, buildMetaComponents, parseMetaComponents } = require("../../src/services/templates/templateValidator");

const base = { name: "diwali_offer", language: "en", category: "MARKETING", header: { format: "NONE" }, body: { text: "Hi {{1}}, enjoy 20% off this Diwali on everything!", examples: ["Amit"] }, buttons: [] };
test("valid template builds Meta components with examples", () => {
  assert.deepEqual(validateTemplateInput(base), { variableCount: 1, headerVariableCount: 0 });
  const c = buildMetaComponents({ ...base, footer: "Reply STOP to opt out", buttons: [{ type: "QUICK_REPLY", text: "Yes" }] });
  assert.deepEqual(c[0].example, { body_text: [["Amit"]] });
  assert.equal(c.at(-1).type, "BUTTONS");
});
test("rejects bad names, gaps, edge variables, missing examples", () => {
  assert.throws(() => validateTemplateInput({ ...base, name: "Bad Name" }), /lowercase/);
  assert.throws(() => validateTemplateInput({ ...base, body: { text: "Hi {{1}} and {{3}} go", examples: ["a", "b"] } }), /without gaps/);
  assert.throws(() => validateTemplateInput({ ...base, body: { text: "{{1}} is your offer today friend", examples: ["a"] } }), /start or end with a variable/);
  assert.throws(() => validateTemplateInput({ ...base, body: { text: "Hi {{1}}, enjoy this offer today!", examples: [] } }), /sample value/);
});
test("buttons: limits and grouping", () => {
  const url = (n) => ({ type: "URL", text: "Open " + n, url: "https://x.com/" + n });
  assert.throws(() => validateTemplateInput({ ...base, buttons: [url(1), url(2), url(3)] }), /At most 2 URL/);
  assert.throws(() => validateTemplateInput({ ...base, buttons: [{ type: "QUICK_REPLY", text: "A" }, url(1), { type: "QUICK_REPLY", text: "B" }] }), /quick-reply/);
});
test("media header needs an uploaded sample", () => {
  assert.throws(() => validateTemplateInput({ ...base, header: { format: "IMAGE" } }), /sample file/);
});
test("round trip from Meta components", () => {
  const p = parseMetaComponents(buildMetaComponents({ ...base, footer: "foot", buttons: [{ type: "URL", text: "Go", url: "https://a.com/x" }] }));
  assert.equal(p.variableCount, 1);
  assert.equal(p.footer, "foot");
  assert.equal(p.buttons[0].type, "URL");
});
