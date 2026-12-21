const { AiScript } = require("../../models");
const ApiError = require("../../utils/ApiError");
const chat = require("./chatProvider");
const { DEFAULT_SCRIPT, EXAMPLE_SCRIPTS } = require("./defaultScripts");

// Long prompts are normal (full business scripts). Override with AI_SCRIPT_MAX_CHARS in .env.
const MAX = Math.max(
  1500,
  parseInt(process.env.AI_SCRIPT_MAX_CHARS, 10) || 20000,
);
const clean = (s) =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\r\n/g, "\n")
    .trim();

const serialize = (s) => ({
  botName: s.botName,
  gender: s.gender,
  instructions: s.instructions,
  maxLength: MAX,
  updatedAt: s.updatedAt,
  isDefault: s.instructions === DEFAULT_SCRIPT.instructions,
});

async function get(orgId) {
  let s = await AiScript.findOne({ orgId });
  if (!s) {
    try {
      s = await AiScript.create({ orgId, ...DEFAULT_SCRIPT });
    } catch (err) {
      if (err?.code === 11000) s = await AiScript.findOne({ orgId });
      else throw err;
    }
  }
  return s;
}

async function save(orgId, userId, { botName, gender, instructions }) {
  const text = clean(instructions);
  if (text.length > MAX)
    throw ApiError.badRequest(
      `The script can be at most ${MAX} characters (yours is ${text.length}).`,
      null,
      "SCRIPT_TOO_LONG",
    );
  if (!text)
    throw ApiError.badRequest(
      "The script cannot be empty. Use 'Reset to default' if you want the default one.",
      null,
      "SCRIPT_EMPTY",
    );
  const s = await AiScript.findOneAndUpdate(
    { orgId },
    {
      $set: {
        botName: clean(botName).slice(0, 60) || "Assistant",
        gender,
        instructions: text,
        updatedBy: userId,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return serialize(s);
}

async function reset(orgId, userId) {
  const s = await AiScript.findOneAndUpdate(
    { orgId },
    { $set: { ...DEFAULT_SCRIPT, updatedBy: userId } },
    { upsert: true, new: true },
  );
  return serialize(s);
}

/** "Improve my prompt": AI rewrite of the customer's script. Never adds invented facts. */
async function improve(orgId, { instructions, botName }) {
  const text = clean(instructions);
  if (text.length < 10)
    throw ApiError.badRequest(
      "Write a few lines about your business first, then I can improve them.",
      null,
      "SCRIPT_TOO_SHORT",
    );
  if (!chat.available())
    throw ApiError.badRequest(
      "AI is not configured on the server right now.",
      null,
      "AI_UNAVAILABLE",
    );
  const system =
    "You rewrite instructions that a business owner wrote for their WhatsApp customer-support/sales assistant. " +
    "Make them clearer, well organised and concise, in the same language as the original. Use short plain sentences or a short list. " +
    "STRICT: keep every fact, price, timing and policy exactly as given; NEVER add new facts, prices, offers or promises; " +
    `the result must be at most ${MAX - 100} characters and must keep ALL the information (do not shorten away facts); output ONLY the rewritten instructions, no preface, no quotes, no markdown headings.`;
  let out;
  try {
    const r = await chat.generate({
      system,
      messages: [
        {
          role: "user",
          content: `Assistant name: ${botName || "Assistant"}\n\nInstructions to improve:\n${text}`,
        },
      ],
      maxTokens: Math.min(8000, Math.ceil(text.length / 2.5) + 500),
    });
    out = clean(r.text).replace(/^["'`]+|["'`]+$/g, "");
  } catch {
    throw ApiError.badRequest(
      "Could not improve the text right now. Please try again in a moment.",
      null,
      "AI_UNAVAILABLE",
    );
  }
  if (out.length > MAX) out = out.slice(0, MAX);
  return { instructions: out, length: out.length };
}

const examples = () => ({ items: EXAMPLE_SCRIPTS });

module.exports = { get, save, reset, improve, examples, serialize, MAX };
