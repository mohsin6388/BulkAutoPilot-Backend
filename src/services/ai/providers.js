/** AI provider clients (fetch via axios): OpenAI, Gemini, Groq. Model chains, retries with backoff, cooldowns, timeouts, token limits. */
const axios = require("axios");
const env = require("../../config/env");
const logger = require("../../utils/logger");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cooldown = new Map(); // "provider:model" -> until(ms)
const coolDown = (key, ms) => cooldown.set(key, Date.now() + ms);
const isCooling = (key) => (cooldown.get(key) || 0) > Date.now();

class AiError extends Error {
  constructor(message, { status, retryable = true } = {}) { super(message); this.name = "AiError"; this.status = status; this.retryable = retryable; }
}

async function withRetry(key, fn, { attempts = 2 } = {}) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      if (status === 429) { coolDown(key, 60 * 1000); break; }
      if (status === 404 || status === 401 || status === 403) { coolDown(key, 10 * 60 * 1000); break; } // wrong model / key: stop hammering
      if (status === 400) break;
      if (i < attempts - 1) await sleep(600 * (i + 1));
    }
  }
  throw new AiError(`${key} failed (${lastErr?.response?.status || lastErr?.code || lastErr?.message})`, { status: lastErr?.response?.status });
}

// ───── OpenAI-compatible (OpenAI, Groq) ─────
async function openAiCompatible({ url, apiKey, model, system, messages, maxTokens, timeoutMs, key, temperature = 0.4 }) {
  return withRetry(key, async () => {
    const res = await axios.post(url, {
      model,
      messages: [{ role: "system", content: system }, ...messages.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }))],
      max_completion_tokens: maxTokens,
      temperature,
    }, { headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, timeout: timeoutMs });
    const text = res.data?.choices?.[0]?.message?.content;
    if (!text || !String(text).trim()) throw new Error("empty response");
    return String(text).trim();
  });
}

async function openai({ system, messages, maxTokens }) {
  const c = env.ai.openai;
  if (!c.apiKey) throw new AiError("OpenAI is not configured", { retryable: false });
  const models = c.models.length ? c.models : ["gpt-4o-mini"];
  let last;
  for (const model of models) {
    const key = `openai:${model}`;
    if (isCooling(key)) continue;
    try { return { text: await openAiCompatible({ url: "https://api.openai.com/v1/chat/completions", apiKey: c.apiKey, model, system, messages, maxTokens, timeoutMs: c.timeoutMs, key }), provider: "openai", model }; }
    catch (err) { last = err; logger.warn("[ai] openai model failed", { model, status: err.status }); }
  }
  throw last || new AiError("All OpenAI models are cooling down");
}

async function groq({ system, messages, maxTokens }) {
  const c = env.ai.groq;
  if (!c.apiKey || !c.model) throw new AiError("Groq is not configured", { retryable: false });
  const key = `groq:${c.model}`;
  if (isCooling(key)) throw new AiError("Groq is cooling down");
  return { text: await openAiCompatible({ url: "https://api.groq.com/openai/v1/chat/completions", apiKey: c.apiKey, model: c.model, system, messages, maxTokens, timeoutMs: c.timeoutMs, key }), provider: "groq", model: c.model };
}

// ───── Gemini ─────
async function gemini({ system, messages, maxTokens }) {
  const c = env.ai.gemini;
  if (!c.apiKey) throw new AiError("Gemini is not configured", { retryable: false });
  const models = c.models.length ? c.models : ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
  let last;
  for (const model of models) {
    const key = `gemini:${model}`;
    if (isCooling(key)) continue;
    try {
      const text = await withRetry(key, async () => {
        const res = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            systemInstruction: { parts: [{ text: system }] },
            contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
            generationConfig: { maxOutputTokens: maxTokens, temperature: 0.4 },
          },
          { headers: { "x-goog-api-key": c.apiKey, "Content-Type": "application/json" }, timeout: c.timeoutMs }
        );
        const t = res.data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join("");
        if (!t || !t.trim()) throw new Error("empty response");
        return t.trim();
      });
      return { text, provider: "gemini", model };
    } catch (err) { last = err; logger.warn("[ai] gemini model failed", { model, status: err.status }); }
  }
  throw last || new AiError("All Gemini models are cooling down");
}

module.exports = { openai, gemini, groq, AiError };
