const crypto = require("node:crypto");

const PROTOCOLS = [
  { id: "openai-chat", label: "OpenAI 兼容 (Chat Completions)" },
  { id: "openai-responses", label: "OpenAI Responses API" },
  { id: "anthropic", label: "Anthropic Claude Messages API" },
  { id: "gemini", label: "Google Gemini 原生 API" },
];

const PRESETS = [
  {
    id: "deepseek",
    name: "DeepSeek 官方",
    protocol: "openai-chat",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
    modelsHint: "deepseek-chat / deepseek-reasoner",
    keyRequired: true,
    envVar: "DEEPSEEK_API_KEY",
    icon: "deepseek",
    badge: "DS",
    supportsBalance: true,
    docUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openai",
    name: "OpenAI 官方",
    protocol: "openai-chat",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    modelsHint: "gpt-4.1-mini / gpt-4.1 / o4-mini",
    keyRequired: true,
    envVar: "OPENAI_API_KEY",
    icon: "codex",
    badge: "OAI",
    docUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "openai-responses",
    name: "OpenAI Responses",
    protocol: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5-mini",
    modelsHint: "gpt-5-mini / gpt-5 / o4-mini",
    keyRequired: true,
    envVar: "OPENAI_API_KEY",
    icon: "codex",
    badge: "RSP",
    docUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-5",
    modelsHint: "claude-sonnet-4-5 / claude-haiku-4-5",
    keyRequired: true,
    envVar: "ANTHROPIC_API_KEY",
    icon: "claude",
    badge: "CL",
    docUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "gemini",
    name: "Google Gemini (原生)",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    modelsHint: "gemini-2.5-flash / gemini-2.5-pro",
    keyRequired: true,
    envVar: "GEMINI_API_KEY",
    icon: "gemini",
    badge: "GM",
    docUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "gemini-openai",
    name: "Google Gemini (兼容)",
    protocol: "openai-chat",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    modelsHint: "gemini-2.5-flash / gemini-2.5-pro",
    keyRequired: true,
    envVar: "GEMINI_API_KEY",
    icon: "gemini",
    badge: "GM",
    docUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai-chat",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4.1-mini",
    modelsHint: "anthropic/claude-sonnet-4 / deepseek/deepseek-chat",
    keyRequired: true,
    envVar: "OPENROUTER_API_KEY",
    icon: "api",
    badge: "OR",
    docUrl: "https://openrouter.ai/keys",
  },
  {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    protocol: "openai-chat",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-V3",
    modelsHint: "deepseek-ai/DeepSeek-V3 / Qwen/Qwen2.5-72B-Instruct",
    keyRequired: true,
    envVar: "SILICONFLOW_API_KEY",
    icon: "api",
    badge: "SF",
    docUrl: "https://cloud.siliconflow.cn/account/ak",
  },
  {
    id: "dashscope",
    name: "阿里云百炼 Qwen",
    protocol: "openai-chat",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    modelsHint: "qwen-plus / qwen-max / qwen-turbo",
    keyRequired: true,
    envVar: "DASHSCOPE_API_KEY",
    icon: "api",
    badge: "QW",
    docUrl: "https://bailian.console.aliyun.com/",
  },
  {
    id: "moonshot",
    name: "Moonshot Kimi",
    protocol: "openai-chat",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
    modelsHint: "moonshot-v1-8k / kimi-latest",
    keyRequired: true,
    envVar: "MOONSHOT_API_KEY",
    icon: "api",
    badge: "KM",
    docUrl: "https://platform.moonshot.cn/console/api-keys",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    protocol: "openai-chat",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
    modelsHint: "glm-4-flash / glm-4-plus",
    keyRequired: true,
    envVar: "ZHIPU_API_KEY",
    icon: "api",
    badge: "GLM",
    docUrl: "https://open.bigmodel.cn/usercenter/apikeys",
  },
  {
    id: "volcengine",
    name: "火山方舟 Ark",
    protocol: "openai-chat",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "",
    modelsHint: "填写你的推理接入点 ID 或模型名",
    keyRequired: true,
    envVar: "ARK_API_KEY",
    icon: "api",
    badge: "ARK",
    docUrl: "https://console.volcengine.com/ark",
  },
  {
    id: "minimax",
    name: "MiniMax",
    protocol: "openai-chat",
    baseUrl: "https://api.minimax.chat/v1",
    model: "MiniMax-Text-01",
    modelsHint: "MiniMax-Text-01 / abab6.5s-chat",
    keyRequired: true,
    envVar: "MINIMAX_API_KEY",
    icon: "api",
    badge: "MM",
    docUrl: "https://platform.minimaxi.com/",
  },
  {
    id: "xai",
    name: "xAI Grok",
    protocol: "openai-chat",
    baseUrl: "https://api.x.ai/v1",
    model: "grok-3-mini",
    modelsHint: "grok-3-mini / grok-3",
    keyRequired: true,
    envVar: "XAI_API_KEY",
    icon: "grok",
    badge: "XAI",
    docUrl: "https://console.x.ai/",
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai-chat",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    modelsHint: "llama-3.3-70b-versatile",
    keyRequired: true,
    envVar: "GROQ_API_KEY",
    icon: "api",
    badge: "GQ",
    docUrl: "https://console.groq.com/keys",
  },
  {
    id: "together",
    name: "Together AI",
    protocol: "openai-chat",
    baseUrl: "https://api.together.xyz/v1",
    model: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    modelsHint: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    keyRequired: true,
    envVar: "TOGETHER_API_KEY",
    icon: "api",
    badge: "TG",
    docUrl: "https://api.together.xyz/settings/api-keys",
  },
  {
    id: "mistral",
    name: "Mistral AI",
    protocol: "openai-chat",
    baseUrl: "https://api.mistral.ai/v1",
    model: "mistral-small-latest",
    modelsHint: "mistral-small-latest / mistral-large-latest",
    keyRequired: true,
    envVar: "MISTRAL_API_KEY",
    icon: "api",
    badge: "MS",
    docUrl: "https://console.mistral.ai/api-keys",
  },
  {
    id: "ollama",
    name: "Ollama (本地免 Key)",
    protocol: "openai-chat",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:7b",
    modelsHint: "点「拉取模型」自动读取本机模型",
    keyRequired: false,
    envVar: "",
    icon: "api",
    badge: "LOC",
    docUrl: "https://ollama.com/",
  },
  {
    id: "lmstudio",
    name: "LM Studio (本地免 Key)",
    protocol: "openai-chat",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "",
    modelsHint: "点「拉取模型」自动读取已加载模型",
    keyRequired: false,
    envVar: "",
    icon: "api",
    badge: "LMS",
    docUrl: "https://lmstudio.ai/",
  },
  {
    id: "custom",
    name: "自定义兼容接口",
    protocol: "openai-chat",
    baseUrl: "",
    model: "",
    modelsHint: "任意 OpenAI / Anthropic / Gemini 兼容地址",
    keyRequired: true,
    envVar: "SB_MODEL_KEY",
    icon: "api",
    badge: "API",
    docUrl: "",
  },
];

