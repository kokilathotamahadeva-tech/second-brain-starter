const { execFile } = require("node:child_process");
const { access, mkdir, readFile, writeFile, mkdtemp, rm } = require("node:fs/promises");
const { isIP } = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");

const exec = promisify(execFile);
const REFRESH_INTERVAL = 5 * 60 * 1000;
const COMPACT_RANK_ROWS = 5;
const CHROME_TRACE_URL = "https://www.cloudflare.com/cdn-cgi/trace";
const CHROME_IP_URL = "https://api64.ipify.org";
const DEEPSEEK_PRICING_URL = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/";

// DeepSeek 参考官方价目（元 / 百万 Token，2026-12 核对，实际以官网为准）
const DEFAULT_DEEPSEEK_TARIFFS = [
  { name: "V4.1 Flash", peak: [0.04, 2, 8], offPeak: [0.02, 1, 4] },
  { name: "V4 Pro", peak: [0.30, 9, 27], offPeak: [0.15, 4.5, 13.5] },
];
const deepseekTiers = [
  { id: "peak", label: "高峰价" },
  { id: "offPeak", label: "谷价" },
];
const sources = [
  { id: "codex", name: "Codex", mode: "oauth" },
  { id: "antigravity", name: "Gemini", mode: "cli", context: "Antigravity" },
  { id: "deepseek", name: "DeepSeek", mode: "cli", context: "Harness / API" },
];
const clock = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const date = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
});
const countryName = new Intl.DisplayNames("zh-CN", { type: "region", fallback: "none" });
let countryFlags;
try {
  ({ flags: countryFlags } = require("./codexbar-country-flags.json"));
} catch {}

function cliBinaryNames() {
  return process.platform === "win32"
    ? ["codexbar-cli.exe"]
    : ["codexbar-cli", "codexbar"];
}

function isValidCliPath(executable) {
  if (typeof executable !== "string" || !path.isAbsolute(executable)) return false;
  const base = path.basename(executable).toLowerCase();
  return cliBinaryNames().includes(base);
}

function extractQuota(provider, row) {
  if (row?.provider !== provider || row.error || row.source === "offline") return null;
  const usage = row.usage;
  if (!usage) return null;
  if (provider === "deepseek") {
    if (row.source !== "harness") return null;
    const amount = usage.primary?.reset_description?.match(
      /^\s*([¥￥$]\s*-?\d[\d,]*(?:\.\d+)?)(?=\s*(?:$|\())/,
    )?.[1];
    return amount ? { amount, source: "harness" } : null;
  }
  const windows = ["primary", "secondary", "tertiary"].flatMap((slot) => {
    const window = usage[slot];
    if (!window || window.is_informational || !Number.isFinite(window.used_percent)) return [];
    if (provider === "antigravity" && !/gemini/i.test(usage[slot + "_label"] || "")) return [];
    const label = { 300: "5 小时", 10080: "本周" }[window.window_minutes];
    if (!label) return [];
    return [{
      label,
      left: Math.max(0, Math.min(100, 100 - window.used_percent)),
      reset: Number.isFinite(Date.parse(window.resets_at)) ? window.resets_at : null,
    }];
  });
  return windows.length ? { windows } : null;
}

function unavailable(row) {
  if (["needsAuthentication", "expiredSession", "browserSignInRequired"].includes(row?.errorKind))
    return "请检查本机登录";
  if (row?.errorKind === "timeout") return "查询超时";
  if (row?.source === "offline" || row?.errorKind === "localRuntimeOffline") return "额度来源暂不可用";
  return "暂时读不到额度";
}

async function configuredCli(configPath) {
  const raw = JSON.parse(await readFile(configPath, "utf8"));
  const executable = raw?.executable;
  if (!isValidCliPath(executable)) {
    throw Error("Invalid CodexBar executable");
  }
  await access(executable);
  return executable;
}

async function writeCodexBarConfig(configPath, executable) {
  if (!isValidCliPath(executable)) {
    throw Error("请选择名为 codexbar-cli.exe（或 macOS/Linux 下的 codexbar-cli）的可执行文件");
  }
  await access(executable);
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, JSON.stringify({ executable }, null, 2), "utf8");
  return executable;
}

