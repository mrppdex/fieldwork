/**
 * Browser-direct AI Coach API client (DeepSeek OpenAI-compatible & Google Gemini generateContent).
 * Supports BYOK (stored locally in localStorage), selectable providers (`deepseek` | `gemini`),
 * selectable models, tool-calling with clean fallback if a model rejects `tools`, and typed errors.
 */

export const DEFAULT_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export const DEEPSEEK_MODELS = [
  {
    id: "deepseek-flash",
    label: "DeepSeek Flash",
    shortLabel: "Flash",
    note: "Fast, responsive daily coaching & tool calls",
  },
  {
    id: "deepseek-v4-pro",
    label: "DeepSeek V4 Pro",
    shortLabel: "V4 Pro",
    note: "Deep tailoring, multi-constraint planning & progress review",
  },
  {
    id: "deepseek-chat",
    label: "DeepSeek Chat",
    shortLabel: "Chat",
    note: "Balanced general coaching",
  },
  {
    id: "deepseek-reasoner",
    label: "DeepSeek Reasoner",
    shortLabel: "Reasoner",
    note: "Extended step-by-step reasoning",
  },
];

export const GEMINI_MODELS = [
  {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    shortLabel: "2.5 Flash",
    note: "Fast, responsive daily coaching & tool calls",
  },
  {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    shortLabel: "2.5 Pro",
    note: "Deep tailoring, multi-constraint planning & progress review",
  },
  {
    id: "gemini-2.0-flash",
    label: "Gemini 2.0 Flash",
    shortLabel: "2.0 Flash",
    note: "Balanced low-latency coaching",
  },
];

const VALID_DEEPSEEK_IDS = new Set([...DEEPSEEK_MODELS.map((m) => m.id), "custom"]);
const VALID_GEMINI_IDS = new Set([...GEMINI_MODELS.map((m) => m.id), "custom"]);

export class DeepSeekError extends Error {
  constructor(code, message, { status = 0, detail = "" } = {}) {
    super(message);
    this.name = "DeepSeekError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function normalizeCoachSettings(raw = {}) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const rawModel = typeof src.model === "string" ? src.model.trim() : "";
  const provider =
    src.provider === "gemini"
      ? "gemini"
      : src.provider === "deepseek"
        ? "deepseek"
        : rawModel.startsWith("gemini-")
          ? "gemini"
          : "deepseek";

  const legacyApiKey = typeof src.apiKey === "string" ? src.apiKey.trim() : "";
  const deepseekApiKey =
    typeof src.deepseekApiKey === "string"
      ? src.deepseekApiKey.trim()
      : provider === "deepseek"
        ? legacyApiKey
        : "";
  const geminiApiKey =
    typeof src.geminiApiKey === "string"
      ? src.geminiApiKey.trim()
      : provider === "gemini"
        ? legacyApiKey
        : "";
  const apiKey = provider === "gemini" ? geminiApiKey : deepseekApiKey;

  const validSet = provider === "gemini" ? VALID_GEMINI_IDS : VALID_DEEPSEEK_IDS;
  const defaultModel = provider === "gemini" ? "gemini-2.5-flash" : "deepseek-flash";
  const model = rawModel && validSet.has(rawModel) ? rawModel : defaultModel;
  const customModel = typeof src.customModel === "string" ? src.customModel.trim() : "";
  const rawUrl = typeof src.baseUrl === "string" ? src.baseUrl.trim().replace(/\/+$/, "") : "";
  const baseUrl =
    provider === "gemini"
      ? rawUrl && rawUrl !== DEFAULT_BASE_URL
        ? rawUrl
        : DEFAULT_GEMINI_BASE_URL
      : rawUrl && rawUrl !== DEFAULT_GEMINI_BASE_URL
        ? rawUrl
        : DEFAULT_BASE_URL;
  return { provider, apiKey, deepseekApiKey, geminiApiKey, model, customModel, baseUrl };
}

export function resolveActiveModel(settingsInput) {
  const s = normalizeCoachSettings(settingsInput);
  if (s.model === "custom" && s.customModel) return s.customModel;
  if (s.model === "custom") return s.provider === "gemini" ? "gemini-2.5-flash" : "deepseek-flash";
  return s.model || (s.provider === "gemini" ? "gemini-2.5-flash" : "deepseek-flash");
}

export function getModelDisplayLabel(settingsInput) {
  const s = normalizeCoachSettings(settingsInput);
  if (s.model === "custom" && s.customModel) return s.customModel;
  const list = s.provider === "gemini" ? GEMINI_MODELS : DEEPSEEK_MODELS;
  const found = list.find((m) => m.id === s.model);
  return found ? found.shortLabel : resolveActiveModel(s);
}

function classifyHttpError(status, bodyText = "", model = "", provider = "deepseek") {
  const lower = String(bodyText || "").toLowerCase();
  const label = provider === "gemini" ? "Gemini" : "DeepSeek";
  if (
    status === 401 ||
    status === 403 ||
    lower.includes("invalid api key") ||
    lower.includes("api_key_invalid") ||
    lower.includes("authentication")
  ) {
    return new DeepSeekError(
      "AUTH_ERROR",
      `${label} rejected your API key. Check your key in AI Coach Settings.`,
      { status, detail: bodyText },
    );
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("quota") || lower.includes("resource_exhausted")) {
    return new DeepSeekError(
      "RATE_LIMIT",
      `${label} rate limit reached. Try again in a moment or switch to a Flash model.`,
      { status, detail: bodyText },
    );
  }
  if (
    status === 404 ||
    (status === 400 && (lower.includes("model") || lower.includes("not exist") || lower.includes("unknown")))
  ) {
    return new DeepSeekError(
      "MODEL_ERROR",
      `Model "${model}" was not accepted by the ${label} endpoint. Try switching models in AI Coach Settings.`,
      { status, detail: bodyText },
    );
  }
  return new DeepSeekError(
    "API_ERROR",
    `${label} API returned HTTP ${status || "error"}.`,
    { status, detail: bodyText },
  );
}

function isToolsUnsupportedError(status, bodyText = "") {
  if (status !== 400) return false;
  const lower = String(bodyText || "").toLowerCase();
  return (
    lower.includes("tool") ||
    lower.includes("function_call") ||
    lower.includes("function calling") ||
    lower.includes("not support")
  );
}

function sanitizeGeminiSchema(schema) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeGeminiSchema);
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "additionalProperties" || k === "$schema") continue;
    out[k] = typeof v === "object" && v !== null ? sanitizeGeminiSchema(v) : v;
  }
  return out;
}