const ENV_PRESET_MAP = [
  { key: "DEEPSEEK_API_KEY", baseKey: "DEEPSEEK_BASE_URL", modelKey: "DEEPSEEK_MODEL", preset: "deepseek" },
  { key: "OPENAI_API_KEY", baseKey: "OPENAI_BASE_URL", modelKey: "OPENAI_MODEL", preset: "openai" },
  { key: "ANTHROPIC_API_KEY", baseKey: "ANTHROPIC_BASE_URL", modelKey: "ANTHROPIC_MODEL", preset: "anthropic" },
  { key: "GEMINI_API_KEY", baseKey: "GEMINI_BASE_URL", modelKey: "GEMINI_MODEL", preset: "gemini" },
  { key: "GOOGLE_API_KEY", baseKey: "GEMINI_BASE_URL", modelKey: "GEMINI_MODEL", preset: "gemini" },
  { key: "OPENROUTER_API_KEY", baseKey: "OPENROUTER_BASE_URL", modelKey: "OPENROUTER_MODEL", preset: "openrouter" },
  { key: "SILICONFLOW_API_KEY", baseKey: "SILICONFLOW_BASE_URL", modelKey: "SILICONFLOW_MODEL", preset: "siliconflow" },
  { key: "DASHSCOPE_API_KEY", baseKey: "DASHSCOPE_BASE_URL", modelKey: "DASHSCOPE_MODEL", preset: "dashscope" },
  { key: "MOONSHOT_API_KEY", baseKey: "MOONSHOT_BASE_URL", modelKey: "MOONSHOT_MODEL", preset: "moonshot" },
  { key: "ZHIPU_API_KEY", baseKey: "ZHIPU_BASE_URL", modelKey: "ZHIPU_MODEL", preset: "zhipu" },
  { key: "ARK_API_KEY", baseKey: "ARK_BASE_URL", modelKey: "ARK_MODEL", preset: "volcengine" },
  { key: "MINIMAX_API_KEY", baseKey: "MINIMAX_BASE_URL", modelKey: "MINIMAX_MODEL", preset: "minimax" },
  { key: "XAI_API_KEY", baseKey: "XAI_BASE_URL", modelKey: "XAI_MODEL", preset: "xai" },
  { key: "GROQ_API_KEY", baseKey: "GROQ_BASE_URL", modelKey: "GROQ_MODEL", preset: "groq" },
  { key: "TOGETHER_API_KEY", baseKey: "TOGETHER_BASE_URL", modelKey: "TOGETHER_MODEL", preset: "together" },
  { key: "MISTRAL_API_KEY", baseKey: "MISTRAL_BASE_URL", modelKey: "MISTRAL_MODEL", preset: "mistral" },
  { key: "SB_MODEL_KEY", baseKey: "SB_MODEL_BASE", modelKey: "SB_MODEL_ID", preset: "custom" },
];