async function detectCodexBarCli(pluginDir = "") {
  const candidates = [];
  const names = cliBinaryNames();
  if (pluginDir) {
    for (const n of names) {
      candidates.push(path.join(pluginDir, "bin", n));
      candidates.push(path.join(pluginDir, n));
    }
  }
  if (process.platform === "win32") {
    for (const root of [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
      if (!root) continue;
      candidates.push(path.join(root, "Programs", "CodexBar", "codexbar-cli.exe"));
      candidates.push(path.join(root, "CodexBar", "codexbar-cli.exe"));
      candidates.push(path.join(root, "ObsidianSecondBrain", "bin", "codexbar-cli.exe"));
    }
  } else {
    candidates.push("/usr/local/bin/codexbar-cli", "/opt/homebrew/bin/codexbar-cli", path.join(os.homedir(), ".local", "bin", "codexbar-cli"));
  }
  const pathDirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const n of names) candidates.push(path.join(dir, n));
  }
  const seen = new Set();
  const found = [];
  for (const p of candidates) {
    const key = process.platform === "win32" ? p.toLowerCase() : p;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      await access(p);
      found.push(p);
    } catch {}
  }
  return found;
}

async function readProvider(executable, provider, signal) {
  try {
    const { stdout } = await exec(executable, [
      "usage", "--provider", provider.id, "--source", provider.mode, "--json", "--no-color",
    ], {
      cwd: path.dirname(executable),
      encoding: "utf8",
      maxBuffer: 256 * 1024,
      timeout: 45_000,
      windowsHide: true,
      signal,
    });
    const rows = JSON.parse(stdout.trim());
    const row = Array.isArray(rows) ? rows.find((item) => item?.provider === provider.id) : rows;
    const data = extractQuota(provider.id, row);
    return data ? { data, at: Date.now(), problem: null } : { problem: unavailable(row) };
  } catch (error) {
    if (error.code === "ENOENT") return { problem: "找不到 CodexBar" };
    return { problem: error.killed ? "查询超时" : "暂时读不到额度" };
  }
}

async function testCodexBarCli(executable) {
  if (!isValidCliPath(executable)) throw Error("无效的 CodexBar CLI 路径");
  await access(executable);
  const results = [];
  for (const provider of sources) {
    const r = await readProvider(executable, provider);
    results.push({
      id: provider.id,
      name: provider.name,
      ok: Boolean(r.data),
      detail: r.data ? (r.data.amount || `${r.data.windows?.length || 0} 个额度窗口`) : r.problem,
    });
  }
  return results;
}

