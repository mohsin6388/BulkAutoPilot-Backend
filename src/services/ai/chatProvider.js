/** Chooses the AI provider from env (CHATBOT_USE_OPENAI / CHATBOT_USE_GEMINI), falls back to the other one, then Groq. */
const env = require("../../config/env");
const providers = require("./providers");
const logger = require("../../utils/logger");

function order() {
  const o = [];
  // CHATBOT_USE_OPENAI=true makes OpenAI the primary provider; otherwise Gemini is primary. The other one is the fallback.
  const preferOpenai = env.ai.useOpenai;
  if (preferOpenai) o.push("openai"); else o.push("gemini");
  o.push(preferOpenai ? "gemini" : "openai");
  o.push("groq");
  const usable = { openai: !!env.ai.openai.apiKey, gemini: !!env.ai.gemini.apiKey, groq: !!(env.ai.groq.apiKey && env.ai.groq.model) };
  // a provider the operator switched off by env is only a fallback when its key exists
  return o.filter((p) => usable[p]);
}

const available = () => order().length > 0;

/** @returns {Promise<{text:string, provider:string, model:string}>} */
async function generate({ system, messages, maxTokens = env.ai.maxOutputTokens }) {
  const chain = order();
  if (!chain.length) throw new providers.AiError("No AI provider is configured (set GEMINI_API_KEY or OPENAI_API_KEY).", { retryable: false });
  let last;
  for (const name of chain) {
    try { return await providers[name]({ system, messages, maxTokens }); }
    catch (err) { last = err; logger.warn("[ai] provider failed, trying next", { provider: name, status: err.status }); }
  }
  throw last;
}

module.exports = { generate, available, order };