export function formatToolsForGemini(tools = []) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  const functionDeclarations = tools
    .filter((t) => t?.function?.name)
    .map((t) => ({
      name: t.function.name,
      description: t.function.description || "",
      parameters: sanitizeGeminiSchema(t.function.parameters || { type: "object", properties: {} }),
    }));
  return functionDeclarations.length > 0 ? [{ functionDeclarations }] : [];
}

export function serializeMessagesForGemini(messages = []) {
  const systemParts = [];
  const contents = [];
  const toolCallIdToName = new Map();

  for (const m of messages || []) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "system") {
      const txt = typeof m.content === "string" ? m.content.trim() : "";
      if (txt) systemParts.push({ text: txt });
      continue;
    }

    if (m.role === "user") {
      const txt = typeof m.content === "string" ? m.content : String(m.content || "");
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user") {
        prev.parts.push({ text: txt });
      } else {
        contents.push({ role: "user", parts: [{ text: txt }] });
      }
      continue;
    }

    if (m.role === "assistant") {
      const parts = [];
      const txt = typeof m.content === "string" ? m.content.trim() : "";
      if (txt) parts.push({ text: txt });
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          const fnName = tc?.function?.name;
          if (!fnName) continue;
          if (tc.id) toolCallIdToName.set(tc.id, fnName);
          let args = {};
          if (typeof tc.function.arguments === "string") {
            try {
              args = JSON.parse(tc.function.arguments || "{}");
            } catch {
              args = {};
            }
          } else if (tc.function.arguments && typeof tc.function.arguments === "object") {
            args = tc.function.arguments;
          }
          parts.push({ functionCall: { name: fnName, args } });
        }
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
      continue;
    }

    if (m.role === "tool") {
      const fnName = m.name || toolCallIdToName.get(m.tool_call_id) || "tool_result";
      let responseObj;
      if (typeof m.content === "string") {
        try {
          const parsed = JSON.parse(m.content);
          responseObj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { result: parsed };
        } catch {
          responseObj = { result: m.content };
        }
      } else {
        responseObj = m.content && typeof m.content === "object" ? m.content : { result: m.content };
      }
      const part = { functionResponse: { name: fnName, response: responseObj } };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === "user" && prev.parts.some((p) => p.functionResponse)) {
        prev.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
    }
  }

  return {
    ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
    contents,
  };
}

export function parseGeminiResponse(json = {}, model = "") {
  const candidate = json?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const textChunks = [];
  const toolCalls = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p || typeof p !== "object") continue;
    if (typeof p.text === "string" && p.text) {
      textChunks.push(p.text);
    }
    if (p.functionCall && p.functionCall.name) {
      const argsObj = p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {};
      toolCalls.push({
        id: `gemini_call_${i}_${p.functionCall.name}`,
        type: "function",
        function: {
          name: p.functionCall.name,
          arguments: JSON.stringify(argsObj),
        },
      });
    }
  }

  if (textChunks.length === 0 && toolCalls.length === 0 && !candidate?.content) {
    throw new DeepSeekError("API_ERROR", "Gemini response did not include a candidate message.");
  }

  return {
    ok: true,
    message: {
      role: "assistant",
      content: textChunks.join("\n").trim(),
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    usage: json?.usageMetadata || null,
    model: json?.modelVersion || model,
    raw: json,
  };
}