function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS.find((p) => p.id === "custom");
}

function makeProfileId() {
  return "p-" + crypto.randomBytes(5).toString("hex");
}

function isLoopbackHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
}

function normalizeBaseUrl(protocol, rawBase) {
  let base = String(rawBase || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  // Strip accidental full endpoint suffixes pasted by users
  base = base
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/responses$/i, "")
    .replace(/\/messages$/i, "")
    .replace(/\/models\/[^/]+:generateContent$/i, "")
    .replace(/\/+$/, "");
  if (protocol === "gemini" && !/\/v1(?:beta|alpha)?$/i.test(base)) {
    base += "/v1beta";
  }
  return base;
}

function validateBaseUrl(baseUrl) {
  const normalized = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!normalized) throw Error("请先填写 API 基础地址（Base URL）");
  let u;
  try {
    u = new URL(normalized);
  } catch {
    throw Error("API 地址格式不正确：" + normalized);
  }
  const loop = isLoopbackHost(u.hostname);
  if (u.protocol !== "https:" && !(loop && u.protocol === "http:")) {
    throw Error("远程 API 必须使用 HTTPS（仅本机 localhost / 127.0.0.1 允许 HTTP）");
  }
  return { url: normalized, isLoopback: loop, parsed: u };
}

function maskKey(key) {
  const s = String(key || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "••••";
  return s.slice(0, 4) + "••••" + s.slice(-4);
}

function secretKeyName(profileId) {
  return "second-brain-key-" + String(profileId || "").replace(/[^a-zA-Z0-9_-]/g, "");
}

function sanitizeProfile(raw, fallbackPresetId = "custom") {
  const preset = getPreset(raw?.preset || fallbackPresetId);
  const protocol = PROTOCOLS.some((p) => p.id === raw?.protocol)
    ? raw.protocol
    : preset.protocol;
  const baseUrl = normalizeBaseUrl(protocol, raw?.baseUrl || raw?.base_url || raw?.apiBase || raw?.base || preset.baseUrl);
  const model = String(raw?.model || preset.model || "").trim();
  const isLocal = (() => {
    try { return isLoopbackHost(new URL(baseUrl).hostname); } catch { return !preset.keyRequired; }
  })();
  return {
    id: String(raw?.id || makeProfileId()).replace(/[^a-zA-Z0-9_-]/g, "") || makeProfileId(),
    name: String(raw?.name || preset.name || "自定义模型").trim(),
    preset: preset.id,
    protocol,
    baseUrl,
    model,
    keyRequired: raw?.keyRequired === undefined ? (!isLocal && preset.keyRequired !== false) : Boolean(raw.keyRequired),
    envVar: String(raw?.envVar ?? preset.envVar ?? "").trim(),
    icon: String(raw?.icon || preset.icon || "api").trim(),
    badge: String(raw?.badge || preset.badge || "API").trim(),
    enabled: raw?.enabled !== false,
  };
}

function resolveAnthropicBase(baseUrl) {
  const b = normalizeBaseUrl("anthropic", baseUrl);
  return /\/v1$/i.test(b) ? b : b + "/v1";
}

function buildChatRequest(profile, messages, apiKey) {
  const protocol = profile.protocol || "openai-chat";
  const { url: base, isLoopback } = validateBaseUrl(normalizeBaseUrl(protocol, profile.baseUrl));
  const model = String(profile.model || "").trim();
  if (!model) throw Error("请先填写或拉取模型 ID");
  const key = String(apiKey || "").trim();
  if (profile.keyRequired !== false && !isLoopback && !key) {
    throw Error(`「${profile.name}」尚未配置 API Key，请点顶部「模型配置」填写`);
  }

  const normalizedMessages = (messages || []).map((m) => ({
    role: m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user",
    content: String(m.content || ""),
  }));

  if (protocol === "anthropic") {
    const systemText = normalizedMessages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const nonSystem = normalizedMessages.filter((m) => m.role !== "system");
    const body = {
      model,
      max_tokens: 4096,
      messages: nonSystem.length ? nonSystem : [{ role: "user", content: "" }],
    };
    if (systemText) body.system = systemText;
    return {
      url: resolveAnthropicBase(base) + "/messages",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        ...(key ? { "x-api-key": key } : {}),
      },
      body: JSON.stringify(body),
    };
  }

  if (protocol === "gemini") {
    const systemText = normalizedMessages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const contents = normalizedMessages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));
    const body = { contents: contents.length ? contents : [{ role: "user", parts: [{ text: "" }] }] };
    if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
    const modelPath = encodeURIComponent(model.replace(/^models\//, ""));
    return {
      url: `${base}/models/${modelPath}:generateContent`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { "x-goog-api-key": key } : {}),
      },
      body: JSON.stringify(body),
    };
  }

  if (protocol === "openai-responses") {
    const input = normalizedMessages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    return {
      url: base + "/responses",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: "Bearer " + key } : {}),
      },
      body: JSON.stringify({ model, input, stream: false }),
    };
  }

  // Default: OpenAI Chat Completions compatible
  return {
    url: base + "/chat/completions",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    body: JSON.stringify({ model, messages: normalizedMessages, stream: false }),
  };
}