async function findChrome() {
  const candidates = [];
  if (process.platform === "win32") {
    for (const root of [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
      if (!root) continue;
      candidates.push(path.join(root, "Google", "Chrome", "Application", "chrome.exe"));
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      path.join(os.homedir(), "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
    );
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser");
  }
  for (const executable of candidates) {
    try {
      await access(executable);
      return executable;
    } catch {}
  }
  return null;
}

function extractChromeIp(text) {
  const trimmed = String(text || "");
  const pre = trimmed.match(/<pre(?:\s[^>]*)?>\s*([0-9a-f:.]+)\s*<\/pre>/i)?.[1];
  const raw = pre || trimmed.trim();
  return raw && isIP(raw) ? raw : null;
}

function extractChromeLocation(text) {
  const content = String(text || "").match(/<pre(?:\s[^>]*)?>([^<]*)<\/pre>/i)?.[1] ?? String(text || "");
  const ip = content.match(/^ip=([0-9a-f:.]+)\r?$/im)?.[1];
  if (!ip || !isIP(ip)) return null;
  const code = content.match(/^loc=([A-Z]{2})\r?$/m)?.[1];
  const country = code && code !== "XX" && code !== "ZZ" ? countryName.of(code) : null;
  return { ip, country: country ?? null, countryCode: country ? code : null };
}

async function readChromeIp(signal, options = {}) {
  if (options.showChromeIp === false) return { hidden: true, problem: null };
  let profile;
  let chromeProblem = null;
  try {
    const chrome = await findChrome();
    if (chrome) {
      profile = await mkdtemp(path.join(os.tmpdir(), "second-brain-chrome-ip-"));
      const args = [
        "--headless", "--no-first-run", "--no-default-browser-check",
        "--disable-background-networking", "--disable-extensions",
        "--user-data-dir=" + profile, "--dump-dom",
      ];
      const execOptions = {
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
        timeout: 15_000,
        windowsHide: true,
        signal,
      };
      const trace = await exec(chrome, [...args, CHROME_TRACE_URL], execOptions).catch(() => null);
      const location = trace && extractChromeLocation(trace.stdout);
      if (location) return { ...location, via: "Chrome", at: Date.now(), problem: null };
      const { stdout } = await exec(chrome, [...args, CHROME_IP_URL], execOptions).catch(() => ({ stdout: "" }));
      const ip = extractChromeIp(stdout);
      if (ip) return { ip, country: null, countryCode: null, via: "Chrome", at: Date.now(), problem: null };
      chromeProblem = "Chrome 查询失败";
    } else {
      chromeProblem = "未检测到 Chrome";
    }
  } catch (error) {
    chromeProblem = error.killed ? "Chrome 查询超时" : "Chrome 查询失败";
  } finally {
    if (profile) {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
  }
  if (options.ipFallbackFetch !== false && typeof options.fetchText === "function") {
    try {
      const traceText = await options.fetchText(CHROME_TRACE_URL);
      const location = extractChromeLocation(traceText);
      if (location) return { ...location, via: "直连/系统代理", at: Date.now(), problem: null };
    } catch {}
    try {
      const ipText = await options.fetchText(CHROME_IP_URL);
      const ip = extractChromeIp(ipText);
      if (ip) return { ip, country: null, countryCode: null, via: "直连/系统代理", at: Date.now(), problem: null };
    } catch {}
  }
  return { problem: chromeProblem || "暂时读不到 IP" };
}

function createQuotaMonitor(configPath, options = {}) {
  const listeners = new Set();
  const state = { pending: false, cliConfigured: false, rows: {} };
  let lastAttempt = -Infinity;
  let inFlight;
  let controller;
  let disposed = false;
  const publish = () => {
    if (!disposed) for (const listener of listeners) listener(state);
  };
  const record = (id, result) => {
    if (!disposed) {
      state.rows[id] = { ...state.rows[id], ...result };
      publish();
    }
  };
  const getOpts = () => (typeof options.getOptions === "function" ? options.getOptions() : options) || {};

  function refresh(force = false) {
    if (disposed) return;
    if (inFlight) return inFlight;
    if (!force && Date.now() - lastAttempt < REFRESH_INTERVAL) return;
    lastAttempt = Date.now();
    controller = new AbortController();
    const signal = controller.signal;
    const opts = getOpts();
    state.pending = true;

    const quotas = configuredCli(configPath).then(
      async (executable) => {
        state.cliConfigured = true;
        await Promise.all(sources.map(async (provider) => {
          const res = await readProvider(executable, provider, signal);
          if (provider.id === "deepseek" && !res.data && opts.deepseekBalanceEnabled !== false && typeof opts.getDeepSeekBalance === "function") {
            try {
              const apiBal = await opts.getDeepSeekBalance();
              if (apiBal?.amount) {
                record("deepseek", { data: apiBal, at: Date.now(), problem: null });
                return;
              }
            } catch (e) {
              record("deepseek", { problem: "API 余额读取失败：" + (e.message || e) });
              return;
            }
          }
          record(provider.id, res);
        }));
      },
      async () => {
        state.cliConfigured = false;
        record("codex", { data: null, problem: "未配置 CodexBar CLI" });
        record("antigravity", { data: null, problem: "未配置 CodexBar CLI" });
        if (opts.deepseekBalanceEnabled !== false && typeof opts.getDeepSeekBalance === "function") {
          try {
            const apiBal = await opts.getDeepSeekBalance();
            if (apiBal?.amount) {
              record("deepseek", { data: apiBal, at: Date.now(), problem: null });
              return;
            }
          } catch (e) {
            record("deepseek", { data: null, problem: "API 余额读取失败：" + (e.message || e) });
            return;
          }
        }
        record("deepseek", { data: null, problem: "填入 DeepSeek Key 或配置 CodexBar CLI" });
      },
    );

    const chromeIp = readChromeIp(signal, opts).then((result) => {
      record("chromeIp", result);
    });

    inFlight = Promise.all([quotas, chromeIp]).finally(() => {
      inFlight = undefined;
      controller = undefined;
      state.pending = false;
      publish();
    });
    publish();
    return inFlight;
  }

  return {
    refresh,
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    dispose() {
      disposed = true;
      listeners.clear();
      controller?.abort();
    },
  };
}

function renderDeepSeekPricing(panel, tariffs = DEFAULT_DEEPSEEK_TARIFFS) {
  const list = Array.isArray(tariffs) && tariffs.length ? tariffs : DEFAULT_DEEPSEEK_TARIFFS;
  const pricing = panel.createDiv({ cls: "sb-deepseek-pricing" });
  const header = pricing.createDiv({ cls: "sb-deepseek-pricing-head" });
  header.createEl("small", { text: "参考价格 · 元 / 百万 Token" });
  header.createEl("a", {
    text: "官方价目",
    attr: { href: DEEPSEEK_PRICING_URL, target: "_blank", rel: "noopener noreferrer" },
  });
  const table = pricing.createDiv({ cls: "sb-deepseek-price-scroll" }).createEl("table", {
    cls: "sb-deepseek-price-table",
    attr: { "aria-label": "DeepSeek 参考峰谷定价，单位为元每百万 Token" },
  });
  const columns = table.createEl("thead").createEl("tr");
  for (const [name, meaning] of [
    ["模型"], ["时段"], ["缓存命中", "输入缓存命中"], ["缓存未命中", "输入缓存未命中"], ["输出"],
  ]) {
    columns.createEl("th", {
      text: name,
      attr: meaning ? { scope: "col", "aria-label": meaning, title: meaning } : { scope: "col" },
    });
  }
  for (const model of list) {
    const group = table.createEl("tbody");
    for (const [index, tier] of deepseekTiers.entries()) {
      const row = group.createEl("tr", { cls: "sb-tariff-" + tier.id });
      if (index === 0) {
        row.createEl("th", {
          cls: "sb-tariff-model", text: model.name,
          attr: { rowspan: String(deepseekTiers.length), scope: "rowgroup" },
        });
      }
      row.createEl("th", { text: tier.label, attr: { scope: "row" } });
      for (const rate of model[tier.id]) row.createEl("td", { text: String(rate) });
    }
  }
  const schedule = pricing.createDiv({ cls: "sb-deepseek-schedule" });
  schedule.createDiv({
    cls: "sb-tariff-peak",
    text: "高峰 · 北京时间周一至周五 09:00–12:00、14:00–18:00（节假日除外）",
  });
  schedule.createDiv({ cls: "sb-tariff-offPeak", text: "谷价 · 其余时间，含周末和法定节假日" });
  pricing.createEl("small", {
    cls: "sb-deepseek-other-rate",
    text: "参考价以 DeepSeek 官网最新公布为准",
  });
}

function fitRankingToQuota(list, quota, toggle, expanded) {
  const card = list.parentElement;
  const header = list.previousElementSibling;
  const status = list.nextElementSibling;
  const rows = Array.from(list.children);
  const view = list.ownerDocument.defaultView;

  function fit() {
    const quotaHeight = quota.getBoundingClientRect().height;
    const sideBySide = quotaHeight > 0 && quota.offsetTop === card.offsetTop;
    let count = Math.min(COMPACT_RANK_ROWS, rows.length);
    if (sideBySide) {
      const style = view.getComputedStyle(card);
      const afterList = parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth)
        + (status?.getBoundingClientRect().height ?? 0);
      const bottom = card.getBoundingClientRect().top + quotaHeight - afterList;
      if (expanded) {
        const space = Math.max(0, bottom - list.getBoundingClientRect().top);
        list.style.setProperty("--sb-rank-available", space + "px");
        return;
      }
      for (const row of rows) row.hidden = false;
      while (count < rows.length && rows[count].getBoundingClientRect().bottom <= bottom + 0.5) {
        count += 1;
      }
    } else if (expanded) {
      list.style.removeProperty("--sb-rank-available");
      return;
    }
    for (const [index, row] of rows.entries()) row.hidden = index >= count;
    toggle.hidden = count === rows.length;
  }

  fit();
  const observer = new view.ResizeObserver(fit);
  observer.observe(quota, { box: "border-box" });
  observer.observe(header, { box: "border-box" });
  if (rows[0]) observer.observe(rows[0], { box: "border-box" });
  if (status) observer.observe(status, { box: "border-box" });
  return () => observer.disconnect();
}

function renderQuotaCard(body, status, refreshButton, state, uiHooks = {}) {
  refreshButton.disabled = state.pending;
  const latest = Math.max(0, ...Object.values(state.rows).map((row) => row?.at ?? 0));
  const displayDate = latest ? date.format(latest) + " " + clock.format(latest) : "";
  status.setText(state.pending ? "正在刷新" : latest ? "更新 " + displayDate : "");
  body.empty();
  for (const provider of sources) {
    const entry = state.rows[provider.id];
    const panel = body.createDiv({ cls: "sb-quota-provider sb-quota-" + provider.id });
    const head = panel.createDiv({ cls: "sb-quota-provider-head" });
    head.createEl("strong", { text: provider.name });
    const ctx = provider.id === "deepseek"
      ? (entry?.data?.source === "deepseek-api" ? "官方 API" : entry?.data?.source === "harness" ? "Harness" : provider.context)
      : provider.context;
    if (ctx) head.createEl("small", { text: ctx });
    if (!entry?.data || entry.problem) {
      const text = entry?.problem || "正在读取…";
      const msg = panel.createEl("small", {
        cls: "sb-quota-message",
        text: entry?.data ? "上次结果 · " + text : text,
        attr: entry?.at ? { title: new Date(entry.at).toLocaleString("zh-CN") } : {},
      });
      if (!entry?.data && /未配置/.test(text) && typeof uiHooks.onConfigure === "function") {
        const cfg = msg.createEl("button", { text: "去配置", cls: "sb-inline-link-btn" });
        cfg.onclick = () => uiHooks.onConfigure();
      }
    }
    if (entry?.data?.amount) {
      const balance = panel.createDiv({ cls: "sb-quota-balance" });
      balance.createSpan({ text: "余额" });
      const titleParts = [];
      if (entry.data.toppedUp !== undefined) titleParts.push("充值 " + entry.data.toppedUp);
      if (entry.data.granted !== undefined) titleParts.push("赠金 " + entry.data.granted);
      balance.createEl("b", {
        text: entry.data.amount,
        attr: titleParts.length ? { title: titleParts.join(" · ") } : {},
      });
    }
    if (provider.id === "deepseek") renderDeepSeekPricing(panel, uiHooks.tariffs);
    for (const window of entry?.data?.windows ?? []) {
      const metric = panel.createDiv({ cls: "sb-quota-metric" });
      const line = metric.createDiv({ cls: "sb-quota-line" });
      line.createSpan({ text: window.label });
      line.createEl("b", { text: "剩余 " + Math.round(window.left) + "%" });
      metric.createEl("progress", {
        attr: {
          value: window.left,
          max: 100,
          "aria-label": provider.name + " " + window.label + "剩余额度",
        },
      });
      if (window.reset) {
        const reset = new Date(window.reset);
        const day = reset.toDateString() === new Date().toDateString() ? "今天" : date.format(reset);
        metric.createEl("small", {
          cls: "sb-quota-reset",
          text: day + " " + clock.format(reset) + " 重置",
        });
      }
    }
  }
  const ipEntry = state.rows.chromeIp;
  if (!ipEntry?.hidden) {
    const panel = body.createDiv({ cls: "sb-quota-provider sb-quota-chrome-ip" });
    const head = panel.createDiv({ cls: "sb-quota-provider-head" });
    head.createEl("strong", { text: "当前公网 IP" });
    head.createEl("small", { text: ipEntry?.via || "Chrome" });
    if (ipEntry?.ip) {
      const details = panel.createDiv({ cls: "sb-quota-ip-details" });
      details.createEl("b", {
        cls: "sb-quota-ip-value",
        text: ipEntry.ip,
        attr: { title: (ipEntry.via || "网络") + " 查询于 " + new Date(ipEntry.at).toLocaleString("zh-CN") },
      });
      const country = details.createSpan({
        cls: "sb-quota-ip-country",
        attr: { title: "公网 IP 归属国家或地区" },
      });
      const flag = countryFlags?.[ipEntry.countryCode];
      if (ipEntry.country && flag) {
        country.createEl("img", {
          cls: "sb-quota-ip-flag",
          attr: { src: "data:image/png;base64," + flag, alt: "旗帜" },
        });
      }
      country.createSpan({ text: ipEntry.country ?? "地区未知" });
    }
    if (!ipEntry?.ip || ipEntry.problem) {
      panel.createEl("small", {
        cls: "sb-quota-message",
        text: ipEntry?.ip ? "上次结果 · " + ipEntry.problem : ipEntry?.problem || "正在读取…",
      });
    }
  }
}

module.exports = {
  COMPACT_RANK_ROWS,
  DEFAULT_DEEPSEEK_TARIFFS,
  createQuotaMonitor,
  detectCodexBarCli,
  extractChromeIp,
  extractChromeLocation,
  extractQuota,
  fitRankingToQuota,
  isValidCliPath,
  renderQuotaCard,
  testCodexBarCli,
  writeCodexBarConfig,
};