async function callGeminiChat({
  settings,
  messages,
  tools = [],
  temperature = 0.4,
  maxTokens = 900,
  signal,
  fetchImpl,
}) {
  const model = resolveActiveModel(settings);
  const endpoint = `${settings.baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
  const geminiTools = formatToolsForGemini(tools);
  const serialized = serializeMessagesForGemini(messages);

  const buildPayload = (includeTools) => {
    const body = {
      ...serialized,
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
      },
    };
    if (includeTools && geminiTools.length > 0) {
      body.tools = geminiTools;
    }
    return body;
  };

  const doPost = async (includeTools) => {
    let resp;
    try {
      resp = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": settings.apiKey,
        },
        body: JSON.stringify(buildPayload(includeTools)),
        signal,
      });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new DeepSeekError(
        "NETWORK_ERROR",
        "Could not reach Gemini API. Using local coach instead.",
        { detail: err?.message || String(err) },
      );
    }

    const text = await resp.text();
    if (!resp.ok) {
      return { ok: false, status: resp.status, text };
    }

    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new DeepSeekError("API_ERROR", "Gemini returned invalid JSON.", {
        status: resp.status,
        detail: text.slice(0, 200),
      });
    }

    return parseGeminiResponse(json, model);
  };

  const first = await doPost(true);
  if (first.ok) return first;

  if (geminiTools.length > 0 && isToolsUnsupportedError(first.status, first.text)) {
    const retry = await doPost(false);
    if (retry.ok) return retry;
    throw classifyHttpError(retry.status, retry.text, model, "gemini");
  }

  throw classifyHttpError(first.status, first.text, model, "gemini");
}

export async function callDeepSeekChat({
  settings: rawSettings,
  messages,
  tools = [],
  temperature = 0.4,
  maxTokens = 900,
  signal,
  fetchImpl = globalThis.fetch,
} = {}) {
  const settings = normalizeCoachSettings(rawSettings);
  if (!settings.apiKey) {
    throw new DeepSeekError(
      "AUTH_ERROR",
      `No ${settings.provider === "gemini" ? "Gemini" : "DeepSeek"} API key configured.`,
    );
  }
  if (typeof fetchImpl !== "function") {
    throw new DeepSeekError("NETWORK_ERROR", "Fetch is unavailable in this environment.");
  }

  if (settings.provider === "gemini") {
    return callGeminiChat({ settings, messages, tools, temperature, maxTokens, signal, fetchImpl });
  }

  const model = resolveActiveModel(settings);
  const endpoint = `${settings.baseUrl}/chat/completions`;
  const isReasoner = model.includes("reasoner");

  const buildPayload = (includeTools) => {
    const body = {
      model,
      messages,
      max_tokens: maxTokens,
    };
    if (!isReasoner) {
      body.temperature = temperature;
    }
    if (includeTools && Array.isArray(tools) && tools.length > 0) {
      body.tools = tools;
      body.tool_choice = "auto";
    }
    return body;
  };

  const doPost = async (includeTools) => {
    let resp;
    try {
      resp = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify(buildPayload(includeTools)),
        signal,
      });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new DeepSeekError(
        "NETWORK_ERROR",
        "Could not reach DeepSeek API. Using local coach instead.",
        { detail: err?.message || String(err) },
      );
    }

    const text = await resp.text();
    if (!resp.ok) {
      return { ok: false, status: resp.status, text };
    }

    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new DeepSeekError("API_ERROR", "DeepSeek returned invalid JSON.", {
        status: resp.status,
        detail: text.slice(0, 200),
      });
    }

    const choice = json?.choices?.[0];
    const message = choice?.message;
    if (!message || typeof message !== "object") {
      throw new DeepSeekError("API_ERROR", "DeepSeek response did not include a message.", {
        status: resp.status,
      });
    }
    return {
      ok: true,
      message,
      usage: json?.usage || null,
      model: json?.model || model,
      raw: json,
    };
  };

  const first = await doPost(true);
  if (first.ok) return first;

  // Retry once without `tools` if the selected model rejects function calling
  if (Array.isArray(tools) && tools.length > 0 && isToolsUnsupportedError(first.status, first.text)) {
    const retry = await doPost(false);
    if (retry.ok) return retry;
    throw classifyHttpError(retry.status, retry.text, model);
  }

  throw classifyHttpError(first.status, first.text, model);
}

export async function testDeepSeekConnection(settingsInput, fetchImpl = globalThis.fetch) {
  const settings = normalizeCoachSettings(settingsInput);
  const model = resolveActiveModel(settings);
  if (!settings.apiKey) {
    return {
      ok: false,
      model,
      latencyMs: 0,
      error: "Enter a DeepSeek API key first.",
    };
  }
  const t0 = Date.now();
  try {
    const res = await callDeepSeekChat({
      settings,
      messages: [
        { role: "system", content: "Reply with OK." },
        { role: "user", content: "Ping" },
      ],
      tools: [],
      maxTokens: 16,
      temperature: 0,
      fetchImpl,
    });
    return {
      ok: true,
      model: res.model || model,
      latencyMs: Math.max(1, Date.now() - t0),
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      model,
      latencyMs: Math.max(1, Date.now() - t0),
      error: err?.message || "Connection test failed.",
      code: err?.code || "API_ERROR",
    };
  }
}