function parseChatResponse(protocol, json) {
  if (!json || typeof json !== "object") return "";
  if (protocol === "anthropic") {
    const parts = Array.isArray(json.content) ? json.content : [];
    return parts.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("\n").trim();
  }
  if (protocol === "gemini") {
    const parts = json.candidates?.[0]?.content?.parts || [];
    return parts.filter((p) => typeof p?.text === "string").map((p) => p.text).join("").trim();
  }
  if (protocol === "openai-responses") {
    if (typeof json.output_text === "string" && json.output_text.trim()) return json.output_text.trim();
    const out = Array.isArray(json.output) ? json.output : [];
    const texts = [];
    for (const item of out) {
      for (const c of item?.content || []) {
        if (typeof c?.text === "string") texts.push(c.text);
      }
    }
    return texts.join("").trim();
  }
  const msg = json.choices?.[0]?.message;
  if (typeof msg?.content === "string") return msg.content.trim();
  if (Array.isArray(msg?.content)) {
    return msg.content.map((x) => (typeof x === "string" ? x : x?.text || "")).join("").trim();
  }
  return "";
}

function buildModelsRequest(profile, apiKey) {
  const protocol = profile.protocol || "openai-chat";
  const { url: base, isLoopback } = validateBaseUrl(normalizeBaseUrl(protocol, profile.baseUrl));
  const key = String(apiKey || "").trim();
  if (profile.keyRequired !== false && !isLoopback && !key) {
    throw Error("请先填入 API Key 再拉取模型列表");
  }
  if (protocol === "anthropic") {
    return {
      url: resolveAnthropicBase(base) + "/models",
      method: "GET",
      headers: {
        "anthropic-version": "2023-06-01",
        ...(key ? { "x-api-key": key } : {}),
      },
    };
  }
  if (protocol === "gemini") {
    return {
      url: base + "/models",
      method: "GET",
      headers: key ? { "x-goog-api-key": key } : {},
    };
  }
  return {
    url: base + "/models",
    method: "GET",
    headers: key ? { Authorization: "Bearer " + key } : {},
  };
}

function parseModelsResponse(protocol, json) {
  if (!json || typeof json !== "object") return [];
  if (protocol === "gemini") {
    const models = Array.isArray(json.models) ? json.models : [];
    return models
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter(Boolean)
      .sort();
  }
  const rows = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
  return [...new Set(rows.map((m) => (typeof m === "string" ? m : m?.id || m?.name || "")).filter(Boolean))].sort();
}

function extractApiError(status, json, rawText) {
  const msg = json?.error?.message || json?.error || json?.message || "";
  if (typeof msg === "string" && msg.trim()) {
    return `HTTP ${status}：${msg.trim().slice(0, 180)}`;
  }
  const snippet = String(rawText || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return snippet ? `HTTP ${status}：${snippet}` : `HTTP ${status}`;
}

function parseEnvLines(text) {
  const kv = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const clean = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = clean.indexOf("=");
    if (eq <= 0) continue;
    const k = clean.slice(0, eq).trim();
    let v = clean.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k && v) kv[k] = v;
  }
  const entries = [];
  for (const rule of ENV_PRESET_MAP) {
    const apiKey = kv[rule.key];
    if (!apiKey) continue;
    const preset = getPreset(rule.preset);
    const baseUrl = kv[rule.baseKey] || preset.baseUrl;
    const model = kv[rule.modelKey] || preset.model;
    if (!baseUrl) continue;
    entries.push({
      profile: sanitizeProfile({
        name: preset.name,
        preset: preset.id,
        protocol: preset.protocol,
        baseUrl,
        model,
        envVar: rule.key,
      }, rule.preset),
      apiKey,
    });
  }
  return entries;
}

