/**
 * Browser-direct DeepSeek API client (OpenAI-compatible Chat Completions).
 * Supports BYOK (stored locally in localStorage), selectable models
 * (`deepseek-flash`, `deepseek-v4-pro`, `deepseek-chat`, `deepseek-reasoner`, or `custom`),
 * tool-calling with clean fallback if a model rejects `tools`, and typed errors.
 */

export const DEFAULT_BASE_URL = "https://api.deepseek.com";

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

const VALID_PRESET_IDS = new Set([...DEEPSEEK_MODELS.map((m) => m.id), "custom"]);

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
  const apiKey = typeof src.apiKey === "string" ? src.apiKey.trim() : "";
  const model =
    typeof src.model === "string" && VALID_PRESET_IDS.has(src.model.trim())
      ? src.model.trim()
      : "deepseek-flash";
  const customModel = typeof src.customModel === "string" ? src.customModel.trim() : "";
  const rawUrl = typeof src.baseUrl === "string" ? src.baseUrl.trim() : "";
  const baseUrl = rawUrl ? rawUrl.replace(/\/+$/, "") : DEFAULT_BASE_URL;
  return { apiKey, model, customModel, baseUrl };
}

export function resolveActiveModel(settingsInput) {
  const s = normalizeCoachSettings(settingsInput);
  if (s.model === "custom" && s.customModel) return s.customModel;
  if (s.model === "custom") return "deepseek-flash";
  return s.model || "deepseek-flash";
}

export function getModelDisplayLabel(settingsInput) {
  const s = normalizeCoachSettings(settingsInput);
  if (s.model === "custom" && s.customModel) return s.customModel;
  const found = DEEPSEEK_MODELS.find((m) => m.id === s.model);
  return found ? found.shortLabel : resolveActiveModel(s);
}

function classifyHttpError(status, bodyText = "", model = "") {
  const lower = String(bodyText || "").toLowerCase();
  if (status === 401 || status === 403 || lower.includes("invalid api key") || lower.includes("authentication")) {
    return new DeepSeekError(
      "AUTH_ERROR",
      "DeepSeek rejected your API key. Check your key in AI Coach Settings.",
      { status, detail: bodyText },
    );
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("quota")) {
    return new DeepSeekError(
      "RATE_LIMIT",
      "DeepSeek rate limit reached. Try again in a moment or switch to DeepSeek Flash.",
      { status, detail: bodyText },
    );
  }
  if (
    status === 404 ||
    (status === 400 && (lower.includes("model") || lower.includes("not exist") || lower.includes("unknown")))
  ) {
    return new DeepSeekError(
      "MODEL_ERROR",
      `Model "${model}" was not accepted by the API endpoint. Try switching models in AI Coach Settings.`,
      { status, detail: bodyText },
    );
  }
  return new DeepSeekError(
    "API_ERROR",
    `DeepSeek API returned HTTP ${status || "error"}.`,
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
    throw new DeepSeekError("AUTH_ERROR", "No DeepSeek API key configured.");
  }
  if (typeof fetchImpl !== "function") {
    throw new DeepSeekError("NETWORK_ERROR", "Fetch is unavailable in this environment.");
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