function detectPresetByBase(baseUrl, protocol) {
  const lower = String(baseUrl || "").toLowerCase();
  const match = PRESETS.find((p) => {
    if (!p.baseUrl || p.id === "custom") return false;
    try {
      const host = new URL(p.baseUrl).hostname.toLowerCase();
      return lower.includes(host) && (!protocol || p.protocol === protocol);
    } catch { return false; }
  });
  return match ? match.id : "custom";
}

function parseImportText(rawText) {
  const text = String(rawText || "").trim();
  if (!text) throw Error("导入内容为空");
  if (text.startsWith("{") || text.startsWith("[")) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw Error("JSON 解析失败：" + e.message);
    }
    let list = [];
    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (Array.isArray(parsed.profiles)) {
      list = parsed.profiles;
    } else if (Array.isArray(parsed.apiProfiles)) {
      list = parsed.apiProfiles;
    } else if (Array.isArray(parsed.providers)) {
      list = parsed.providers;
    } else if (parsed && typeof parsed === "object") {
      list = [parsed];
    }
    const entries = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const baseUrl = item.baseUrl || item.base_url || item.apiBase || item.base || "";
      const protocol = item.protocol || (String(baseUrl).includes("anthropic.com") ? "anthropic" : String(baseUrl).includes("generativelanguage.googleapis.com") && !String(baseUrl).includes("/openai") ? "gemini" : "openai-chat");
      const presetId = item.preset || detectPresetByBase(baseUrl, protocol);
      const profile = sanitizeProfile({ ...item, baseUrl, protocol }, presetId);
      if (!profile.baseUrl) continue;
      const apiKey = String(item.apiKey || item.api_key || item.key || "").trim();
      entries.push({ profile, apiKey });
    }
    if (!entries.length) throw Error("未在 JSON 中识别出有效的模型接口（至少需要 baseUrl）");
    return entries;
  }
  const envEntries = parseEnvLines(text);
  if (envEntries.length) return envEntries;
  throw Error("无法识别导入格式：支持 JSON 配置或 .env 键值格式（如 DEEPSEEK_API_KEY=...）");
}

function exportProfiles(profiles) {
  return JSON.stringify({
    schema: "second-brain-models/v1",
    exportedAt: new Date().toISOString(),
    note: "导出已自动剥离 API Key；导入后请在插件内单独填写密钥。",
    profiles: (profiles || []).map((p) => ({
      name: p.name,
      preset: p.preset,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      model: p.model,
      keyRequired: p.keyRequired !== false,
      envVar: p.envVar || "",
      enabled: p.enabled !== false,
    })),
  }, null, 2);
}

function isDeepSeekUrl(baseUrl) {
  try {
    return /(^|\.)api\.deepseek\.com$/i.test(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

async function fetchDeepSeekBalance(apiKey, requestFn) {
  const key = String(apiKey || "").trim();
  if (!key) return null;
  const r = await requestFn({
    url: "https://api.deepseek.com/user/balance",
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: "Bearer " + key,
    },
    throw: false,
  });
  if (r.status >= 400) {
    throw Error(extractApiError(r.status, r.json, r.text));
  }
  const infos = Array.isArray(r.json?.balance_infos) ? r.json.balance_infos : [];
  if (!infos.length) return null;
  const primary = infos.find((x) => x.currency === "CNY") || infos[0];
  const symbol = primary.currency === "CNY" ? "¥" : primary.currency === "USD" ? "$" : primary.currency + " ";
  return {
    amount: symbol + primary.total_balance,
    currency: primary.currency,
    granted: primary.granted_balance,
    toppedUp: primary.topped_up_balance,
    isAvailable: r.json?.is_available !== false,
    source: "deepseek-api",
  };
}

module.exports = {
  PROTOCOLS,
  PRESETS,
  ENV_PRESET_MAP,
  getPreset,
  makeProfileId,
  isLoopbackHost,
  normalizeBaseUrl,
  validateBaseUrl,
  maskKey,
  secretKeyName,
  sanitizeProfile,
  buildChatRequest,
  parseChatResponse,
  buildModelsRequest,
  parseModelsResponse,
  extractApiError,
  parseEnvLines,
  parseImportText,
  exportProfiles,
  isDeepSeekUrl,
  fetchDeepSeekBalance,
};
