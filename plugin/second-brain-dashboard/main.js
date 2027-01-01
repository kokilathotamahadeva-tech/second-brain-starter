const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const zlib = require("node:zlib");
const localDay = (d) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n, i) => (i ? String(n).padStart(2, "0") : n))
    .join("-");
function week(d = new Date()) {
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
  mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => {
    const n = new Date(mon);
    n.setDate(n.getDate() + i);
    return localDay(n);
  });
  const th = new Date(mon);
  th.setDate(th.getDate() + 3);
  const year = th.getFullYear(),
    number =
      1 +
      Math.floor(
        (Date.UTC(year, th.getMonth(), th.getDate()) - Date.UTC(year, 0, 1)) /
          604800000,
      );
  const key = year + "-W" + String(number).padStart(2, "0");
  return { days, key, file: "计划/" + year + "/" + key + " 周计划.md" };
}
const fileTemplate = (w) =>
  "# " +
  w.key +
  " 周计划\n\n" +
  w.days[0] +
  " 至 " +
  w.days[6] +
  "\n\n## 本周目标\n\n## 每日安排\n\n" +
  w.days.map((d) => "### " + d + "\n").join("\n") +
  "\n## 与 AI 商讨\n\n## 计划变更\n";
function section(s, h) {
  const lines = s.split("\n"),
    level = h.match(/^#+/)[0].length,
    start = lines.findIndex((x) => x.trim() === h);
  if (start < 0) throw Error("笔记中缺少标题 " + h);
  let end = start + 1;
  while (
    end < lines.length &&
    !new RegExp("^#{1," + level + "}\\s").test(lines[end])
  )
    end++;
  return { lines, start, end };
}
function changeSection(s, h, fn) {
  const { lines, start, end } = section(s, h);
  lines.splice(
    start + 1,
    end - start - 1,
    "",
    ...fn(lines.slice(start + 1, end))
      .join("\n")
      .trimEnd()
      .split("\n")
      .filter((x, i, a) => x || i || a.length > 1),
    "",
  );
  return lines.join("\n");
}
function taskRows(s, h) {
  return section(s, h)
    .lines.slice(section(s, h).start + 1, section(s, h).end)
    .map((l) => l.match(/^- \[([ xX])\] (.+)$/))
    .filter(Boolean)
    .map((m) => ({ done: m[1] !== " ", text: m[2] }));
}
function addTask(s, h, t) {
  t = t.trim().replace(/\s+/g, " ");
  if (!t || taskRows(s, h).some((x) => x.text === t)) return s;
  return changeSection(s, h, (ls) => [
    ...ls.filter((l, i) => l || i < ls.length - 1),
    "- [ ] " + t,
  ]);
}
function taskRowsDetailed(s, h) {
  let range;
  try {
    range = section(s, h);
  } catch {
    return [];
  }
  const { lines, start, end } = range,
    out = [];
  let cur = null;
  for (let i = start + 1; i < end; i++) {
    const line = lines[i],
      m = line.match(/^- \[([ xX])\] (.+)$/);
    if (m) {
      cur = { done: m[1] !== " ", text: m[2], detail: "" };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (!line.trim()) {
      cur = null;
      continue;
    }
    if (/^\s{2,}\S/.test(line)) {
      const d = line.trim().replace(/^[-*+]\s*/, "").trim();
      if (d) cur.detail = cur.detail ? cur.detail + " · " + d : d;
      continue;
    }
    cur = null;
  }
  return out;
}
function addPlanTask(s, h, x) {
  const detail = [
    x.note,
    x.minutes ? "预计 " + x.minutes + " 分钟" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return changeSection(s, h, (ls) => {
    const line = "- [ ] " + x.task;
    if (ls.some((l) => l.trim() === line)) return ls;
    const body = [...ls];
    while (body.length && !body[body.length - 1].trim()) body.pop();
    body.push(line);
    if (detail) body.push("  - " + detail);
    return body;
  });
}
function archivedPlanDetails(note) {
  const clean = String(note || "").replace(/^>\s?/gm, ""),
    map = new Map(),
    re = /~~~plan\s*\n([\s\S]*?)\n~~~|\x60{3}(?:plan|json)\s*\n([\s\S]*?)\n\x60{3}/gi;
  let m;
  while ((m = re.exec(clean))) {
    try {
      const arr = JSON.parse(m[1] || m[2]);
      if (!Array.isArray(arr)) continue;
      for (const x of arr) {
        if (!x || typeof x.task !== "string") continue;
        const detail = [
          x.note,
          x.minutes ? "预计 " + x.minutes + " 分钟" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        if (detail) map.set(x.task.trim(), detail);
      }
    } catch {}
  }
  return map;
}
function proposal(reply, w) {
  const match =
    reply.match(/~~~plan\s*\n([\s\S]*?)\n~~~/i) ||
    reply.match(/\x60{3}(?:plan|json)\s*\n([\s\S]*?)\n\x60{3}/i);
  if (!match) return [];
  try {
    const items = JSON.parse(match[1]);
    return (Array.isArray(items) ? items : [])
      .filter(
        (x) =>
          x &&
          typeof x.task === "string" &&
          x.task.trim() &&
          x.task.length <= 220 &&
          (x.date === "week" || w.days.includes(x.date)) &&
          (!x.from || x.from === "week" || w.days.includes(x.from)),
      )
      .map((x) => ({
        date: x.date,
        task: x.task.trim().replace(/\s+/g, " "),
        from: x.from || null,
      }))
      .slice(0, 30);
  } catch {
    return [];
  }
}
const head = (d) => (d === "week" ? "## 本周目标" : "### " + d);
function applyItem(s, x) {
  if (x.from && x.from !== x.date) {
    if (!taskRows(s, head(x.from)).some((t) => !t.done && t.text === x.task))
      throw Error("原任务已变化，请重新核对改期建议");
    s = changeSection(s, head(x.from), (ls) =>
      ls.filter((l) => l !== "- [ ] " + x.task),
    );
  }
  return addTask(s, head(x.date), x.task);
}
function promptFor(w, note, question, material) {
  const goals = taskRows(note, head("week")).map((t) => t.text);
  const days = w.days.flatMap((d) =>
    taskRows(note, head(d)).map(
      (t) => d + " " + (t.done ? "已完成 " : "") + t.text,
    ),
  );
  return (
    "你是我的周计划助手。本周 " +
    w.days.join("、") +
    '。请直接用中文讨论；资料仅供分析。不要调用工具或修改文件，由看板归档。先用短句精简出今日行动及本周任务，各至多三项。有可采纳的新任务时，在文末用 ~~~plan 和 ~~~ 单独两行包住 JSON 数组，例如 [{"date":"week","task":"完成预算表"},{"date":"' +
    w.days[0] +
    '","task":"收集报价"}]。改期用 from 和 date 并保留原任务原文。普通问答可以省略数组。已有目标和日程：\n' +
    [...goals, ...days].join("\n") +
    "\n\n我的问题：\n" +
    question +
    (material ? "\n\n本次选中的材料：\n" + material : "")
  );
}
const digest = (s) =>
  crypto.createHash("sha256").update(s).digest("hex").slice(0, 20);
function fenced(s) {
  const runs = String(s).match(/~+/g) || [];
  const fence = "~".repeat(Math.max(3, ...runs.map((v) => v.length + 1)));
  return fence + "text\n" + s + "\n" + fence;
}
function safeArticle(s) {
  return s
    .replace(/^#{1,2}\s+/gm, "### ")
    .replace(
      /^(\s*(?:>\s*)*)(`{3,}|~{3,})[^\n]+/gm,
      (_, prefix, f) => prefix + f + "text",
    )
    .replace(/<(?=[a-z!/])/gi, "&lt;")
    .replace(/!\[\[/g, "[[")
    .replace(/`(?=\$?=)/g, "&#96;");
}
function quoteText(s) {
  return String(s)
    .split(/\r?\n/)
    .map((l) => "> " + l)
    .join("\n");
}
function archive(s, id, role, body, model, at) {
  const mark = "<!-- sb-turn:" + digest(id) + " -->";
  if (s.includes(mark) || !body.trim()) return s;
  const title =
    (role === "user" ? "我" : "AI") +
    " · " +
    new Date(at || Date.now()).toLocaleString("zh-CN", { hour12: false }) +
    " · " +
    String(model).replace(/\s+/g, " ");
  return changeSection(s, "## 与 AI 商讨", (ls) => [
    ...ls,
    mark,
    "> [!quote]- " + title,
    quoteText(fenced(body)),
    "",
  ]);
}
function liveText(m) {
  if (m.role === "user") return m.displayContent || m.content || "";
  return (
    (m.contentBlocks || [])
      .filter((b) => b.type === "text" && typeof b.content === "string")
      .map((b) => b.content)
      .join("\n\n") ||
    m.content ||
    ""
  );
}
async function writeAtomic(dest, data) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = dest + "." + crypto.randomUUID() + ".tmp";
  try {
    await fs.writeFile(tmp, JSON.stringify(data), "utf8");
    await fs.rename(tmp, dest);
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
}
const boardPath = "第二大脑.md",
  guidePath = "第二大脑使用指南.md",
  topicPath = "学习/当前主题.md",
  inboxPath = "随手记/收件箱.md";

const AA = "https://artificialanalysis.ai";
function doc(html) {
  return new DOMParser().parseFromString(html, "text/html");
}
function parseRanking(html) {
  const page = doc(html),
    table = [...page.querySelectorAll("table")].find((t) =>
      t.textContent.includes("Intelligence Index"),
    );
  if (!table) throw Error("评测表结构已变化");
  const rows = [],
    seen = new Set();
  for (const tr of table.rows) {
    const cell = tr.cells[0],
      link = cell && tr.querySelector('a[href^="/models/"]');
    const btn = cell?.querySelector("button"),
      num = tr.cells[1]?.textContent.trim();
    if (!link || !btn || !num || !/^\d+(\.\d+)?$/.test(num)) continue;
    const url = new URL(link.getAttribute("href"), AA),
      slug = url.pathname.split("/")[2];
    if (seen.has(slug)) continue;
    const name = [...btn.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .filter(Boolean)
      .join(" ");
    if (!name) continue;
    rows.push({
      slug,
      name,
      config: btn.querySelector("span")?.textContent.trim() || "",
      org: btn.querySelector("img")?.alt || "",
      score: Number(num),
      url: url.href,
    });
    seen.add(slug);
    if (rows.length === 20) break;
  }
  if (rows.length < 10) throw Error("榜单不足十项，保留上次结果");
  return rows;
}
const gh = "https://api.github.com";
const safeUrl = (s) => {
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
};
function deadline(p, ms) {
  let timer;
  return Promise.race([
    p,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("网络请求超时")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
async function web(url) {
  if (!safeUrl(url)) throw Error("地址须为 HTTPS");
  const r = await deadline(
    requestUrl({
      url,
      headers: { Accept: "*/*", "User-Agent": "Obsidian-SecondBrain/1.0" },
    }),
    18000,
  );
  return r.text;
}
async function json(url) {
  return JSON.parse(await web(url));
}
function vidLinks(text) {
  return [
    ...new Set(
      (
        text.match(
          /https:\/\/(?:www\.|youtu\.be\/|youtube\.com\/|bilibili\.com\/)[^\s<>)"\]]+/gi,
        ) || []
      ).filter((u) =>
        /https:\/\/(?:(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|bilibili\.com\/video\/BV)|youtu\.be\/)/i.test(
          u,
        ),
      ),
    ),
  ].slice(0, 5);
}
function keyTerms(name) {
  return name
    .toLowerCase()
    .split("/")
    .pop()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
}
function relevant(title, repo) {
  const q = keyTerms(repo);
  return (
    q.length >= 3 &&
    title
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
      .includes(q)
  );
}
async function videosFor(repo, body, releaseTime, ytKey) {
  const links = vidLinks(body),
    out = [];
  for (const u of links) {
    if (u.includes("bilibili.com"))
      out.push({ url: u, title: "发布说明附带的 B 站视频", lang: "unknown" });
    else {
      try {
        const info = await json(
          "https://www.youtube.com/oembed?format=json&url=" +
            encodeURIComponent(u),
        );
        out.push({
          url: u,
          title: info.title,
          lang: /[\u4e00-\u9fff]/.test(info.title) ? "zh" : "other",
        });
      } catch {
        out.push({ url: u, title: "发布说明附带的视频", lang: "unknown" });
      }
    }
  }
  const q = encodeURIComponent(repo.split("/")[1]);
  const min = Date.parse(releaseTime) - 14 * 86400000;
  const clean = (s) => doc(s).body.textContent.trim();
  try {
    const r = await json(
      "https://api.bilibili.com/x/web-interface/search/type?search_type=video&order=pubdate&keyword=" +
        q,
    );
    for (const v of (r.data?.result || []).slice(0, 8)) {
      const t = clean(v.title);
      if (
        !/^BV[\w]+$/.test(v.bvid) ||
        !relevant(t, repo) ||
        v.pubdate * 1000 < min ||
        !/[\u4e00-\u9fff]/.test(t)
      )
        continue;
      out.push({
        url: "https://www.bilibili.com/video/" + v.bvid,
        title: t,
        lang: "zh",
        time: new Date(v.pubdate * 1000).toISOString(),
        scope: "近期项目讲解",
      });
      break;
    }
  } catch {
    /* Public search can be unavailable. Release links remain useful. */
  }
  if (ytKey && !out.some((v) => v.lang === "zh")) {
    try {
      const r = await json(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=date&relevanceLanguage=zh&maxResults=5&publishedAfter=" +
          encodeURIComponent(new Date(min).toISOString()) +
          "&q=" +
          q +
          "&key=" +
          encodeURIComponent(ytKey),
      );
      for (const a of r.items || []) {
        if (
          !/^[\w-]{11}$/.test(a.id?.videoId) ||
          !relevant(a.snippet.title, repo)
        )
          continue;
        out.push({
          url: "https://www.youtube.com/watch?v=" + a.id.videoId,
          title: clean(a.snippet.title),
          lang: /[\u4e00-\u9fff]/.test(a.snippet.title) ? "zh" : "other",
          scope: "近期项目讲解",
          time: a.snippet.publishedAt,
        });
      }
    } catch {
      /* No search result is preferable to an invented match. */
    }
  }
  return (
    out.sort(
      (a, b) =>
        Number(b.lang === "zh") - Number(a.lang === "zh") ||
        String(b.time || "").localeCompare(String(a.time || "")),
    )[0] || null
  );
}
async function getFeed(settings) {
  const watched = settings.watch
      .split(/[\s,，]+/)
      .filter((x) => /^[\w.-]+\/[\w.-]+$/.test(x))
      .slice(0, 8),
    since = localDay(new Date(Date.now() - 14 * 86400000));
  const settled = await Promise.allSettled(
    watched.map(async (repo) => {
      const releases = await json(
        gh + "/repos/" + repo + "/releases?per_page=5",
      );
      const a = releases.find((r) => !r.draft && !r.prerelease);
      if (!a) return null;
      return {
        repo,
        tag:
          (a.tag_name === "stable" && a.body?.match(/\d+\.\d+\.\d+/)?.[0]) ||
          a.tag_name,
        time: a.published_at,
        repoUrl: "https://github.com/" + repo,
        url: a.html_url,
        body: a.body || "",
        kind: "版本发布",
      };
    }),
  );
  const items = settled
    .filter((x) => x.status === "fulfilled" && x.value)
    .map((x) => x.value);
  let failed = settled.filter((x) => x.status === "rejected").length;
  try {
    const q =
      "topic:" +
      settings.topic.replace(/[^a-z0-9-]/gi, "") +
      " archived:false created:>=" +
      since +
      " stars:>=10";
    const r = await json(
      gh +
        "/search/repositories?sort=stars&order=desc&per_page=4&q=" +
        encodeURIComponent(q),
    );
    for (const x of r.items || [])
      if (!items.some((i) => i.repo === x.full_name))
        items.push({
          repo: x.full_name,
          time: x.created_at,
          tag: "",
          repoUrl: x.html_url,
          url: x.html_url,
          body: x.description || "",
          kind: "新项目",
        });
  } catch {
    failed++;
  }
  if (!items.length && failed) throw Error("GitHub 数据暂不可用，请稍后刷新");
  const sorted = items.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 8);
  const yt = process.env.SB_YOUTUBE_KEY || "";
  await Promise.all(
    sorted.map(async (x) => {
      x.video = await videosFor(x.repo, x.body, x.time, yt);
      x.summary = x.body
        .split(/\r?\n/)
        .map((l) => l.replace(/^\s*[#*>\s-]+/, "").trim())
        .filter(
          (l) =>
            l &&
            !/^(https?:|<!--|what.s changed|full changelog|changelog|release notes|!\[|<)/i.test(
              l,
            ),
        )
        .slice(0, 2)
        .join(" · ")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .slice(0, 240);
      const excerpt = x.summary;
      if (!/[\u4e00-\u9fff]/.test(x.summary)) {
        const categories = [
          [/workflow|orchestrat/i, "工作流编排"],
          [/agent/i, "智能体应用"],
          [/retriev|\bRAG\b/i, "知识检索"],
          [/model|LLM/i, "模型应用"],
        ];
        const area =
          categories.find(([r]) => r.test(x.repo + " " + x.body))?.[1] ||
          "AI 应用";
        x.summary =
          x.kind === "新项目"
            ? "新公开的" + area + "项目，点击仓库查看用途与示例。"
            : x.repo + " 发布 " + x.tag + "，可在发布说明中查看变更明细。";
        const topics = [
          [/opentelemetry/i, "OpenTelemetry 追踪"],
          [/Langfuse/i, "Langfuse 集成"],
          [/malware/i, "恶意文件扫描"],
          [/deploy/i, "部署"],
          [/multi-agent/i, "多智能体协作"],
          [/computer use/i, "桌面操作"],
          [/MCP/i, "MCP 工具"],
          [/token quota/i, "模型用量"],
          [/workflow/i, "工作流"],
          [/retrieval/i, "检索"],
        ];
        const matched = topics
          .filter(([r]) => r.test(x.body))
          .slice(0, 3)
          .map(([, t]) => t);
        if (matched.length)
          x.summary =
            x.repo +
            (x.tag ? " 发布 " + x.tag : "") +
            "，涉及" +
            matched.join("、") +
            "。";
        if (!matched.length && excerpt) x.excerpt = excerpt;
      }
      x.body = x.body.slice(0, 6000);
    }),
  );
  return { items: sorted, failed, at: new Date().toISOString() };
}
async function webJson(url, headers = {}) {
  if (!safeUrl(url)) throw Error("地址须为 HTTPS");
  const r = await deadline(
    requestUrl({
      url,
      headers: {
        Accept: "application/json, text/plain, */*",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        ...headers,
      },
    }),
    18000,
  );
  return JSON.parse(r.text);
}
let BILI_COOKIE = "";
async function biliCookie() {
  if (BILI_COOKIE) return BILI_COOKIE;
  try {
    const r = await deadline(
      requestUrl({
        url: "https://www.bilibili.com/",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        },
        throw: false,
      }),
      18000,
    );
    const h = r.headers || {},
      raw = Array.isArray(h["set-cookie"])
        ? h["set-cookie"].join("; ")
        : String(h["set-cookie"] || ""),
      m = raw.match(/buvid3=([^;]+)/);
    if (m) BILI_COOKIE = "buvid3=" + m[1];
  } catch {}
  return BILI_COOKIE;
}
const VIDEO_TOPIC =
  /AI|人工智能|大模型|智能体|Agent|LLM|GPT|DeepSeek|AIGC|Sora|豆包|Kimi|Claude|机器人|智能应用/i;
const VIDEO_EXCLUDE =
  /教程|课程|全集|零基础|入门到|就业|简历|直播回放|漫剧|动漫|游戏|鬼畜|搞笑|沙雕|短剧|小说|选股|财经|股票|行情|基金|整活|率土|大战|充值|接单|广告|带货|福利|精讲|全套|白嫖|付费|安装到实战|盈信|交易|利物浦|卡包|获客|变现|黄片|成人|色情|擦边|开箱|装机|人体工学|理疗|追腰/;
const fmtCount = (n) => {
  n = Number(n) || 0;
  if (n >= 100000000) return (n / 100000000).toFixed(1) + "亿";
  if (n >= 10000) return (n / 10000).toFixed(1) + "万";
  return String(n);
};
const INSP_STEPS = [
  "解析链接",
  "读取视频信息",
  "检索关联笔记",
  "调用 AI 总结",
  "生成灵感笔记",
  "写入随手记",
];
const PLAN_STEPS = [
  "读取文档",
  "整理材料",
  "检索本周任务",
  "调用 AI 排计划",
  "生成任务清单",
  "更新本周任务",
];
const taskClock = (text) => {
  const m = String(text || "").match(
    /(\d{1,2})[:：](\d{2})\s*(?:[-–—~至到]\s*(\d{1,2})[:：](\d{2}))?/,
  );
  if (!m) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return m[3]
    ? pad(m[1]) + ":" + m[2] + "–" + pad(m[3]) + ":" + m[4]
    : pad(m[1]) + ":" + m[2];
};
const cleanVideoText = (s) => {
  try {
    return doc(String(s)).body.textContent.replace(/\s+/g, " ").trim();
  } catch {
    return String(s || "").replace(/<[^>]+>/g, "").trim();
  }
};
async function bilibiliVideos(keyword, order = "totalrank") {
  const q = encodeURIComponent(keyword),
    cookie = await biliCookie();
  const r = await webJson(
    "https://api.bilibili.com/x/web-interface/search/type?search_type=video&order=" +
      order +
      "&keyword=" +
      q +
      "&page=1&page_size=20",
    {
      Referer: "https://www.bilibili.com/",
      ...(cookie ? { Cookie: cookie } : {}),
    },
  );
  if (r.code !== 0) throw Error("B 站搜索返回 " + (r.message || r.code));
  const cutoff = Date.now() - 120 * 86400000,
    out = [];
  for (const v of r.data?.result || []) {
    const title = cleanVideoText(v.title);
    if (!/^BV[\w]+$/.test(v.bvid || "") || !title) continue;
    const time = Number(v.pubdate) * 1000,
      play = Number(v.play) || 0;
    if (!time || time < cutoff) continue;
    if (order === "click" && play < 50000) continue;
    if (!VIDEO_TOPIC.test(title + " " + (v.description || ""))) continue;
    if (VIDEO_EXCLUDE.test(title)) continue;
    out.push({
      platform: "bilibili",
      platformName: "B站",
      title,
      url: "https://www.bilibili.com/video/" + v.bvid,
      cover: String(v.pic || "").startsWith("//")
        ? "https:" + v.pic
        : v.pic || "",
      author: v.author || "",
      play,
      time: new Date(time).toISOString(),
      duration: v.duration || "",
      desc: cleanVideoText(v.description || "").slice(0, 120),
      keyword,
    });
    if (out.length >= 8) break;
  }
  return out;
}
async function douyinHotVideos(settings) {
  let r;
  try {
    r = await webJson(
      "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1",
      { Referer: "https://www.douyin.com/" },
    );
  } catch {
    r = null;
  }
  const list = r?.data?.trending_list || [],
    out = [];
  for (const x of list) {
    const word = cleanVideoText(x.word);
    if (!word || !VIDEO_TOPIC.test(word)) continue;
    const cover = x.word_cover?.url_list?.[0] || "";
    out.push({
      platform: "douyin",
      platformName: "抖音热榜",
      title: word,
      url: "https://www.douyin.com/search/" + encodeURIComponent(word),
      cover: String(cover).startsWith("//") ? "https:" + cover : cover,
      author: "抖音热榜",
      play: Number(x.hot_value) || 0,
      time: x.event_time
        ? new Date(Number(x.event_time) * 1000).toISOString()
        : new Date().toISOString(),
      duration: "",
      desc: (Number(x.video_count) || 0) + " 个相关视频",
      keyword: "抖音热榜",
    });
    if (out.length >= 4) break;
  }
  return out;
}
async function douyinSeedVideos(settings) {
  const seeds = (settings.douyinSeeds || "")
    .split(/[\s,，]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3);
  const out = [];
  for (const seed of seeds) {
    const m = seed.match(/(\d{8,})/);
    if (!m) continue;
    const url = "https://www.douyin.com/video/" + m[1];
    try {
      const r = await deadline(
        requestUrl({
          url,
          headers: {
            Accept: "text/html",
            "User-Agent":
              "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
          },
          throw: false,
        }),
        18000,
      );
      let obj = null;
      for (const b of String(r.text).matchAll(
        /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g,
      )) {
        try {
          const j = JSON.parse(b[1].trim()),
            arr = Array.isArray(j) ? j : [j];
          for (const x of arr) {
            if (x?.["@type"] === "VideoObject") obj = x;
            if (Array.isArray(x?.["@graph"]))
              for (const y of x["@graph"])
                if (y?.["@type"] === "VideoObject") obj = y;
          }
        } catch {}
      }
      if (!obj) continue;
      const cover = Array.isArray(obj.thumbnailUrl)
          ? obj.thumbnailUrl[0]
          : obj.thumbnailUrl,
        stats = Array.isArray(obj.creator?.interactionStatistic)
          ? obj.creator.interactionStatistic
          : [],
        like = stats.find((s) => {
          const type =
            typeof s?.interactionType === "object"
              ? JSON.stringify(s.interactionType)
              : String(s?.interactionType || "");
          return /Like/i.test(type);
        })?.userInteractionCount,
        duration = String(obj.duration || "").match(
          /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/,
        );
      out.push({
        platform: "douyin",
        platformName: "抖音",
        title: String(obj.name || "").replace(/\s*-\s*抖音$/, ""),
        url,
        cover: String(cover || "").startsWith("//")
          ? "https:" + cover
          : cover || "",
        author: obj.creator?.name || "抖音",
        play: Number(like) || 0,
        time: obj.uploadDate || new Date().toISOString(),
        duration: duration
          ? [duration[2], duration[3]].filter(Boolean).join(":")
          : "",
        desc: String(obj.description || "").slice(0, 140),
        keyword: "抖音精选",
      });
    } catch {}
  }
  return out;
}
async function getVideoFeed(settings) {
  const keywords = [
    ...new Set(
      (settings.videoKeywords || defaults.videoKeywords)
        .split(/[,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ].slice(0, 4);
  const all = [];
  let failed = 0;
  for (const k of keywords) {
    try {
      all.push(...(await bilibiliVideos(k, "totalrank")));
    } catch {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 320));
  }
  const map = new Map();
  for (const v of all) if (!map.has(v.url)) map.set(v.url, v);
  const pool = [...map.values()],
    byTime = [...pool].sort((a, b) =>
      String(b.time).localeCompare(String(a.time)),
    ),
    byPlay = [...pool].sort((a, b) => b.play - a.play),
    picked = [],
    pickedUrls = new Set();
  for (const v of [...byTime.slice(0, 4), ...byPlay.slice(0, 4)]) {
    if (pickedUrls.has(v.url)) continue;
    pickedUrls.add(v.url);
    picked.push(v);
  }
  for (const v of byTime) {
    if (picked.length >= 8) break;
    if (pickedUrls.has(v.url)) continue;
    pickedUrls.add(v.url);
    picked.push(v);
  }
  let douyin = [];
  try {
    douyin = await douyinHotVideos(settings);
  } catch {
    failed++;
  }
  try {
    const seeded = await douyinSeedVideos(settings);
    if (seeded.length) douyin = [...seeded, ...douyin].slice(0, 4);
  } catch {}
  if (!douyin.length) {
    const kws = [
      ...new Set(
        (settings.videoKeywords || defaults.videoKeywords)
          .split(/[,，]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ].slice(0, 3);
    douyin = kws.map((kw) => ({
      platform: "douyin",
      platformName: "抖音",
      title: "抖音 · " + kw + " 最新视频",
      url: "https://www.douyin.com/search/" + encodeURIComponent(kw),
      cover: "",
      author: "抖音搜索",
      play: 0,
      time: new Date().toISOString(),
      duration: "",
      desc: "打开抖音查看最新视频与讨论",
      keyword: kw,
    }));
  }
  if (!picked.length && !douyin.length)
    throw Error("视频源暂时不可用，请稍后刷新");
  return {
    items: [...picked.slice(0, 8), ...douyin],
    failed,
    at: new Date().toISOString(),
  };
}
function cleanSubs(text) {
  if (text.trim().startsWith("{")) {
    const j = JSON.parse(text);
    if (j.events)
      return j.events
        .filter((e) => e.segs)
        .map(
          (e) =>
            Math.floor((e.tStartMs || 0) / 1000) +
            "s " +
            e.segs.map((s) => s.utf8).join(""),
        )
        .join("\n");
    if (Array.isArray(j.body))
      return j.body
        .map((e) => Math.floor(e.from) + "s " + e.content)
        .join("\n");
  }
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/^(WEBVTT|Kind:.*|Language:.*|\d+)\s*$/gm, "")
    .trim();
}
async function captions(video) {
  if (video.url.includes("bilibili.com")) {
    const id = video.url.match(/\/(BV[\w]+)/)?.[1];
    if (!id) return "";
    const v = await json(
      "https://api.bilibili.com/x/web-interface/view?bvid=" + id,
    );
    const p = await json(
      "https://api.bilibili.com/x/player/v2?bvid=" +
        id +
        "&cid=" +
        Number(v.data.cid),
    );
    const sub = (p.data?.subtitle?.subtitles || []).find((x) =>
      /^(en|zh|ai-en)/i.test(x.lan),
    );
    if (sub) {
      const u = new URL(sub.subtitle_url, "https://www.bilibili.com");
      if (!/(^|\.)hdslb\.com$|(^|\.)bilibili\.com$/.test(u.hostname)) return "";
      return cleanSubs(await web(u.href));
    }
  } else {
    const u = new URL(video.url),
      id =
        u.hostname === "youtu.be"
          ? u.pathname.slice(1)
          : u.searchParams.get("v") || u.pathname.split("/").pop();
    if (!/^[\w-]{11}$/.test(id || "")) return "";
    const h = await web("https://www.youtube.com/watch?v=" + id);
    const tracks = h.match(/"captionTracks":(\[[^\]]+\])/);
    if (tracks) {
      const t = JSON.parse(tracks[1]).find((x) =>
        /^en|^zh/.test(x.languageCode),
      );
      if (t) {
        const c = new URL(t.baseUrl);
        if (!/(^|\.)youtube\.com$/.test(c.hostname)) return "";
        c.searchParams.set("fmt", "json3");
        return cleanSubs(await web(c.href));
      }
    }
  }
  return "";
}

const {
  Plugin,
  PluginSettingTab,
  ItemView,
  Component,
  Setting,
  Modal,
  Notice,
  requestUrl,
} = require("obsidian");
const VIEW_TYPE_BOARD = "second-brain-dashboard-view";
const isApiChoice = (v) => v === "api" || String(v || "").startsWith("api:");
const apiProfileIdOf = (v) =>
  String(v || "").startsWith("api:") ? String(v).slice(4) : "";
const defaults = {
  watch: "langgenius/dify\nn8n-io/n8n\nlangchain-ai/langgraph",
  topic: "ai-agent",
  base: "",
  model: "",
  engine: "",
  apiProfiles: [],
  activeProfileId: "",
  videoKeywords: "AI 资讯, AI 应用, 大模型, AI Agent",
  douyinSeeds: "",
  bindings: {},
  drafts: {},
  cardPlans: {},
  inspiration: null,
  chatChoice: "",
  efforts: {},
  autoArticles: true,
  deepseekBalanceEnabled: true,
  showChromeIp: true,
  ipFallbackFetch: true,
  fontScale: 1,
};
const errorMsg = (e) =>
  String(e?.message || e).replace(/([?&]key=)[^&\s]+/gi, "$1…");
class Form extends Modal {
  constructor(app, title, build) {
    super(app);
    this.title = title;
    this.build = build;
  }
  onOpen() {
    this.setTitle(this.title);
    this.contentEl.addClass("sb-modal");
    this.build(this.contentEl, this);
  }
  onClose() {
    this.contentEl.empty();
  }
}
function button(el, text, fn, primary = false) {
  const b = el.createEl("button", { text });
  if (primary) b.addClass("mod-cta");
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      new Notice(errorMsg(e), 9000);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
function field(el, label, val = "", multi = false) {
  el.createEl("label", { text: label, cls: "sb-label" });
  const v = el.createEl(multi ? "textarea" : "input");
  v.value = val;
  if (multi) v.rows = 5;
  v.addClass("sb-wide");
  return v;
}
function link(el, title, url) {
  if (safeUrl(url))
    el.createEl("a", {
      text: title,
      href: url,
      attr: { target: "_blank", rel: "noopener noreferrer" },
    });
}
async function readImport(f) {
  if (f.size > 3 * 1024 * 1024)
    throw Error("文件超过 3 MB，请先选取相关章节。");
  let t = await f.text();
  if (/\.html?$/i.test(f.name)) {
    const d = doc(t);
    d.querySelectorAll("script,style,noscript,template,svg,nav").forEach((n) =>
      n.remove(),
    );
    t = d.body.textContent.replace(/[ \t]+/g, " ");
  }
  if (t.length > 50000) throw Error("正文超过 5 万字，请分段导入。");
  return t.trim();
}

/* ---- 卡片 2/3/4：文档输入 + AI 近期计划 ---- */

function unzipEntries(buffer) {
  const buf = Buffer.from(buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw Error("无法读取压缩包（不是有效的 Office 文档）");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const localName = buf.readUInt16LE(local + 26);
    const localExtra = buf.readUInt16LE(local + 28);
    const start = local + 30 + localName + localExtra;
    const raw = buf.subarray(start, start + csize);
    files.set(name, method === 0 ? raw : zlib.inflateRawSync(raw));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function decodeXmlText(s) {
  return String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) =>
      String.fromCodePoint(parseInt(h, 16)),
    )
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlInnerText(xml) {
  return decodeXmlText(String(xml).replace(/<[^>]+>/g, ""))
    .replace(/[ \t\u00a0]+/g, " ")
    .trim();
}

function docxText(buffer) {
  const xml = unzipEntries(buffer).get("word/document.xml");
  if (!xml) throw Error("这个 Word 文档里没有找到正文");
  const text = xml
    .toString("utf8")
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tc>/g, " | ")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeXmlText(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function xlsxText(buffer) {
  const z = unzipEntries(buffer);
  const shared = [];
  const ss = z.get("xl/sharedStrings.xml");
  if (ss) {
    for (const m of ss
      .toString("utf8")
      .matchAll(/<si[^>]*>([\s\S]*?)<\/si>/g))
      shared.push(xmlInnerText(m[1]).replace(/\s+/g, " "));
  }
  const out = [];
  const sheets = [...z.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort();
  for (const s of sheets.slice(0, 3)) {
    const xml = z.get(s).toString("utf8");
    for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cm[1],
          inner = cm[2],
          type = (attrs.match(/\st="([^"]*)"/) || [])[1] || "";
        const v = inner.match(/<v[^>]*>([\s\S]*?)<\/v>/),
          t = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        let val = "";
        if (type === "s" && v) val = shared[Number(v[1])] || "";
        else if (type === "inlineStr" && t) val = xmlInnerText(t[1]);
        else if (t) val = xmlInnerText(t[1]);
        else if (v) val = decodeXmlText(v[1]);
        cells.push(String(val).replace(/\s+/g, " ").trim());
      }
      if (cells.some(Boolean)) out.push(cells.join("\t"));
    }
  }
  return out.join("\n").trim();
}

async function readDocFile(f) {
  const ext = (String(f.name).split(".").pop() || "").toLowerCase();
  if (f.size > 12 * 1024 * 1024)
    throw Error(f.name + " 超过 12 MB，请先拆分");
  if (ext === "docx" || ext === "xlsx") {
    const text =
      ext === "docx"
        ? docxText(await f.arrayBuffer())
        : xlsxText(await f.arrayBuffer());
    if (!text) throw Error("没有从 " + f.name + " 里读到文字");
    if (text.length > 60000)
      throw Error(f.name + " 解析后超过六万字，请按章节拆分");
    return text;
  }
  if (ext === "pdf")
    throw Error("暂不支持直接解析 PDF，请先转成 Word、Markdown 或 TXT");
  if (!/\.(md|markdown|txt|text|html?|csv|json|log)$/i.test(f.name))
    throw Error("暂不支持这个文件格式：" + (ext || "未知"));
  return readImport(f);
}

function normalizePlanDate(value, days) {
  const s = String(value ?? "").trim();
  if (!s) return null;
  if (/^(week|本周|这周|周内)$/i.test(s)) return "week";
  const shift = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return localDay(d);
  };
  if (/今天|今日/.test(s)) return shift(0);
  if (/明天|明日/.test(s)) return shift(1);
  if (/后天/.test(s)) return shift(2);
  let m = s.match(/(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/);
  if (m)
    return (
      m[1] +
      "-" +
      String(+m[2]).padStart(2, "0") +
      "-" +
      String(+m[3]).padStart(2, "0")
    );
  m = s.match(/(\d{1,2})[\/.\-月](\d{1,2})/);
  if (m)
    return (
      new Date().getFullYear() +
      "-" +
      String(+m[1]).padStart(2, "0") +
      "-" +
      String(+m[2]).padStart(2, "0")
    );
  m = s.match(/(?:周|星期)([一二三四五六日天])/);
  if (m && days?.length) {
    const i = "一二三四五六日".indexOf(m[1] === "天" ? "日" : m[1]);
    if (i >= 0) return days[i];
  }
  return null;
}

const PLAN_WEEKDAY = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
function planDateLabel(date, fallback) {
  if (date === "week") return "本周";
  if (date) {
    const d = new Date(date + "T12:00:00");
    if (!Number.isNaN(d.getTime()))
      return date.slice(5).replace("-", ".") + " " + PLAN_WEEKDAY[d.getDay()];
  }
  return fallback ? String(fallback).slice(0, 18) : "待定";
}

function planRowsFrom(reply, w) {
  const text = String(reply ?? "");
  const match =
    text.match(/~~~plan\s*\n([\s\S]*?)\n~~~/i) ||
    text.match(/\x60{3}(?:plan|json)\s*\n([\s\S]*?)\n\x60{3}/i);
  let arr = [];
  if (match) {
    try {
      arr = JSON.parse(match[1]);
    } catch {}
  }
  const days = w?.days || [];
  const rows = [];
  if (Array.isArray(arr))
    for (const x of arr) {
      if (!x || typeof x.task !== "string" || !x.task.trim()) continue;
      const date = normalizePlanDate(x.date, days);
      const minutes = Number(x.minutes ?? x.mins);
      rows.push({
        date,
        rawDate: x.date || null,
        task: x.task.trim().replace(/\s+/g, " ").slice(0, 240),
        note: String(x.note || x.detail || x.output || "")
          .replace(/\s+/g, " ")
          .slice(0, 220),
        minutes: Number.isFinite(minutes)
          ? Math.max(1, Math.min(600, minutes))
          : null,
        from: normalizePlanDate(x.from, days),
      });
      if (rows.length >= 18) break;
    }
  if (rows.length) return rows;
  // 兜底：模型直接给了 Markdown 计划表
  const lines = text.split(/\r?\n/);
  let best = [],
    cur = [];
  for (const line of lines) {
    if (/^\s*\|/.test(line)) {
      cur.push(line);
      if (cur.length > best.length) best = cur;
    } else cur = [];
  }
  if (best.length < 2) return [];
  const cells = (line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((s) => s.trim());
  const header = cells(best[0]).map((s) => s.toLowerCase());
  let dateCol = header.findIndex((h) => /日期|date/.test(h)),
    taskCol = header.findIndex((h) => /任务|计划|内容|安排|task/.test(h)),
    noteCol = header.findIndex((h) => /说明|产出|备注|note|deliver/.test(h)),
    minCol = header.findIndex((h) => /时长|分钟|用时|min/.test(h));
  if (taskCol < 0)
    taskCol = header.findIndex((h, i) => i !== dateCol && !/^$/.test(h));
  if (taskCol < 0) return [];
  for (const line of best.slice(1)) {
    const c = cells(line);
    if (c.every((x) => !x || /^[-:]+$/.test(x))) continue;
    const task = String(c[taskCol] || "").replace(/\s+/g, " ").trim();
    if (!task) continue;
    const raw = dateCol >= 0 ? c[dateCol] || "" : "";
    const minText = minCol >= 0 ? String(c[minCol] || "") : "";
    const minutes = (minText.match(/\d+/g) || []).pop();
    rows.push({
      date: normalizePlanDate(raw, days),
      rawDate: raw || null,
      task: task.slice(0, 240),
      note: noteCol >= 0 ? String(c[noteCol] || "").slice(0, 220) : "",
      minutes: minutes ? Math.max(1, Math.min(600, Number(minutes))) : null,
      from: null,
    });
    if (rows.length >= 18) break;
  }
  return rows;
}

function planDocPrompt({ w, card, request, material, note, topic }) {
  const focus =
    card === "today"
      ? "重点安排今天和未来三天，最多 5 项"
      : card === "week"
        ? "按日期给本周每天安排可执行任务（尤其今天至少 1 项），最多 10 项，并写清产出/说明和预计分钟数"
        : "主要给出接下来一周的学习安排，最多 8 项";
  let goals = [],
    days = [];
  try {
    goals = taskRows(note || "", head("week")).map((t) => t.text);
    days = w.days.flatMap((d) =>
      taskRows(note || "", head(d)).map(
        (t) => d + " " + (t.done ? "已完成 " : "") + t.text,
      ),
    );
  } catch {}
  const learn = String(topic || "")
    .replace(/^#.*$/gm, "")
    .trim()
    .slice(0, 1500);
  return (
    "【禁止调用工具】这是纯文本规划任务，所有文档内容已完整附在消息里；" +
    "禁止读取文件、运行命令、访问网络或调用任何工具。请直接输出计划。\n" +
    "你是我的近期计划助手。今天是 " +
    localDay(new Date()) +
    "，本周日期为 " +
    w.days.join("、") +
    "。" +
    focus +
    "。请先读文档，用 2-3 句中文指出重点，然后在回复末尾用 ~~~plan 和 ~~~ 两行包住一个 JSON 数组，作为看板里可直接采用的近期计划表。\n" +
    "JSON 字段：date（只能是本周日期 YYYY-MM-DD 或 week）、task（必填，120 字内）、note（产出或说明，可空）、minutes（预计分钟数，可空）。最多 10 项，不要输出别的 JSON 块，也不要调用工具或改文件，由看板归档。\n" +
    "已有目标：\n" +
    (goals.join("\n") || "（暂无）") +
    "\n已有日程：\n" +
    (days.join("\n") || "（暂无）") +
    (learn ? "\n当前学习主题：\n" + learn : "") +
    "\n我的补充要求：\n" +
    (request || "请直接根据文档整理成近期计划") +
    "\n文档材料（已完整附上，无需再读取）：\n" +
    (material || "（本次没有附加文档，请根据已有目标和补充要求安排）") +
    "\n再次强调：不要调用任何工具；直接基于以上文本回复。"
  );
}

async function readCardDocPlanFiles(files) {
  const parts = [];
  for (const f of files)
    parts.push(
      "【已读取文档内容 · 无需再读取文件】\n" + (await readDocFile(f)),
    );
  return parts.join("\n\n");
}

function ideaFrom(reply) {
  const text = String(reply || ""),
    m =
      text.match(/~~~idea\s*\n([\s\S]*?)\n~~~/i) ||
      text.match(/\x60{3}(?:idea|json)\s*\n([\s\S]*?)\n\x60{3}/i);
  let j = {};
  if (m) {
    try {
      j = JSON.parse(m[1]);
    } catch {}
  }
  const arr = (x) =>
    (Array.isArray(x) ? x : [])
      .map((v) => (typeof v === "string" ? v.trim() : ""))
      .filter(Boolean);
  return {
    summary: typeof j.summary === "string" ? j.summary.trim() : "",
    why: arr(j.why),
    directions: (Array.isArray(j.directions) ? j.directions : [])
      .map((x) =>
        typeof x === "string"
          ? { title: x.trim(), detail: "" }
          : {
              title: String(x?.title || "").trim(),
              detail: String(x?.detail || "").trim(),
            },
      )
      .filter((x) => x.title),
    related: arr(j.related),
  };
}
function inspirationPrompt({ meta, notes, request, transcript }) {
  return (
    "【重要】这是一次纯文本分析：不要调用任何工具，不要读取或写入文件，不要访问工作目录。所有需要的信息都已经在本条消息里；灵感笔记由程序自动生成。\n" +
    "你是我的灵感解析助手。请分析下面这个视频，并联系我的已有笔记，产出一份可迭代的灵感笔记。\n" +
    "输出要求：只输出一个中文 JSON，用 ~~~idea 和 ~~~ 两行包住；字段为 " +
    '{"summary":"视频摘要，3-5 句","why":["为什么……","为什么……","为什么……"],"directions":[{"title":"思考方向","detail":"一句展开"}],"related":["已有笔记标题"]}。\n' +
    "why 至少 3 个，directions 3-5 个，related 只从下面给出的已有笔记标题里选，最多 5 个。不要输出其他 JSON 块。\n" +
    "视频标题：" +
    meta.title +
    "\n平台：" +
    meta.platform +
    "\n作者：" +
    (meta.author || "") +
    "\n发布时间：" +
    (meta.time || "") +
    "\n视频简介：" +
    (meta.desc || "（无）") +
    "\n视频字幕/材料：\n" +
    (transcript || "（没有可用字幕，只能依据标题和简介分析）") +
    "\n我的补充问题/关注点：" +
    (request || "没有，请自由发散") +
    "\n已有笔记（按相关度排序，可为空）：\n" +
    (notes.length
      ? notes.map((n) => "- [[" + n.title + "]]" + (n.tags ? " #" + n.tags : "")).join("\n")
      : "（暂无）")
  );
}

// 提供商图标（来自 Claudian 的内置图标数据）
const PROVIDER_ICONS = {
  deepseek: {"viewBox": "0 0 24 24", "path": "M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z"},
  codex: {"viewBox": "-1 -.1 949.1 959.8", "path": "m925.8 456.3c10.4 23.2 17 48 19.7 73.3 2.6 25.3 1.3 50.9-4.1 75.8-5.3 24.9-14.5 48.8-27.3 70.8-8.4 14.7-18.3 28.5-29.7 41.2-11.3 12.6-23.9 24-37.6 34-13.8 10-28.5 18.4-44.1 25.3-15.5 6.8-31.7 12-48.3 15.4-7.8 24.2-19.4 47.1-34.4 67.7-14.9 20.6-33 38.7-53.6 53.6-20.6 15-43.4 26.6-67.6 34.4-24.2 7.9-49.5 11.8-75 11.8-16.9.1-33.9-1.7-50.5-5.1-16.5-3.5-32.7-8.8-48.2-15.7s-30.2-15.5-43.9-25.5c-13.6-10-26.2-21.5-37.4-34.2-25 5.4-50.6 6.7-75.9 4.1-25.3-2.7-50.1-9.3-73.4-19.7-23.2-10.3-44.7-24.3-63.6-41.4s-35-37.1-47.7-59.1c-8.5-14.7-15.5-30.2-20.8-46.3s-8.8-32.7-10.6-49.6c-1.8-16.8-1.7-33.8.1-50.7 1.8-16.8 5.5-33.4 10.8-49.5-17-18.9-31-40.4-41.4-63.6-10.3-23.3-17-48-19.6-73.3-2.7-25.3-1.3-50.9 4-75.8s14.5-48.8 27.3-70.8c8.4-14.7 18.3-28.6 29.6-41.2s24-24 37.7-34 28.5-18.5 44-25.3c15.6-6.9 31.8-12 48.4-15.4 7.8-24.3 19.4-47.1 34.3-67.7 15-20.6 33.1-38.7 53.7-53.7 20.6-14.9 43.4-26.5 67.6-34.4 24.2-7.8 49.5-11.8 75-11.7 16.9-.1 33.9 1.6 50.5 5.1s32.8 8.7 48.3 15.6c15.5 7 30.2 15.5 43.9 25.5 13.7 10.1 26.3 21.5 37.5 34.2 24.9-5.3 50.5-6.6 75.8-4s50 9.3 73.3 19.6c23.2 10.4 44.7 24.3 63.6 41.4 18.9 17 35 36.9 47.7 59 8.5 14.6 15.5 30.1 20.8 46.3 5.3 16.1 8.9 32.7 10.6 49.6 1.8 16.9 1.8 33.9-.1 50.8-1.8 16.9-5.5 33.5-10.8 49.6 17.1 18.9 31 40.3 41.4 63.6zm-333.2 426.9c21.8-9 41.6-22.3 58.3-39s30-36.5 39-58.4c9-21.8 13.7-45.2 13.7-68.8v-223q-.1-.3-.2-.7-.1-.3-.3-.6-.2-.3-.5-.5-.3-.3-.6-.4l-80.7-46.6v269.4c0 2.7-.4 5.5-1.1 8.1-.7 2.7-1.7 5.2-3.1 7.6s-3 4.6-5 6.5a32.1 32.1 0 0 1-6.5 5l-191.1 110.3c-1.6 1-4.3 2.4-5.7 3.2 7.9 6.7 16.5 12.6 25.5 17.8 9.1 5.2 18.5 9.6 28.3 13.2 9.8 3.5 19.9 6.2 30.1 8 10.3 1.8 20.7 2.7 31.1 2.7 23.6 0 47-4.7 68.8-13.8zm-455.1-151.4c11.9 20.5 27.6 38.3 46.3 52.7 18.8 14.4 40.1 24.9 62.9 31s46.6 7.7 70 4.6 45.9-10.7 66.4-22.5l193.2-111.5.5-.5q.2-.2.3-.6.2-.3.3-.6v-94l-233.2 134.9c-2.4 1.4-4.9 2.4-7.5 3.2-2.7.7-5.4 1-8.2 1-2.7 0-5.4-.3-8.1-1-2.6-.8-5.2-1.8-7.6-3.2l-191.1-110.4c-1.7-1-4.2-2.5-5.6-3.4-1.8 10.3-2.7 20.7-2.7 31.1s1 20.8 2.8 31.1c1.8 10.2 4.6 20.3 8.1 30.1 3.6 9.8 8 19.2 13.2 28.2zm-50.2-417c-11.8 20.5-19.4 43.1-22.5 66.5s-1.5 47.1 4.6 70c6.1 22.8 16.6 44.1 31 62.9 14.4 18.7 32.3 34.4 52.7 46.2l193.1 111.6q.3.1.7.2h.7q.4 0 .7-.2.3-.1.6-.3l81-46.8-233.2-134.6c-2.3-1.4-4.5-3.1-6.5-5a32.1 32.1 0 0 1-5-6.5c-1.3-2.4-2.4-4.9-3.1-7.6-.7-2.6-1.1-5.3-1-8.1v-227.1c-9.8 3.6-19.3 8-28.3 13.2-9 5.3-17.5 11.3-25.5 18-7.9 6.7-15.3 14.1-22 22.1-6.7 7.9-12.6 16.5-17.8 25.5zm663.3 154.4c2.4 1.4 4.6 3 6.6 5 1.9 1.9 3.6 4.1 5 6.5 1.3 2.4 2.4 5 3.1 7.6.6 2.7 1 5.4.9 8.2v227.1c32.1-11.8 60.1-32.5 80.8-59.7 20.8-27.2 33.3-59.7 36.2-93.7s-3.9-68.2-19.7-98.5-39.9-55.5-69.5-72.5l-193.1-111.6q-.3-.1-.7-.2h-.7q-.3.1-.7.2-.3.1-.6.3l-80.6 46.6 233.2 134.7zm80.5-121h-.1v.1zm-.1-.1c5.8-33.6 1.9-68.2-11.3-99.7-13.1-31.5-35-58.6-63-78.2-28-19.5-61-30.7-95.1-32.2-34.2-1.4-68 6.9-97.6 23.9l-193.1 111.5q-.3.2-.5.5l-.4.6q-.1.3-.2.7-.1.3-.1.7v93.2l233.2-134.7c2.4-1.4 5-2.4 7.6-3.2 2.7-.7 5.4-1 8.1-1 2.8 0 5.5.3 8.2 1 2.6.8 5.1 1.8 7.5 3.2l191.1 110.4c1.7 1 4.2 2.4 5.6 3.3zm-505.3-103.2c0-2.7.4-5.4 1.1-8.1.7-2.6 1.7-5.2 3.1-7.6 1.4-2.3 3-4.5 5-6.5 1.9-1.9 4.1-3.6 6.5-4.9l191.1-110.3c1.8-1.1 4.3-2.5 5.7-3.2-26.2-21.9-58.2-35.9-92.1-40.2-33.9-4.4-68.3 1-99.2 15.5-31 14.5-57.2 37.6-75.5 66.4-18.3 28.9-28 62.3-28 96.5v223q.1.4.2.7.1.3.3.6.2.3.5.6.2.2.6.4l80.7 46.6zm43.8 294.7 103.9 60 103.9-60v-119.9l-103.8-60-103.9 60z"},
  claude: {"viewBox": "0 -.01 39.5 39.53", "path": "m7.75 26.27 7.77-4.36.13-.38-.13-.21h-.38l-1.3-.08-4.44-.12-3.85-.16-3.73-.2-.94-.2-.88-1.16.09-.58.79-.53 1.13.1 2.5.17 3.75.26 2.72.16 4.03.42h.64l.09-.26-.22-.16-.17-.16-3.88-2.63-4.2-2.78-2.2-1.6-1.19-.81-.6-.76-.26-1.66 1.08-1.19 1.45.1.37.1 1.47 1.13 3.14 2.43 4.1 3.02.6.5.24-.17.03-.12-.27-.45-2.23-4.03-2.38-4.1-1.06-1.7-.28-1.02c-.1-.42-.17-.77-.17-1.2l1.23-1.67.68-.22 1.64.22.69.6 1.02 2.33 1.65 3.67 2.56 4.99.75 1.48.4 1.37.15.42h.26v-.24l.21-2.81.39-3.45.38-4.44.13-1.25.62-1.5 1.23-.81.96.46.79 1.13-.11.73-.47 3.05-.92 4.78-.6 3.2h.35l.4-.4 1.62-2.15 2.72-3.4 1.2-1.35 1.4-1.49.9-.71h1.7l1.25 1.86-.56 1.92-1.75 2.22-1.45 1.88-2.08 2.8-1.3 2.24.12.18.31-.03 4.7-1 2.54-.46 3.03-.52 1.37.64.15.65-.54 1.33-3.24.8-3.8.76-5.66 1.34-.07.05.08.1 2.55.24 1.09.06h2.67l4.97.37 1.3.86.78 1.05-.13.8-2 1.02-2.7-.64-6.3-1.5-2.16-.54h-.3v.18l1.8 1.76 3.3 2.98 4.13 3.84.21.95-.53.75-.56-.08-3.63-2.73-1.4-1.23-3.17-2.67h-.21v.28l.73 1.07 3.86 5.8.2 1.78-.28.58-1 .35-1.1-.2-2.26-3.17-2.33-3.57-1.88-3.2-.23.13-1.11 11.95-.52.61-1.2.46-1-.76-.53-1.23.53-2.43.64-3.17.52-2.52.47-3.13.28-1.04-.02-.07-.23.03-2.36 3.24-3.59 4.85-2.84 3.04-.68.27-1.18-.61.11-1.09.66-.97 3.93-5 2.37-3.1 1.53-1.79-.01-.26h-.09l-10.44 6.78-1.86.24-.8-.75.1-1.23.38-.4 3.14-2.16z"},
  grok: {"viewBox": "1.85 2.4 19.2 19.2", "path": "M3.25 3h4.18l4.8 6.64L17.88 3h3.17l-7.36 8.65L20.44 21h-4.18l-5.16-7.14L5.02 21H1.85l7.79-9.16L3.25 3Zm3.03 1.7 10.85 14.6h1.28L7.56 4.7H6.28Z"},
  gemini: {"viewBox": "0 0 24 24", "path": "M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z"},
};

class BoardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TYPE_BOARD;
  }
  getDisplayText() {
    return "第二大脑";
  }
  getIcon() {
    return "layout-dashboard";
  }
  async onOpen() {
    const el = this.contentEl;
    el.empty();
    el.addClass("brain-page", "sb-native-view");
    await this.plugin.mount({ container: el, component: this });
  }
  async onClose() {
    this.contentEl.empty();
  }
}

class Board extends Plugin {
  async onload() {
    this.state = { ...defaults, ...(await this.loadData()) };
    this.bus = new EventTarget();
    this.locks = new Map();
    this.writes = Promise.resolve();
    const root = this.app.vault.adapter.getBasePath();
    this.pluginDir = path.join(
      root,
      this.app.vault.configDir,
      "plugins",
      this.manifest.id,
    );
    this.cacheDir = path.join(
      process.env.LOCALAPPDATA || require("os").homedir(),
      "ObsidianSecondBrain",
      digest(root.toLowerCase()),
    );
    this.codexBarConfigPath = path.join(this.cacheDir, "codexbar-cli.json");
    this.cache = {};
    try {
      this.llm = require(path.join(this.pluginDir, "llm-providers.cjs"));
    } catch (e) {
      console.error("[second-brain] Failed to load llm-providers.cjs", e);
    }
    this.migrateLegacyProfile();
    try {
      const quota = require(path.join(this.pluginDir, "codexbar-quota.cjs"));
      this.quotaMod = quota;
      this.quotaMonitor = quota.createQuotaMonitor(this.codexBarConfigPath, {
        getOptions: () => ({
          deepseekBalanceEnabled: this.state.deepseekBalanceEnabled !== false,
          showChromeIp: this.state.showChromeIp !== false,
          ipFallbackFetch: this.state.ipFallbackFetch !== false,
          fetchText: async (url) => {
            const r = await requestUrl({ url, throw: false });
            if (r.status >= 400) throw Error("HTTP " + r.status);
            return r.text || "";
          },
          getDeepSeekBalance: async () => {
            if (!this.llm) return null;
            const key = this.findDeepSeekApiKey();
            if (!key) return null;
            return this.llm.fetchDeepSeekBalance(key, (req) => requestUrl(req));
          },
        }),
      });
      this.renderQuotaCard = quota.renderQuotaCard;
      this.fitRankingToQuota = quota.fitRankingToQuota;
      this.compactRankRows = quota.COMPACT_RANK_ROWS;
      this.register(() => this.quotaMonitor.dispose());
    } catch (e) {
      console.error("[second-brain] Failed to load codexbar-quota.cjs", e);
    }
    this.registerView(VIEW_TYPE_BOARD, (leaf) => new BoardView(leaf, this));
    this.registerMarkdownCodeBlockProcessor(
      "second-brain",
      async (_source, el, ctx) => {
        const comp = new Component();
        ctx.addChild(comp);
        await this.mount({ container: el, component: comp });
      },
    );
    for (const key of ["ranking", "videos", "feed"]) {
      try {
        this.cache[key] = JSON.parse(
          await fs.readFile(path.join(this.cacheDir, key + ".json"), "utf8"),
        );
      } catch {}
    }
    this.registerObsidianProtocolHandler("second-brain", async ({ op }) => {
      if (op === "plan") this.plan();
      else if (op === "jot") this.jot();
      else await this.open(boardPath);
    });
    this.addSettingTab(new Settings(this.app, this));
    this.addRibbonIcon("layout-dashboard", "打开第二大脑", () =>
      this.open(boardPath),
    );
    this.addRibbonIcon("pencil-line", "随手记", () => this.jot());
    for (const [id, name, fn] of [
      ["open", "打开第二大脑", () => this.open(boardPath)],
      ["jot", "写随手记", () => this.jot()],
      ["plan", "和 AI 排本周计划", () => this.plan()],
      [
        "week",
        "打开本周笔记",
        async () => this.open((await this.weekFile()).path),
      ],
      ["sync", "同步周会话", () => this.recover(true)],
      ["models", "配置模型接口（向导）", () => this.openModelWizard()],
      ["import-models", "导入 / 导出模型接口配置", () => this.openImportExportModal()],
      ["codexbar", "配置 CodexBar 额度 CLI", () => this.openCodexBarModal()],
    ]) {
      this.addCommand({
        id,
        name,
        callback: () =>
          Promise.resolve(fn()).catch((e) => new Notice(errorMsg(e))),
      });
    }
    this.registerEvent(
      this.app.workspace.on("claudian:turn-ended", ({ sessionId }) => {
        if (this.state.bindings[sessionId])
          this.sync(sessionId).catch(
            (e) => new Notice("归档待重试：" + errorMsg(e)),
          );
      }),
    );
    this.app.workspace.onLayoutReady(() => this.recover().catch(() => {}));
  }
  signal() {
    this.bus.dispatchEvent(new Event("update"));
  }
  save() {
    const data = JSON.parse(JSON.stringify(this.state));
    this.writes = this.writes.catch(() => {}).then(() => this.saveData(data));
    return this.writes;
  }
  fontScaleValue() {
    const n = Number(this.state.fontScale);
    return Number.isFinite(n) ? Math.min(1.6, Math.max(0.8, n)) : 1;
  }
  applyFontScale(scale = this.fontScaleValue()) {
    const value = String(scale),
      large = Number(scale) >= 1.3;
    document.body.style.setProperty("--sb-font-scale", value);
    for (const el of document.querySelectorAll(
      ".brain-board, .sb-modal",
    )) {
      el.style.setProperty("--sb-font-scale", value);
      el.classList.toggle("sb-font-large", large);
    }
    this.syncFontIndicators(scale);
  }
  syncFontIndicators(scale = this.fontScaleValue()) {
    const label = "A " + Math.round(Number(scale) * 100) + "%";
    for (const el of document.querySelectorAll(".sb-font-indicator"))
      el.setText(label);
  }
  async setFontScale(scale, redraw = true) {
    const next = Math.min(
      1.6,
      Math.max(0.8, Math.round(Number(scale || 1) * 100) / 100),
    );
    this.state.fontScale = next;
    this.applyFontScale(next);
    await this.save();
    if (redraw) this.signal();
    return next;
  }
  fontIndicator(el) {
    const wrap = el.createDiv({ cls: "sb-font-controls" }),
      minus = button(wrap, "−", async () => {
        await this.setFontScale(this.fontScaleValue() - 0.05);
      }),
      b = button(
        wrap,
        "A " + Math.round(this.fontScaleValue() * 100) + "%",
        async () => {
          await this.setFontScale(1);
        },
      ),
      plus = button(wrap, "＋", async () => {
        await this.setFontScale(this.fontScaleValue() + 0.05);
      });
    minus.addClass("sb-font-step");
    plus.addClass("sb-font-step");
    minus.setAttribute("aria-label", "缩小看板字号");
    plus.setAttribute("aria-label", "放大看板字号");
    minus.title = "缩小字号";
    plus.title = "放大字号";
    b.addClass("sb-font-indicator");
    b.title = "Ctrl + 滚轮调整字号；点击 A 恢复 100%";
    return wrap;
  }
  once(k, fn) {
    if (this.locks.has(k)) return this.locks.get(k);
    const p = Promise.resolve()
      .then(fn)
      .finally(() => this.locks.delete(k));
    this.locks.set(k, p);
    return p;
  }
  async ensure(p, initial = "") {
    return this.once("file:" + p, async () => {
      const v = this.app.vault,
        exist = v.getAbstractFileByPath(p);
      if (exist) return exist;
      let prefix = "";
      for (const part of p.split("/").slice(0, -1)) {
        prefix += (prefix ? "/" : "") + part;
        if (!v.getAbstractFileByPath(prefix)) {
          try {
            await v.createFolder(prefix);
          } catch (e) {
            if (!v.getAbstractFileByPath(prefix)) throw e;
          }
        }
      }
      return v.create(p, initial);
    });
  }
  async openBoardView() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_BOARD);
    if (existing.length) {
      this.app.workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.setViewState({ type: VIEW_TYPE_BOARD, active: true });
    this.app.workspace.revealLeaf(leaf);
  }
  async open(p) {
    if (p === boardPath) {
      await this.openBoardView();
      return;
    }
    const f = this.app.vault.getAbstractFileByPath(p);
    if (!f) throw Error("找不到 " + p);
    await this.app.workspace.getLeaf(false).openFile(f);
  }
  weekFile(w = week()) {
    return this.ensure(w.file, fileTemplate(w));
  }
  modal(t, fn) {
    new Form(this.app, t, (el, m) => {
      this.applyFontScale();
      fn(el, m);
    }).open();
  }
  textBox(title, label, onSave, initial = "") {
    this.modal(title, (el, m) => {
      const t = field(el, label, initial, true);
      button(
        el,
        "保存",
        async () => {
          if (!t.value.trim()) throw Error("请先输入内容");
          await onSave(t.value.trim());
          m.close();
          this.signal();
        },
        true,
      );
      t.focus();
    });
  }
  jot() {
    this.textBox("随手记", "想记下什么？", async (t) => {
      const f = await this.ensure(inboxPath, "# 随手记\n");
      await this.app.vault.process(
        f,
        (s) =>
          s.trimEnd() +
          "\n\n" +
          new Date().toLocaleString("zh-CN", { hour12: false }) +
          " · " +
          t +
          "\n",
      );
      new Notice("已存入收件箱");
    });
  }
  async noteTask(date, text, w = week()) {
    const f = await this.weekFile(w);
    await this.app.vault.process(f, (s) => addTask(s, head(date), text));
    this.signal();
  }
  async setTopic(text) {
    const f = await this.ensure(topicPath, "# 当前学习主题\n");
    await this.app.vault.process(f, (s) => {
      const at = s.indexOf("\n## 历史主题");
      const old = (at < 0 ? s : s.slice(0, at))
        .replace(/^# 当前学习主题\s*/, "")
        .trim();
      return (
        "# 当前学习主题\n\n" +
        text +
        "\n\n## 历史主题\n\n" +
        (old
          ? "- " +
            localDay(new Date()) +
            " · " +
            old.replace(/\n/g, " / ") +
            "\n"
          : "") +
        (at >= 0 ? s.slice(at).split("\n").slice(2).join("\n") : "")
      );
    });
    this.signal();
  }
  async setCardPlan(key, reply, w, meta = {}) {
    this.clearPlanWatch(key);
    let rows = planRowsFrom(reply, w),
      synced = 0;
    if (key === "week" && rows.length) {
      const current = week(),
        today = localDay(new Date()),
        sameWeek = !w?.days?.length || w.days[0] === current.days[0],
        todays = rows.filter((r) => r.date === today);
      if (sameWeek && todays.length) {
        try {
          const path = w?.file || current.file,
            f =
              this.app.vault.getAbstractFileByPath(path) ||
              (await this.weekFile(current));
          await this.app.vault.process(f, (s) =>
            todays.reduce((acc, r) => addPlanTask(acc, head(today), r), s),
          );
          rows = rows.filter((r) => r.date !== today);
          synced = todays.length;
          new Notice("已把今天的 " + synced + " 项同步到今日行动");
        } catch (e) {
          new Notice("同步今日行动失败：" + errorMsg(e));
        }
      }
    }
    this.state.cardPlans ||= {};
    if (!rows.length && synced) {
      delete this.state.cardPlans[key];
      await this.save();
      this.signal();
      return [];
    }
    const prev = this.state.cardPlans[key] || {};
    this.state.cardPlans[key] = {
      ...prev,
      ...meta,
      status: rows.length ? "ready" : "error",
      error: rows.length
        ? null
        : "AI 回复里没有识别到可展示的计划表，请重试或换一个模型。",
      rows,
      at: new Date().toISOString(),
      raw: String(reply || "").slice(0, 5000),
      progress: {
        step: rows.length ? 6 : 3,
        detail: rows.length ? "计划已生成" : "未识别到计划",
        at: Date.now(),
        stalled: false,
        failed: !rows.length,
      },
    };
    await this.save();
    this.signal();
    return rows;
  }
  async analyzeCardPlan(
    key,
    { w, note, topic, request, files, material, engine, model, effort },
  ) {
    this.state.cardPlans ||= {};
    this.state.cardPlans[key] = {
      ...(this.state.cardPlans[key] || {}),
      status: "loading",
      at: new Date().toISOString(),
      week: w.key,
      engine,
      model,
      effort: effort || "",
      files: files || [],
      request: request || "",
      rows: [],
      error: null,
      progress: {
        step: 2,
        detail: "文档已读取，正在准备本周上下文",
        at: Date.now(),
        stalled: false,
      },
    };
    await this.save();
    this.signal();
    this.startPlanWatch(key);
    try {
      const prompt = planDocPrompt({
        w,
        card: key,
        request,
        material,
        note,
        topic,
      });
      await this.setPlanProgress(key, 3, "已发给 AI，等待排计划");
      await this.runModel({
        file: await this.weekFile(w),
        kind: "cardplan",
        w,
        prompt,
        engine,
        model,
        effort: effort || "",
        background: true,
        card: key,
      });
    } catch (e) {
      this.clearPlanWatch(key);
      for (const b of Object.values(this.state.bindings || {}))
        if (
          b.kind === "cardplan" &&
          b.card === key &&
          b.file === week().file
        )
          b.pending = false;
      this.state.cardPlans[key] = {
        ...this.state.cardPlans[key],
        status: "error",
        error: errorMsg(e),
        progress: {
          ...(this.state.cardPlans[key].progress || { step: 3 }),
          stalled: false,
          failed: true,
        },
      };
      await this.save();
      this.signal();
      throw e;
    }
  }
  async setPlanProgress(key, step, detail = "") {
    const plan = this.state.cardPlans?.[key];
    if (!plan) return;
    plan.progress = { step, detail, at: Date.now(), stalled: false };
    await this.save();
    this.signal();
  }
  startPlanWatch(key) {
    this._planWatches ||= {};
    clearTimeout(this._planWatches[key]);
    this._planWatches[key] = setTimeout(async () => {
      const plan = this.state.cardPlans?.[key];
      if (!plan || plan.status !== "loading") return;
      plan.progress = { ...(plan.progress || { step: 3 }), stalled: true };
      await this.save();
      this.signal();
    }, 120000);
  }
  clearPlanWatch(key) {
    if (this._planWatches?.[key]) clearTimeout(this._planWatches[key]);
    if (this._planWatches) delete this._planWatches[key];
  }
  async cancelPlan(key) {
    this.clearPlanWatch(key);
    for (const b of Object.values(this.state.bindings || {}))
      if (
        b.kind === "cardplan" &&
        b.card === key &&
        b.file === week().file
      )
        b.pending = false;
    if (!this.state.cardPlans?.[key]) {
      await this.save();
      this.signal();
      return;
    }
    delete this.state.cardPlans[key];
    await this.save();
    this.signal();
  }
  renderPlanProgress(el, plan, compact = false, key = "") {
    const prog = plan.progress || { step: 2, detail: "AI 正在分析文档" },
      step = Math.max(0, Math.min(Number(prog.step) || 0, PLAN_STEPS.length)),
      pct = Math.round((step / PLAN_STEPS.length) * 100);
    if (compact) {
      const box = el.createDiv({ cls: "sb-plan-progress is-compact" }),
        head = box.createDiv({ cls: "sb-plan-progress-head" });
      head.createEl("span", { text: "AI 分析中" });
      head.createEl("b", { text: pct + "%" });
      const bar = box.createDiv({ cls: "sb-plan-progress-bar" }),
        fill = bar.createDiv({ cls: "sb-plan-progress-fill" });
      fill.style.width = pct + "%";
      box.createEl("small", {
        cls: "sb-plan-progress-detail",
        text: PLAN_STEPS[Math.min(step, PLAN_STEPS.length - 1)] +
          (prog.detail ? " · " + prog.detail : ""),
      });
      if (prog.stalled)
        box.createEl("small", {
          cls: "sb-plan-progress-stall",
          text: "AI 超过 2 分钟没有返回，可在上浮页取消或重试。",
        });
      const actions = box.createDiv({ cls: "brain-actions sb-plan-progress-actions" });
      button(actions, "取消", () => this.cancelPlan(key));
      return;
    }
    const box = el.createDiv({ cls: "sb-insp-progress sb-plan-progress" }),
      head = box.createDiv({ cls: "sb-insp-progress-head" }),
      bar = box.createDiv({ cls: "sb-insp-bar" }),
      fill = bar.createDiv({ cls: "sb-insp-bar-fill" });
    head.createEl("span", {
      text:
        step >= PLAN_STEPS.length
          ? "已生成计划"
          : PLAN_STEPS[step],
    });
    head.createEl("b", { text: pct + "%" });
    fill.style.width = pct + "%";
    const list = box.createDiv({ cls: "sb-insp-steps" });
    PLAN_STEPS.forEach((label, i) => {
      const row = list.createDiv({
        cls:
          "sb-insp-step " +
          (i < step ? "is-done" : i === step ? "is-active" : ""),
      });
      row.createEl("span", {
        cls: "sb-insp-step-dot",
        text: i < step ? "✓" : i === step ? "…" : "·",
      });
      row.createEl("span", { text: label });
      if (i === step && prog.detail)
        row.createEl("small", { text: prog.detail });
    });
    if (prog.stalled)
      box.createEl("p", {
        cls: "sb-insp-stall",
        text: "AI 超过 2 分钟没有返回，可取消后重试。",
      });
  }
  cardDocBox(key, w = week(), note = "", topic = "") {
    const cfg = {
      today: {
        title: "今日行动",
        date: localDay(new Date()),
        initial: "",
        saveLabel: "保存为今日任务",
        label: "补充任务，或对文档的整理要求（可留空）",
      },
      week: {
        title: "本周任务",
        date: "week",
        initial: "",
        saveLabel: "保存为本周任务",
        label: "补充任务，或对文档的整理要求（可留空）",
      },
      learn: {
        title: "当前学习主题",
        date: null,
        initial: String(topic || "")
          .split("\n")
          .filter((l) => l.trim() && !/^#/.test(l))
          .slice(0, 8)
          .join("\n"),
        saveLabel: "保存学习主题",
        label: "主题、进度和下一步，或对文档的整理要求",
      },
    }[key];
    if (!cfg) return;
    this.modal(cfg.title + " · 文字或文档", (el, m) => {
      const sel = this.engineBox(el),
        t = field(el, cfg.label, cfg.initial, true),
        pick = el.createEl("input", {
          attr: {
            type: "file",
            accept:
              ".md,.markdown,.txt,.html,.htm,.csv,.json,.docx,.xlsx",
            multiple: "multiple",
          },
        }),
        info = el.createEl("p", {
          text: "支持 Markdown、TXT、HTML、CSV、JSON、Word（.docx）、Excel（.xlsx）。文档只在本机读取，再交给所选模型分析。",
        });
      pick.onchange = () => {
        const names = [...pick.files].map((f) => f.name);
        info.setText(
          names.length
            ? "已选择：" + names.join("、")
            : "支持 Markdown、TXT、HTML、CSV、JSON、Word（.docx）、Excel（.xlsx）。",
        );
      };
      button(el, cfg.saveLabel, async () => {
        if (!t.value.trim()) throw Error("请先输入文字");
        if (key === "learn") await this.setTopic(t.value.trim());
        else await this.noteTask(cfg.date, t.value.trim(), w);
        m.close();
        this.signal();
      });
      button(
        el,
        "AI 分析并生成近期计划",
        async () => {
          if (!sel.value) {
            this.openModelWizard();
            throw Error("请先接入一个模型接口");
          }
          const files = [...pick.files];
          if (!files.length && !t.value.trim())
            throw Error("请选择文档，或输入整理要求");
          info.setText("正在读取文档并交给 AI，稍等…");
          const material = await readCardDocPlanFiles(files);
          if (material.length > 60000)
            throw Error("材料超过六万字，请拆分文档后再试");
          await this.rememberModel(sel);
          await this.analyzeCardPlan(key, {
            w,
            note,
            topic,
            request: t.value.trim(),
            files: files.map((f) => f.name),
            material,
            engine: isApiChoice(sel.value) ? "api" : "local",
            model: sel.value,
            effort: sel.effort,
          });
          m.close();
          new Notice(
            isApiChoice(sel.value)
              ? "AI 已返回计划表"
              : "已交给 AI，完成后会自动显示在卡片里",
          );
        },
        true,
      );
      button(el, "关闭", () => m.close());
      t.focus();
    });
  }
  async adoptAllPlan(key, w) {
    const plan = this.state.cardPlans?.[key];
    if (!plan) throw Error("没有可采用的计划");
    const rows = plan.rows || [],
      usable = rows.filter(
        (r) => r.date === "week" || w.days.includes(r.date),
      );
    if (!usable.length) throw Error("计划里没有可加入本周的日期");
    this.clearPlanWatch(key);
    const f = await this.weekFile(w);
    await this.app.vault.process(f, (s) => {
      let next = s;
      for (const r of usable) next = addPlanTask(next, head(r.date), r);
      return next;
    });
    plan.rows = rows.filter((r) => !usable.includes(r));
    if (!plan.rows.length) delete this.state.cardPlans[key];
    else
      plan.progress = {
        step: 6,
        detail: "计划已采用",
        at: Date.now(),
        stalled: false,
      };
    await this.save();
    this.signal();
    new Notice("已加入周计划：" + usable.length + " 项");
    return usable.length;
  }
  renderCardPlan(box, key, w, note = "", topic = "") {
    const plan = this.state.cardPlans?.[key];
    if (!plan || (plan.week && plan.week !== w.key)) return;
    const panel = box.createDiv({
      cls:
        "sb-plan" +
        (plan.status === "loading"
          ? " is-loading"
          : plan.status === "error"
            ? " is-error"
            : ""),
    });
    const planHead = panel.createDiv({ cls: "sb-plan-head" });
    planHead.createEl("span", { cls: "sb-plan-badge", text: "AI" });
    planHead.createEl("strong", { cls: "sb-plan-title", text: "近期计划" });
    const meta = [];
    if (plan.files?.length) meta.push("来自 " + plan.files.join("、"));
    else if (plan.at)
      meta.push(
        new Date(plan.at).toLocaleString("zh-CN", { hour12: false }),
      );
    if (plan.model) meta.push(plan.model);
    if (meta.length)
      panel.createEl("small", { cls: "sb-plan-meta", text: meta.join(" · ") });
    if (plan.status === "loading") {
      this.renderPlanProgress(panel, plan, false, key);
      const loadingActions = panel.createDiv({
        cls: "brain-actions sb-plan-actions",
      });
      button(loadingActions, "重新选择文档", () =>
        this.cardDocBox(key, w, note, topic),
      );
      button(loadingActions, "取消", () => this.cancelPlan(key));
      return;
    }
    if (plan.status === "error") {
      panel.createEl("p", {
        cls: "sb-plan-note",
        text: plan.error || "分析失败",
      });
      button(panel, "重新选择文档", () =>
        this.cardDocBox(key, w, note, topic),
      );
      return;
    }
    const rows = plan.rows || [];
    const usable = rows.filter(
      (r) => r.date === "week" || w.days.includes(r.date),
    );
    const table = panel.createEl("table", { cls: "sb-plan-table" });
    const headRow = table.createEl("thead").createEl("tr");
    headRow.createEl("th", { text: "日期" });
    headRow.createEl("th", { text: "事项 / 时间" });
    const tbody = table.createEl("tbody");
    for (const r of rows) {
      const tr = tbody.createEl("tr");
      const d = tr.createEl("td", { cls: "sb-plan-date" });
      d.createEl("div", { text: planDateLabel(r.date, r.rawDate) });
      const task = tr.createEl("td"),
        line = task.createDiv({ cls: "sb-plan-task-line" }),
        time = taskClock(r.task);
      if (time) line.createEl("span", { cls: "sb-task-time", text: time });
      line.createEl("span", { cls: "sb-plan-task", text: r.task });
    }
    const actions = panel.createDiv({
      cls: "brain-actions sb-plan-actions",
    });
    button(
      actions,
      "采用全部",
      async () => {
        await this.adoptAllPlan(key, w);
        panel.remove();
      },
      true,
    );
    button(actions, "清空计划", async () => {
      this.clearPlanWatch(key);
      delete this.state.cardPlans[key];
      await this.save();
      this.signal();
    });
    button(actions, "换文档重排", () =>
      this.cardDocBox(key, w, note, topic),
    );
  }
  async xiaohongshuMeta(link) {
    const UA =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
    let html = "";
    try {
      const r = await deadline(
        requestUrl({
          url: link,
          headers: {
            Accept: "text/html,application/xhtml+xml",
            "User-Agent": UA,
          },
          throw: false,
        }),
        20000,
      );
      html = String(r.text || "");
    } catch {}
    const pick = (re) => cleanVideoText((html.match(re) || [])[1] || "");
    let ld = null;
    for (const m of html.matchAll(
      /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi,
    )) {
      try {
        const j = JSON.parse(m[1]);
        const arr = Array.isArray(j) ? j : [j];
        ld = arr.find((x) => x?.["@type"] === "VideoObject") || ld;
      } catch {}
    }
    const canonical =
        pick(
          /<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i,
        ) ||
        pick(/<meta[^>]+property="og:url"[^>]+content="([^"]*)"/i),
      noteId =
        (String(canonical).match(
          /(?:explore|discovery\/item)\/([0-9a-f]{24})/i,
        ) || [])[1] ||
        (html.match(
          /(?:explore|discovery\/item)\/([0-9a-f]{24})/i,
        ) || [])[1] ||
        "",
      coverRaw =
        ld?.thumbnailUrl ||
        pick(/<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i),
      cover = String(coverRaw || "").startsWith("//")
        ? "https:" + coverRaw
        : String(coverRaw || "").replace(/^http:/, "https:");
    return {
      url: canonical || link,
      platform: "小红书",
      title: (
        cleanVideoText(String(ld?.name || "")) ||
        pick(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) ||
        "小红书视频"
      ).replace(/\s*-\s*小红书$/, ""),
      cover,
      author: String(ld?.creator?.name || ""),
      time: String(ld?.uploadDate || ""),
      desc:
        cleanVideoText(String(ld?.description || "")) ||
        pick(
          /<meta[^>]+(?:property="og:description"|name="description")[^>]+content="([^"]*)"/i,
        ),
      transcript: "",
      duration: String(ld?.duration || ""),
      noteId,
    };
  }
  async videoMetaForLink(link) {
    const url = String(link || "").trim();
    if (!url) throw Error("请先粘贴视频链接");
    if (/xiaohongshu\.com|xhslink\.(?:cn|com)/i.test(url))
      return this.xiaohongshuMeta(url);
    if (/douyin\.com/i.test(url)) {
      try {
        const list = await douyinSeedVideos({
          douyinSeeds: url,
          videoKeywords: "",
        });
        if (list[0]) return { ...list[0], platform: "抖音", transcript: "" };
      } catch {}
    }
    const bv = url.match(/BV[\w]+/i)?.[0];
    if (bv) {
      const r = await webJson(
        "https://api.bilibili.com/x/web-interface/view?bvid=" + bv,
        { Referer: "https://www.bilibili.com/" },
      );
      if (r.code !== 0 || !r.data) throw Error("B 站视频信息读取失败");
      const d = r.data,
        video = {
          url: "https://www.bilibili.com/video/" + bv,
          platform: "B站",
          title: d.title,
          cover: String(d.pic || "").startsWith("//")
            ? "https:" + d.pic
            : String(d.pic || "").replace(/^http:/, "https:"),
          author: d.owner?.name || "",
          time: new Date(Number(d.pubdate) * 1000).toISOString(),
          desc: d.desc || "",
          transcript: "",
        };
      try {
        video.transcript = await captions({ url: video.url });
      } catch {}
      return video;
    }
    const yt = url.match(/(?:v=|youtu\.be\/)([\w-]{11})/)?.[1];
    if (yt) {
      let title = "YouTube 视频",
        desc = "";
      try {
        const o = await webJson(
          "https://www.youtube.com/oembed?format=json&url=" +
            encodeURIComponent(url),
        );
        title = o.title || title;
      } catch {}
      return {
        url,
        platform: "YouTube",
        title,
        cover: "https://i.ytimg.com/vi/" + yt + "/hqdefault.jpg",
        author: "",
        time: "",
        desc,
        transcript: await captions({ url }).catch(() => ""),
      };
    }
    try {
      const r = await deadline(
        requestUrl({
          url,
          headers: {
            Accept: "text/html",
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          },
          throw: false,
        }),
        18000,
      );
      const html = String(r.text || ""),
        pill = (re) => (html.match(re) || [])[1] || "";
      return {
        url,
        platform: "网页视频",
        title:
          cleanVideoText(pill(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i)) ||
          cleanVideoText(pill(/<title[^>]*>([\s\S]*?)<\/title>/i)) ||
          url,
        cover: String(pill(/<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i) || "").replace(/^http:/, "https:"),
        author: "",
        time: "",
        desc: cleanVideoText(
          pill(/<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i),
        ),
        transcript: "",
      };
    } catch {
      return {
        url,
        platform: "网页",
        title: url,
        cover: "",
        author: "",
        time: "",
        desc: "",
        transcript: "",
      };
    }
  }
  relatedNotesFor(meta) {
    const files = this.app.vault.getMarkdownFiles(),
      skip = (p) =>
        /^(第二大脑|第二大脑使用指南)/.test(p) ||
        /^(计划|资讯|灵感|随手记|_dashboard)\//.test(p),
      text = String((meta.title || "") + " " + (meta.desc || ""))
        .toLowerCase()
        .slice(0, 3000),
      rows = [];
    for (const f of files) {
      if (skip(f.path)) continue;
      const tagsRaw = this.app.metadataCache.getFileCache(f)?.frontmatter?.tags,
        tags = Array.isArray(tagsRaw)
          ? tagsRaw.join(" ")
          : String(tagsRaw || ""),
        tokens = f.basename.match(/[\u4e00-\u9fff]{2,}|[A-Za-z0-9]{3,}/g) || [];
      let score = 0;
      if (text.includes(f.basename.toLowerCase())) score += 10;
      for (const t of tokens)
        if (t.length >= 2 && text.includes(t.toLowerCase())) score += 2;
      if (tags) for (const t of tags.split(/[\s,#]+/)) if (t && text.includes(t.toLowerCase())) score += 1;
      if (score) rows.push({ title: f.basename, path: f.path, tags, score });
    }
    rows.sort((a, b) => b.score - a.score);
    if (rows.length) return rows.slice(0, 12);
    return files
      .filter((f) => !skip(f.path))
      .sort((a, b) => (b.stat?.mtime || 0) - (a.stat?.mtime || 0))
      .slice(0, 8)
      .map((f) => ({ title: f.basename, path: f.path, tags: "", score: 0 }));
  }
  async inspirationNote(meta) {
    const date = localDay(new Date()),
      safe = String(meta.title || "视频解析")
        .replace(/[\\/:*?"<>|#]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 40),
      path = "灵感/解析/" + date + "-" + safe + ".md",
      text =
        "# 灵感解析 · " +
        meta.title +
        "\n\n- 来源：[" +
        meta.title +
        "](" +
        meta.url +
        ")\n- 平台：" +
        meta.platform +
        (meta.author ? " · " + meta.author : "") +
        (meta.time ? " · " + String(meta.time).slice(0, 10) : "") +
        "\n- 解析时间：" +
        new Date().toLocaleString("zh-CN", { hour12: false }) +
        "\n\n## 视频摘要\n\n## 为什么\n\n## 思考方向\n\n## 关联笔记\n\n## 已保留方向\n\n## 与 AI 商讨\n";
    return this.ensure(path, text);
  }
  inspirationBox(w = week(), prefill = "") {
    this.modal("灵感解析 · 视频链接", (el, m) => {
      const sel = this.engineBox(el),
        link = field(
          el,
          "粘贴抖音 / B站 / 小红书 / YouTube 视频链接",
          prefill,
          false,
        ),
        extra = field(el, "补充问题或关注点（可留空）", "", true),
        info = el.createEl("p", {
          text: "会先抓取视频标题、封面、简介；B 站/YouTube 有字幕时一并交给模型。AI 会生成摘要、3 个为什么和 3-5 个思考方向，并尝试关联库内已有笔记。",
        });
      button(
        el,
        "开始解析",
        async () => {
          if (!sel.value) {
            this.openModelWizard();
            throw Error("请先接入一个模型接口");
          }
          if (!link.value.trim()) throw Error("请先粘贴视频链接");
          info.setText("正在读取视频并交给 AI，稍等…");
          await this.rememberModel(sel);
          try {
            await this.analyzeInspiration({
              link: link.value.trim(),
              request: extra.value.trim(),
              engine: isApiChoice(sel.value) ? "api" : "local",
              model: sel.value,
              effort: sel.effort,
            });
          } catch (e) {
            info.setText("解析失败：" + errorMsg(e) + "，可修改链接后重试。");
            return;
          }
          m.close();
          new Notice(
            isApiChoice(sel.value)
              ? "灵感解析完成"
              : "已交给 AI，完成后会自动生成灵感笔记",
          );
        },
        true,
      );
      button(el, "关闭", () => m.close());
      link.focus();
    });
  }
  inspirationConvId() {
    const st = this.state.inspiration;
    const row = Object.entries(this.state.bindings || {}).find(
      ([, b]) =>
        b.kind === "inspiration" &&
        (!st?.notePath || b.file === st.notePath),
    );
    return row?.[0] || "";
  }
  inspirationAttention() {
    const id = this.inspirationConvId();
    if (!id) return null;
    const entry =
      this.getClaudianPlugin()
        ?.chatHost?.sessionRuntimes?.conversations?.get?.(id);
    return (
      entry?.status?.attention ||
      entry?.runtime?.attention?.attentionValue ||
      null
    );
  }
  inspirationRuntimeInfo() {
    const id = this.inspirationConvId();
    if (!id) return { id: "", has: false, working: false, attention: null };
    const entry =
      this.getClaudianPlugin()
        ?.chatHost?.sessionRuntimes?.conversations?.get?.(id);
    return {
      id,
      has: !!entry,
      working: entry?.status?.isWorking === true,
      attention:
        entry?.status?.attention ||
        entry?.runtime?.attention?.attentionValue ||
        null,
    };
  }
  async failInspiration(message) {
    this.clearInspWatch();
    const st = this.state.inspiration;
    if (!st) return;
    for (const [id, b] of Object.entries(this.state.bindings || {}))
      if (b.kind === "inspiration" && b.file === st.notePath)
        delete this.state.bindings[id];
    this.state.inspiration = {
      ...st,
      status: "error",
      error: message,
      progress: { ...(st.progress || { step: 3 }), failed: true },
    };
    await this.save();
    this.signal();
  }
  async setInspProgress(step, detail = "") {
    const st = this.state.inspiration;
    if (!st || st.status !== "loading") return;
    this.state.inspiration = {
      ...st,
      progress: {
        step,
        detail,
        at: Date.now(),
        stalled: false,
      },
    };
    await this.save();
    this.signal();
  }
  startInspWatch() {
    clearTimeout(this._inspWatch);
    clearInterval(this._inspPoll);
    this._inspPoll = setInterval(async () => {
      const st = this.state.inspiration;
      if (!st || st.status !== "loading") return;
      const info = this.inspirationRuntimeInfo();
      if (
        info.attention?.kind === "action-required" &&
        !info.working
      ) {
        await this.failInspiration(
          "AI 会话已中断（可能被关闭、重载或未完成），请点重新解析。",
        );
        return;
      }
      if (
        info.attention?.kind === "action-required" &&
        !st.progress?.attention
      ) {
        this.state.inspiration = {
          ...st,
          progress: {
            ...(st.progress || { step: 3 }),
            attention: "action-required",
          },
        };
        await this.save();
        this.signal();
      }
    }, 4000);
    this._inspWatch = setTimeout(async () => {
      const st = this.state.inspiration;
      if (!st || st.status !== "loading") return;
      this.state.inspiration = {
        ...st,
        progress: { ...(st.progress || { step: 3 }), stalled: true },
      };
      await this.save();
      this.signal();
    }, 120000);
  }
  clearInspWatch() {
    clearTimeout(this._inspWatch);
    clearInterval(this._inspPoll);
    this._inspWatch = 0;
    this._inspPoll = 0;
  }
  async cancelInspiration() {
    this.clearInspWatch();
    const st = this.state.inspiration;
    for (const [id, b] of Object.entries(this.state.bindings || {}))
      if (
        b.kind === "inspiration" &&
        (!st?.notePath || b.file === st.notePath)
      )
        delete this.state.bindings[id];
    this.state.inspiration = null;
    await this.save();
    this.signal();
  }
  async analyzeInspiration({ link, request, engine, model, effort }) {
    this.state.inspiration = {
      status: "loading",
      at: new Date().toISOString(),
      link,
      request,
      engine,
      model,
      effort: effort || "",
      progress: {
        step: 0,
        detail: "正在解析视频链接",
        at: Date.now(),
        stalled: false,
      },
    };
    await this.save();
    this.signal();
    this.startInspWatch();
    try {
      const meta = await this.videoMetaForLink(link),
        transcript = String(meta.transcript || "").slice(0, 20000);
      await this.setInspProgress(2, "已读取视频标题/封面");
      const notes = this.relatedNotesFor(meta),
        file = await this.inspirationNote(meta),
        prompt = inspirationPrompt({
          meta,
          notes,
          request,
          transcript,
        }),
        metaState = { ...meta };
      delete metaState.transcript;
      this.state.inspiration = {
        ...this.state.inspiration,
        meta: metaState,
        notes: notes.map((n) => ({ title: n.title, path: n.path })),
        notePath: file.path,
      };
      await this.setInspProgress(3, "已发给 AI，等待总结");
      await this.runModel({
        file,
        kind: "inspiration",
        prompt,
        engine,
        model,
        effort: effort || "",
        background: true,
      });
    } catch (e) {
      this.clearInspWatch();
      this.state.inspiration = {
        ...this.state.inspiration,
        status: "error",
        error: errorMsg(e),
        progress: {
          ...(this.state.inspiration.progress || { step: 0 }),
          failed: true,
        },
      };
      await this.save();
      this.signal();
      throw e;
    }
  }
  async finishInspiration(file, reply) {
    this.clearInspWatch();
    const cur = this.state.inspiration;
    if (!cur || !file || cur.notePath !== file.path) return;
    const idea = ideaFrom(reply);
    if (!idea.summary && !idea.why.length && !idea.directions.length) {
      this.state.inspiration = {
        ...cur,
        status: "error",
        error: "AI 回复中没有识别到灵感 JSON，请重试或换一个模型。",
        progress: { ...(cur.progress || { step: 3 }), failed: true },
      };
      await this.save();
      this.signal();
      return;
    }
    const files = this.app.vault.getMarkdownFiles(),
      find = (t) => {
        const clean = String(t || "")
          .replace(/^\[\[|\]\]$/g, "")
          .split("|")[0]
          .trim();
        if (!clean) return null;
        return (
          files.find((f) => f.basename === clean) ||
          files.find(
            (f) => f.basename.includes(clean) || clean.includes(f.basename),
          )
        );
      };
    let related = idea.related.map(find).filter(Boolean);
    if (!related.length)
      related = (cur.notes || [])
        .map((n) => this.app.vault.getAbstractFileByPath(n.path))
        .filter(Boolean);
    related = related.slice(0, 8);
    await this.app.vault.process(file, (s) => {
      let out = changeSection(s, "## 视频摘要", () => [
        idea.summary || "（暂无摘要）",
      ]);
      out = changeSection(out, "## 为什么", () =>
        idea.why.length ? idea.why.map((x) => "- " + x) : ["（暂无）"],
      );
      out = changeSection(out, "## 思考方向", () =>
        idea.directions.length
          ? idea.directions.map(
              (x, i) =>
                "- **" +
                x.title +
                "**" +
                (x.detail ? " — " + x.detail : ""),
            )
          : ["（暂无）"],
      );
      out = changeSection(out, "## 关联笔记", () =>
        related.length
          ? related.map((f) => "- [[" + f.basename + "]]")
          : ["（暂无）"],
      );
      return out;
    });
    try {
      const inbox = await this.ensure(inboxPath, "# 随手记\n");
      await this.app.vault.process(inbox, (s) =>
        s.includes(file.basename)
          ? s
          : s.trimEnd() +
            "\n\n" +
            localDay(new Date()) +
            " · 解析视频：[" +
            (cur.meta?.title || cur.link) +
            "](" +
            (cur.meta?.url || cur.link) +
            ") → [[" +
            file.basename +
            "]]\n",
      );
    } catch {}
    this.state.inspiration = {
      ...cur,
      status: "ready",
      summary: idea.summary,
      why: idea.why,
      directions: idea.directions,
      related: related.map((f) => ({ title: f.basename, path: f.path })),
      selected: [],
      notePath: file.path,
      progress: {
        ...(cur.progress || {}),
        step: 6,
        detail: "已完成",
        stalled: false,
        failed: false,
      },
    };
    await this.save();
    this.signal();
    new Notice("灵感笔记已生成：" + file.basename);
  }
  layoutWideCards(grid) {
    if (!grid || grid.getBoundingClientRect().width < 860) {
      grid?.classList.remove("sb-wide-mode");
      return;
    }
    const cards = [...grid.children].filter((x) =>
      x.classList?.contains("brain-card"),
    );
    if (cards.length < 5) return;
    const moving = cards.slice(0, 4),
      wrap = document.createElement("div"),
      left = document.createElement("div"),
      right = document.createElement("div");
    wrap.className = "brain-columns";
    left.className = "brain-column";
    right.className = "brain-column";
    wrap.append(left, right);
    grid.insertBefore(wrap, cards[4]);
    // 先在列宽下测量真实高度，再按高度贪心分列
    moving.forEach((c) => {
      c.remove();
      left.append(c);
    });
    const heights = moving.map(
      (c) => c.getBoundingClientRect().height || c.offsetHeight || 0,
    );
    moving.forEach((c) => c.remove());
    let hL = 0,
      hR = 0;
    moving.forEach((c, i) => {
      const col = hL <= hR ? left : right;
      col.append(c);
      if (col === left) hL += heights[i] + 16;
      else hR += heights[i] + 16;
    });
  }
  weekPage(note, w, today) {
    this.modal("本周任务 · 课表", (el, m) => {
      el.addClass("sb-page");
      el.closest(".modal")?.classList.add("sb-modal-wide");
      const pageHead = el.createDiv({ cls: "sb-page-head" }),
        title = pageHead.createDiv({ cls: "sb-page-title" });
      title.createEl("h2", { text: "本周任务课表" });
      title.createEl("small", {
        text: w.days[0] + " — " + w.days[6] + " · " + w.key,
      });
      this.fontIndicator(pageHead);
      button(pageHead, "关闭", () => m.close());
      const weekPlan = this.state.cardPlans?.week;
      if (weekPlan?.status === "loading") {
        this.renderPlanProgress(el, weekPlan, false, "week");
        const pc = el.createDiv({ cls: "brain-actions sb-page-actions" });
        button(pc, "取消分析", () => this.cancelPlan("week"));
      } else if (weekPlan?.status === "ready" && weekPlan.rows?.length) {
        const quick = el.createDiv({ cls: "sb-plan-quick" });
        quick.createEl("span", {
          text: "AI 近期计划 · " + weekPlan.rows.length + " 项",
        });
        button(
          quick,
          "采用全部",
          async () => {
            await this.adoptAllPlan("week", w);
            quick.remove();
            m.close();
          },
          true,
        );
      }
      const goalRows = taskRowsDetailed(note, head("week"));
      if (goalRows.length) {
        el.createEl("div", { cls: "sb-page-label", text: "本周目标" });
        const goals = el.createDiv({ cls: "sb-page-goals" });
        for (const t of goalRows) {
          const row = goals.createEl("label", { cls: "sb-page-goal" }),
            check = row.createEl("input", { attr: { type: "checkbox" } }),
            body = row.createDiv({ cls: "sb-page-goal-body" });
          check.checked = t.done;
          body.createEl("span", {
            cls: "sb-task-title" + (t.done ? " is-done" : ""),
            text: t.text,
          });
          this.bindTaskCheck(check, t.text, "week", w);
        }
      }
      el.createEl("div", { cls: "sb-page-label", text: "一周课表" });
      const calendar = el.createDiv({ cls: "sb-week-calendar" });
      let pendingCount = 0,
        doneCount = 0;
      for (const d of w.days) {
        const col = calendar.createDiv({ cls: "sb-cal-day" }),
          dayHead = col.createDiv({ cls: "sb-cal-head" });
        dayHead.createEl("span", {
          cls: "sb-cal-date" + (d === today ? " is-today" : ""),
          text: planDateLabel(d, d),
        });
        if (d === today)
          dayHead.createEl("span", { cls: "sb-cal-today", text: "今天" });
        const rows = taskRowsDetailed(note, head(d));
        if (!rows.length) {
          col.createEl("small", { cls: "sb-cal-empty", text: "—" });
          continue;
        }
        for (const t of rows) {
          if (t.done) doneCount++;
          else pendingCount++;
          const item = col.createEl("label", {
              cls:
                "sb-cal-task" +
                (t.done ? " is-done" : "") +
                (!t.done && d < today ? " is-past" : ""),
            }),
            check = item.createEl("input", { attr: { type: "checkbox" } }),
            body = item.createDiv({ cls: "sb-cal-task-body" }),
            line = body.createDiv({ cls: "sb-plan-task-line" }),
            time = taskClock(t.text);
          check.checked = t.done;
          if (time) line.createEl("span", { cls: "sb-task-time", text: time });
          line.createEl("span", { cls: "sb-task-title", text: t.text });
          this.bindTaskCheck(check, t.text, d, w);
        }
      }
      const foot = el.createDiv({ cls: "sb-page-foot" });
      foot.createEl("small", {
        text:
          "本周 " +
          (pendingCount + doneCount) +
          " 项 · 待办 " +
          pendingCount +
          " · 完成 " +
          doneCount,
      });
      if (weekPlan?.status !== "loading")
        this.renderCardPlan(el, "week", w, note, "");
      const actions = el.createDiv({ cls: "brain-actions sb-page-actions" });
      button(actions, "接上周未完成事项", () => this.carry(w));
      button(actions, "打开周笔记", () => this.open(w.file));
      button(actions, "关闭", () => m.close());
    });
  }
  inspirationPage(w = week()) {
    if (!this.state.inspiration) {
      this.inspirationBox(w);
      return;
    }
    this.modal("灵感解析 · 详情", (el, m) => {
      el.addClass("sb-page");
      el.closest(".modal")?.classList.add("sb-modal-wide");
      const pageHead = el.createDiv({ cls: "sb-page-head" }),
        title = pageHead.createDiv({ cls: "sb-page-title" });
      title.createEl("h2", { text: "灵感解析" });
      title.createEl("small", {
        text: this.state.inspiration.meta?.title || "视频解析详情",
      });
      this.fontIndicator(pageHead);
      button(pageHead, "关闭", () => m.close());
      const body = el.createDiv({ cls: "sb-insp-page-body" });
      this.renderInspiration(body, w, true);
      const st = this.state.inspiration,
        f = st.notePath
          ? this.app.vault.getAbstractFileByPath(st.notePath)
          : null;
      if (f) {
        const details = el.createEl("details", { cls: "sb-page-note" });
        details.createEl("summary", { text: "查看灵感笔记原文" });
        const pre = details.createEl("pre");
        this.app.vault.read(f).then((text) => pre.setText(text));
      }
      button(el, "关闭", () => m.close());
    });
  }
  renderInspiration(box, w, expanded = false) {
    const st = this.state.inspiration,
      wrap = box.createDiv({ cls: "sb-insp" });
    if (!st) {
      wrap.createEl("p", {
        cls: "sb-empty",
        text: "丢一个视频链接给 AI，生成摘要、3 个为什么和可筛选的思考方向。",
      });
      button(wrap, "解析视频", () => this.inspirationBox(w));
      return;
    }
    if (st.status === "loading") {
      const prog = st.progress || { step: 3, detail: "等待 AI 回复" },
        step = Math.max(0, Math.min(Number(prog.step) || 0, INSP_STEPS.length)),
        pct = Math.round((step / INSP_STEPS.length) * 100),
        progress = wrap.createDiv({ cls: "sb-insp-progress" }),
        head = progress.createDiv({ cls: "sb-insp-progress-head" }),
        bar = progress.createDiv({ cls: "sb-insp-bar" }),
        fill = bar.createDiv({ cls: "sb-insp-bar-fill" });
      head.createEl("span", {
        text: step >= INSP_STEPS.length ? "生成完成" : INSP_STEPS[step],
      });
      head.createEl("b", { text: pct + "%" });
      fill.style.width = pct + "%";
      const list = progress.createDiv({ cls: "sb-insp-steps" });
      INSP_STEPS.forEach((label, i) => {
        const row = list.createDiv({
          cls:
            "sb-insp-step " +
            (i < step ? "is-done" : i === step ? "is-active" : ""),
        });
        row.createEl("span", {
          cls: "sb-insp-step-dot",
          text: i < step ? "✓" : i === step ? "…" : "·",
        });
        row.createEl("span", { text: label });
        if (i === step && prog.detail)
          row.createEl("small", { text: prog.detail });
      });
      if (prog.stalled)
        progress.createEl("p", {
          cls: "sb-insp-stall",
          text: "AI 超过 2 分钟没有返回，可能卡住了。可取消后重试，或换一个模型。",
        });
      const attention =
        prog.attention ||
        this.inspirationAttention()?.kind === "action-required";
      if (attention)
        progress.createEl("p", {
          cls: "sb-insp-stall",
          text: "AI 正在等待你处理（可能是权限确认、登录或工具调用）。点“打开对话处理”，处理完后会自动继续。",
        });
      const actions = wrap.createDiv({ cls: "brain-actions" });
      if (attention)
        button(actions, "打开对话处理", async () => {
          const id = this.inspirationConvId();
          if (id) await this.cl().api.openSession(id, { focus: true });
          else new Notice("AI 会话还没有建立，请稍等");
        });
      button(actions, "取消本次解析", () => this.cancelInspiration());
      return;
    }
    if (st.status === "error") {
      wrap.createEl("p", {
        cls: "sb-plan-note",
        text: st.error || "解析失败",
      });
      button(wrap, "重新解析", () => this.inspirationBox(w, st.link));
      return;
    }
    const meta = st.meta || {},
      source = wrap.createDiv({ cls: "sb-insp-source" });
    if (meta.cover) {
      const img = source.createEl("img", {
        cls: "sb-insp-cover",
        attr: { src: meta.cover, alt: meta.title || "" },
      });
      img.onerror = () => img.remove();
    }
    const info = source.createDiv({ cls: "sb-insp-info" }),
      title = info.createEl("a", {
        cls: "sb-insp-title",
        text: meta.title || st.link,
        href: meta.url || st.link,
        attr: { target: "_blank", rel: "noopener noreferrer" },
      });
    info.createEl("small", {
      cls: "sb-insp-meta",
      text: [meta.platform, meta.author, meta.time ? String(meta.time).slice(0, 10) : ""]
        .filter(Boolean)
        .join(" · "),
    });
    if (st.summary)
      wrap.createEl("p", {
        cls: "sb-insp-summary" + (expanded ? "" : " is-compact"),
        text: st.summary,
      });
    if (!expanded) {
      if (st.why?.length || st.directions?.length)
        wrap.createEl("small", {
          cls: "sb-fold-hint",
          text:
            (st.why?.length || 0) +
            " 个为什么 · " +
            (st.directions?.length || 0) +
            " 个思考方向 · 点右上角查看详情页",
        });
      const compactActions = wrap.createDiv({
        cls: "brain-actions sb-insp-actions",
      });
      button(compactActions, "打开笔记", () => this.open(st.notePath));
      if (meta.url) link(compactActions, "打开视频", meta.url);
      return;
    }
    if (st.why?.length) {
      wrap.createEl("div", { cls: "sb-insp-label", text: "为什么" });
      const ol = wrap.createEl("ol", { cls: "sb-insp-why" });
      for (const q of st.why) ol.createEl("li", { text: q });
    }
    if (st.directions?.length) {
      wrap.createEl("div", { cls: "sb-insp-label", text: "思考方向" });
      const list = wrap.createDiv({ cls: "sb-insp-dirs" }),
        boxes = [];
      st.directions.forEach((d, i) => {
        const label = list.createEl("label", { cls: "sb-insp-dir" }),
          cb = label.createEl("input", { attr: { type: "checkbox" } }),
          body = label.createDiv({ cls: "sb-insp-dir-body" });
        cb.checked = (st.selected || []).includes(i);
        boxes.push(cb);
        body.createEl("span", {
          cls: "sb-insp-dir-title",
          text: d.title,
        });
        if (d.detail)
          body.createEl("small", { text: d.detail });
      });
      button(
        wrap,
        "保留选中方向",
        async () => {
          const selected = boxes
            .map((b, i) => (b.checked ? i : -1))
            .filter((i) => i >= 0);
          const f = this.app.vault.getAbstractFileByPath(st.notePath);
          if (f)
            await this.app.vault.process(f, (s) =>
              changeSection(s, "## 已保留方向", () =>
                selected.length
                  ? selected.map(
                      (i) =>
                        "- " +
                        st.directions[i].title +
                        (st.directions[i].detail
                          ? " — " + st.directions[i].detail
                          : ""),
                    )
                  : ["（暂无）"],
              ),
            );
          this.state.inspiration = { ...st, selected };
          await this.save();
          this.signal();
          new Notice(
            selected.length
              ? "已保留 " + selected.length + " 个思考方向"
              : "已取消保留方向",
          );
        },
      );
    }
    if (st.related?.length) {
      wrap.createEl("div", { cls: "sb-insp-label", text: "关联笔记" });
      const chips = wrap.createDiv({ cls: "sb-insp-related" });
      for (const n of st.related) {
        const a = chips.createEl("a", {
          cls: "sb-insp-related-link",
          text: n.title,
          href: "#",
        });
        a.onclick = (e) => {
          e.preventDefault();
          this.app.workspace.openLinkText(n.title, "", false);
        };
      }
    }
    const actions = wrap.createDiv({ cls: "brain-actions sb-insp-actions" });
    button(actions, "打开笔记", () => this.open(st.notePath));
    button(actions, "重新解析", () => this.inspirationBox(w, st.link));
    if (meta.url) link(actions, "打开视频", meta.url);
  }
  bindTaskCheck(check, text, date, w) {
    check.onchange = async () => {
      try {
        const f = await this.weekFile(w);
        await this.app.vault.process(f, (s) =>
          changeSection(s, head(date), (lines) => {
            const i = lines.findIndex(
              (l) => l.trim() === "- [ ] " + text,
            );
            if (i < 0) throw Error("任务已变化，请刷新");
            lines[i] = "- [x] " + text;
            return lines;
          }),
        );
        this.signal();
      } catch (e) {
        check.checked = false;
        new Notice(errorMsg(e));
      }
    };
  }
  renderTodayTaskBoard(box, note, w, today, limit = Infinity) {
    const details = archivedPlanDetails(note),
      rows = taskRowsDetailed(note, head(today)).map((t) => ({
        ...t,
        detail: t.detail || details.get(t.text) || "",
      })),
      pending = rows.filter((t) => !t.done),
      done = rows.filter((t) => t.done),
      shown = pending.slice(0, limit);
    if (!pending.length) {
      box.createEl("p", {
        cls: "sb-empty",
        text: done.length
          ? "今天的任务都完成了 ✓"
          : "今天还没有安排，点 ＋ 或导入文档让 AI 安排。",
      });
    } else {
      const list = box.createDiv({ cls: "sb-task-list" });
      for (const t of shown) {
        const item = list.createEl("label", { cls: "sb-task-item" }),
          check = item.createEl("input", { attr: { type: "checkbox" } }),
          body = item.createDiv({ cls: "sb-task-body" });
        body.createEl("div", { cls: "sb-task-title", text: t.text });
        if (t.detail)
          body.createEl("div", { cls: "sb-task-detail", text: t.detail });
        this.bindTaskCheck(check, t.text, today, w);
      }
      if (pending.length > shown.length)
        box.createEl("small", {
          cls: "sb-fold-hint",
          text: "还有 " + (pending.length - shown.length) + " 项 · 点右上角展开",
        });
    }
    return { pending: pending.length, done: done.length, hidden: 0 };
  }
  renderWeekTaskBoard(box, note, w, today, compact = false) {
    const details = archivedPlanDetails(note),
      detailOf = (t) => t.detail || details.get(t.text) || "",
      goalRows = taskRowsDetailed(note, head("week")).map((t) => ({
        ...t,
        detail: detailOf(t),
      })),
      pendingGoals = goalRows.filter((t) => !t.done),
      groups = [],
      doneRows = [];
    if (compact) {
      const rows = taskRowsDetailed(note, head(today)).map((t) => ({
          ...t,
          detail: detailOf(t),
        })),
        pending = rows.filter((t) => !t.done),
        done = rows.filter((t) => t.done),
        list = box.createDiv({ cls: "sb-task-list" });
      if (!pending.length)
        box.createEl("p", {
          cls: "sb-empty",
          text: done.length
            ? "今天的任务都完成了 ✓ · 展开可看完整周计划"
            : "今天暂无任务 · 展开可看完整周计划",
        });
      else
        for (const t of pending) {
          const item = list.createEl("label", { cls: "sb-task-item" }),
            check = item.createEl("input", { attr: { type: "checkbox" } }),
            body = item.createDiv({ cls: "sb-task-body" }),
            line = body.createDiv({ cls: "sb-plan-task-line" }),
            time = taskClock(t.text);
          if (time) line.createEl("span", { cls: "sb-task-time", text: time });
          line.createEl("span", { cls: "sb-task-title", text: t.text });
          this.bindTaskCheck(check, t.text, today, w);
        }
      if (done.length) {
        const strip = box.createDiv({ cls: "sb-done-strip" }),
          label = strip.createEl("span", {
            cls: "sb-done-label",
            text: "今日成果",
          });
        for (const t of done) {
          const chip = strip.createEl("span", { cls: "sb-done-chip" });
          chip.setText("✓ " + t.text);
          if (t.detail) chip.title = t.detail;
        }
      }
      return { pending: pending.length, done: done.length, hidden: 0 };
    }
    let hidden = 0;
    for (const d of w.days) {
      const rows = taskRowsDetailed(note, head(d)).map((t) => ({
        ...t,
        detail: detailOf(t),
      }));
      if (d < today) {
        hidden += rows.filter((t) => !t.done).length;
        for (const t of rows) if (t.done) doneRows.push({ ...t, date: d });
        continue;
      }
      const pending = rows.filter((t) => !t.done);
      if (pending.length) groups.push({ date: d, rows: pending });
      for (const t of rows) if (t.done) doneRows.push({ ...t, date: d });
    }
    for (const t of goalRows) if (t.done) doneRows.push({ ...t, date: "week" });
    const table = box.createDiv({ cls: "sb-week-table" });
    const addGroup = (label, rows, date, goal = false) => {
      const g = table.createDiv({
          cls: "sb-week-group" + (goal ? " is-goal" : ""),
        }),
        headRow = g.createDiv({ cls: "sb-week-head" });
      headRow.createEl("span", {
        cls: "sb-week-date" + (date === today ? " is-today" : ""),
        text: label,
      });
      if (date === today)
        headRow.createEl("span", { cls: "sb-week-kind is-today", text: "今天" });
      for (const t of rows) {
        const item = g.createEl("label", { cls: "sb-task-item" }),
          check = item.createEl("input", { attr: { type: "checkbox" } }),
          body = item.createDiv({ cls: "sb-task-body" }),
          line = body.createDiv({ cls: "sb-plan-task-line" }),
          time = taskClock(t.text);
        if (time) line.createEl("span", { cls: "sb-task-time", text: time });
        line.createEl("span", { cls: "sb-task-title", text: t.text });
        this.bindTaskCheck(check, t.text, date, w);
      }
      return g;
    };
    if (pendingGoals.length) addGroup("本周目标", pendingGoals, "week", true);
    for (const grp of groups)
      addGroup(planDateLabel(grp.date, grp.date), grp.rows, grp.date);
    if (!pendingGoals.length && !groups.length)
      table.createEl("p", {
        cls: "sb-empty",
        text: "本周还没有待办任务，点 ＋ 或导入文档让 AI 安排。",
      });
    if (doneRows.length) {
      const strip = box.createDiv({ cls: "sb-done-strip" }),
        label = strip.createEl("span", { cls: "sb-done-label", text: "成果" });
      for (const t of doneRows) {
        const chip = strip.createEl("span", { cls: "sb-done-chip" });
        chip.setText("✓ " + t.text);
        if (t.detail) chip.title = t.detail;
      }
    }
    return {
      pending:
        pendingGoals.length +
        groups.reduce((n, g) => n + g.rows.length, 0),
      done: doneRows.length,
      hidden,
    };
  }
  async refresh(key) {
    return this.once("fetch:" + key, async () => {
      const old = this.cache[key];
      let data;
      if (key === "ranking") {
        const items = parseRanking(await web(AA + "/leaderboards/models")),
          at = new Date().toISOString(),
          day = localDay(new Date());
        const history = { ...(old?.history || {}) };
        history[day] = items.map((x, i) => ({
          slug: x.slug,
          rank: i + 1,
          score: x.score,
        }));
        for (const d of Object.keys(history).sort().slice(0, -90))
          delete history[d];
        data = { at, items, history };
      } else if (key === "videos") data = await getVideoFeed(this.state);
      else data = await getFeed(this.state);
      await writeAtomic(path.join(this.cacheDir, key + ".json"), data);
      this.cache[key] = data;
      if (this.errors) delete this.errors[key];
      this.signal();
      if (key === "feed" && this.state.autoArticles !== false)
        this.autoArticles(data).catch(() => {});
      return data;
    });
  }
  async modelNote(row) {
    const fn = "模型档案/" + row.slug + ".md";
    let f = this.app.vault.getAbstractFileByPath(fn);
    if (!f) {
      let release = "待补录",
        related = [];
      try {
        const html = await web(row.url);
        const clean = html.replace(/\\"/g, '"');
        const releases = [
          ...clean.matchAll(
            /"slug":"([^"]+)","name":"([^"]+)","releaseDate":"(\d{4}-\d{2}-\d{2})"/g,
          ),
        ].map((m) => ({ slug: m[1], name: m[2], date: m[3] }));
        release = releases.find((x) => x.slug === row.slug)?.date || release;
        const family = row.name.split(/[ -]/)[0].toLowerCase();
        related = [
          ...new Map(
            releases
              .filter(
                (x) =>
                  x.name.toLowerCase().startsWith(family + " ") ||
                  x.slug.startsWith(family + "-"),
              )
              .filter((x) => x.slug !== row.slug && x.date <= release)
              .map((x) => [x.slug, x]),
          ).values(),
        ]
          .sort((a, b) => b.date.localeCompare(a.date))
          .slice(0, 5);
      } catch {}
      f = await this.ensure(
        fn,
        "# " +
          row.name +
          "\n\n开发机构：" +
          row.org +
          "\n\n发布日期：" +
          release +
          "\n\n## 系列历史\n\n" +
          (related.length
            ? related
                .map(
                  (x) =>
                    "- " +
                    x.date +
                    " · [" +
                    x.name +
                    "](" +
                    AA +
                    "/models/" +
                    x.slug +
                    ")",
                )
                .join("\n")
            : "参见下方模型资料，亦可在此补充重要版本。") +
          "\n\n[模型资料与评测](" +
          row.url +
          ")\n\n## 我的实测\n",
      );
    }
    await this.open(f.path);
  }
  getClaudianPlugin() {
    return (
      this.app.plugins?.getPlugin?.("realclaudian") ||
      this.app.plugins?.getPlugin?.("claudian") ||
      null
    );
  }
  cl() {
    const c = this.getClaudianPlugin();
    if (!c?.api || !c?.chatHost?.createConversation)
      throw Error("未检测到兼容的 Claudian 插件。你可直接使用任意主流 API 接口，或在设置中安装 Claudian。");
    return c;
  }
  async session(file, kind, model, w, card = null, effort = "") {
    return this.once(
      "session:" +
        file +
        ":" +
        model +
        ":" +
        kind +
        ":" +
        (card || "") +
        ":" +
        (effort || ""),
      async () => {
        const c = this.cl();
        let entry = Object.entries(this.state.bindings).find(
          ([, b]) =>
            b.file === file &&
            b.model === model &&
            b.kind === kind &&
            (b.card || null) === card &&
            !b.pending &&
            (!b.effort || b.effort === effort),
        );
        if (entry) return entry[0];
        const providerId = model.includes(":")
          ? model.split(":")[0]
          : "deepseek";
        const conv = await c.chatHost.createConversation({
          providerId,
          selectedModel: model,
          linkedContentPath: kind === "inspiration" ? undefined : file,
        });
        this.state.bindings[conv.id] = {
          file,
          kind,
          model,
          days: w?.days,
          card,
          effort,
        };
        await this.save();
        await c.chatHost.renameConversation(
          conv.id,
          file.split("/").pop().replace(/\.md$/, ""),
        );
        return conv.id;
      },
    );
  }
  async recover(all = false) {
    if (!this.getClaudianPlugin()?.chatHost) return;
    for (const [id, b] of Object.entries(this.state.bindings))
      if (all || b.file === week().file || b.pending) await this.sync(id);
    if (all) new Notice("已核对绑定会话");
  }
  async sync(id) {
    return this.once("sync:" + id, async () => {
      const b = this.state.bindings[id],
        c = this.cl();
      if (!b) return;
      const f = this.app.vault.getAbstractFileByPath(b.file);
      if (!f) return;
      const conv = await c.chatHost.getConversationById(id);
      if (!conv) return;
      const msgs = conv.messages.filter(
        (m) =>
          ["assistant", "user"].includes(m.role) &&
          !m.isRebuiltContext &&
          !m.isAutomaticResponse &&
          !m.isInterrupt &&
          liveText(m).trim(),
      );
      const answer = [...msgs].reverse().find((m) => m.role === "assistant");
      let draft = null;
      const transform = (s) => {
        let out = s;
        for (const m of msgs) {
          out = archive(
            out,
            id + ":" + m.id,
            m.role,
            liveText(m),
            conv.selectedModel || b.model,
            m.timestamp,
          );
        }
        if (b.kind === "article" && answer && b.lastAnswer !== answer.id) {
          out = changeSection(out, "## 中文解读", () => [
            safeArticle(liveText(answer)),
          ]);
        }
        return out;
      };
      const before = await this.app.vault.read(f);
      if (transform(before) !== before)
        await this.app.vault.process(f, transform);
      if (answer && b.kind === "plan") {
        draft = proposal(liveText(answer), b);
        if (draft.length && b.lastAnswer !== answer.id)
          this.state.drafts[b.file] = {
            items: draft,
            source: id + ":" + answer.id,
          };
      }
      if (
        answer &&
        b.kind === "cardplan" &&
        b.card &&
        b.lastAnswer !== answer.id
      )
        await this.setCardPlan(b.card, liveText(answer), b, {
          engine: "local",
          model: conv.selectedModel || b.model,
        });
      if (
        answer &&
        b.kind === "inspiration" &&
        b.lastAnswer !== answer.id
      )
        await this.finishInspiration(f, liveText(answer));
      b.lastAnswer = answer?.id;
      if (answer && msgs.at(-1)?.role === "assistant") b.pending = false;
      await this.save();
      this.signal();
    });
  }
  migrateLegacyProfile() {
    if (!Array.isArray(this.state.apiProfiles)) this.state.apiProfiles = [];
    if (!this.state.apiProfiles.length && this.state.base && this.state.model && this.llm) {
      const legacy = this.llm.sanitizeProfile({
        id: "legacy",
        name: "已迁移 API 接口",
        baseUrl: this.state.base,
        model: this.state.model,
      });
      this.state.apiProfiles.push(legacy);
      if (!this.state.activeProfileId) this.state.activeProfileId = legacy.id;
    }
  }
  apiProfiles() {
    return Array.isArray(this.state.apiProfiles) ? this.state.apiProfiles : [];
  }
  getProfileById(id) {
    const list = this.apiProfiles();
    return (
      (id && list.find((p) => p.id === id)) ||
      (this.state.activeProfileId && list.find((p) => p.id === this.state.activeProfileId)) ||
      list.find((p) => p.enabled !== false) ||
      null
    );
  }
  getSecretForProfile(profile) {
    if (!profile) return "";
    const ss = this.app.secretStorage;
    if (ss?.getSecret) {
      const k = ss.getSecret(this.llm ? this.llm.secretKeyName(profile.id) : "second-brain-key-" + profile.id);
      if (k) return k;
      if (profile.id === "legacy") {
        const legacy = ss.getSecret("second-brain-model-key");
        if (legacy) return legacy;
      }
    }
    if (profile.envVar && process.env[profile.envVar]) return process.env[profile.envVar];
    if (process.env.SB_MODEL_KEY) return process.env.SB_MODEL_KEY;
    if (this.llm?.isDeepSeekUrl?.(profile.baseUrl) && process.env.DEEPSEEK_API_KEY) {
      return process.env.DEEPSEEK_API_KEY;
    }
    return "";
  }
  setSecretForProfile(profileId, key) {
    const value = String(key || "").trim();
    if (!value) return false;
    const ss = this.app.secretStorage;
    if (!ss?.setSecret) {
      new Notice("当前 Obsidian 版本不支持安全密钥库，请改用环境变量（如 DEEPSEEK_API_KEY 或 SB_MODEL_KEY）", 8000);
      return false;
    }
    const name = this.llm ? this.llm.secretKeyName(profileId) : "second-brain-key-" + profileId;
    ss.setSecret(name, value);
    return true;
  }
  clearSecretForProfile(profileId) {
    const ss = this.app.secretStorage;
    const name = this.llm ? this.llm.secretKeyName(profileId) : "second-brain-key-" + profileId;
    try {
      if (ss?.setSecret) ss.setSecret(name, "");
    } catch {}
  }
  findDeepSeekApiKey() {
    for (const p of this.apiProfiles()) {
      if (p.enabled === false) continue;
      if (p.preset === "deepseek" || this.llm?.isDeepSeekUrl?.(p.baseUrl)) {
        const k = this.getSecretForProfile(p);
        if (k) return k;
      }
    }
    return process.env.DEEPSEEK_API_KEY || "";
  }
  hasAnyConfiguredModel() {
    return this.modelChoices().length > 0;
  }
  async callApi(messages, profileOrId = null) {
    if (!this.llm) throw Error("缺少 llm-providers.cjs 模块，请重新安装插件");
    const profile =
      profileOrId && typeof profileOrId === "object"
        ? profileOrId
        : this.getProfileById(profileOrId);
    if (!profile) {
      throw Error("尚未配置任何模型 API 接口，请先点击顶部「接入模型」");
    }
    const apiKey = this.getSecretForProfile(profile);
    const req = this.llm.buildChatRequest(profile, messages, apiKey);
    const r = await requestUrl({ ...req, throw: false });
    if (r.status >= 400) {
      throw Error(this.llm.extractApiError(r.status, r.json, r.text));
    }
    const answer = this.llm.parseChatResponse(profile.protocol, r.json);
    if (typeof answer !== "string" || !answer.trim()) {
      throw Error("模型返回了空回复，请检查模型 ID 或接口协议");
    }
    return answer;
  }
  async testProfileConnection(profile, rawKey = "") {
    if (!this.llm) throw Error("缺少 llm-providers.cjs 模块");
    const key = String(rawKey || "").trim() || this.getSecretForProfile(profile);
    const start = Date.now();
    const req = this.llm.buildChatRequest(
      profile,
      [{ role: "user", content: "请只回复 OK" }],
      key,
    );
    const r = await requestUrl({ ...req, throw: false });
    if (r.status >= 400) {
      throw Error(this.llm.extractApiError(r.status, r.json, r.text));
    }
    const reply = this.llm.parseChatResponse(profile.protocol, r.json);
    return { latencyMs: Date.now() - start, reply: reply.slice(0, 60) };
  }
  async fetchModelsForProfile(profile, rawKey = "") {
    if (!this.llm) throw Error("缺少 llm-providers.cjs 模块");
    const key = String(rawKey || "").trim() || this.getSecretForProfile(profile);
    const req = this.llm.buildModelsRequest(profile, key);
    const r = await requestUrl({ ...req, throw: false });
    if (r.status >= 400) {
      throw Error(this.llm.extractApiError(r.status, r.json, r.text));
    }
    return this.llm.parseModelsResponse(profile.protocol, r.json);
  }
  async runModel({
    file,
    kind,
    w,
    prompt,
    engine,
    model,
    effort = "",
    background = false,
    card = null,
  }) {
    const useApi = engine === "api" || isApiChoice(model);
    if (!useApi) {
      const id = await this.session(file.path, kind, model, w, card, effort);
      await this.applyEffortToSession(id, model, effort);
      this.state.bindings[id].pending = true;
      await this.save();
      if (!background) await this.cl().api.openSession(id, { focus: true });
      await this.cl().api.send(id, { text: prompt });
      new Notice("已发送；本轮完成后将自动归档");
      return;
    }
    const profile = this.getProfileById(apiProfileIdOf(model));
    if (!profile) {
      this.openModelWizard();
      throw Error("尚未配置模型 API 接口，已打开「模型接入向导」");
    }
    const uid = crypto.randomUUID(),
      name = profile.name + " / " + profile.model;
    const prior = await this.app.vault.read(file);
    const previous = section(prior, "## 与 AI 商讨");
    const context = previous.lines
      .slice(previous.start + 1, previous.end)
      .join("\n")
      .slice(-22000);
    await this.app.vault.process(file, (s) =>
      archive(s, uid + "u", "user", prompt, name),
    );
    const result = await this.callApi(
      [
        ...(context.trim()
          ? [
              {
                role: "user",
                content: "以下是本笔记的历史讨论，作为背景：\n" + context,
              },
            ]
          : []),
        { role: "user", content: prompt },
      ],
      profile,
    );
    await this.app.vault.process(file, (s) => {
      let out = archive(s, uid + "a", "assistant", result, name);
      return kind === "article"
        ? changeSection(out, "## 中文解读", () => [safeArticle(result)])
        : out;
    });
    if (w && kind !== "cardplan") {
      const items = proposal(result, w);
      if (items.length) {
        this.state.drafts[file.path] = { items, source: uid };
        await this.save();
      }
    }
    if (kind === "cardplan" && card)
      await this.setCardPlan(card, result, w, {
        engine: "api",
        model: name,
      });
    if (kind === "inspiration") await this.finishInspiration(file, result);
    this.signal();
    new Notice("回复已写入 " + file.basename);
  }
  models() {
    return this.modelChoices()
      .filter((x) => x.kind === "claudian")
      .map((x) => x.value);
  }
  modelChoices() {
    const out = [];
    // 1. Auto-discover ALL enabled Claudian providers (not hardcoded to a single vendor)
    const c = this.getClaudianPlugin();
    const settings = c?.chatHost?.settings || c?.settings || {};
    const providerConfigs = settings.providerConfigs || {};
    for (const [providerId, cfg] of Object.entries(providerConfigs)) {
      if (!cfg || cfg.enabled === false) continue;
      const iconFor = (pid) =>
        /claude/i.test(pid)
          ? "claude"
          : /codex|openai/i.test(pid)
            ? "codex"
            : /gemini|antigravity/i.test(pid)
              ? "gemini"
              : /grok|xai/i.test(pid)
                ? "grok"
                : /deepseek/i.test(pid)
                  ? "deepseek"
                  : "api";
      let added = 0;
      for (const m of cfg.selectedModels || []) {
        if (!m || !m.encodedId || m.available === false) continue;
        const pName = m.providerName || m.provider || providerId;
        out.push({
          value: m.encodedId,
          kind: "claudian",
          providerId,
          provider: pName,
          providerKey: m.provider || providerId,
          label: m.label || m.id || m.encodedId,
          id: m.id || m.encodedId,
          reasoning: (m.reasoning || []).map((r) => ({
            id: r.id,
            name: r.name || r.id,
            description: r.description || "",
          })),
          icon: iconFor(m.provider || providerId),
          badge: String(pName).slice(0, 3).toUpperCase(),
          available: true,
        });
        added++;
      }
      if (!added) {
        for (const id of cfg.visibleModels || []) {
          if (!id) continue;
          out.push({
            value: id,
            kind: "claudian",
            providerId,
            provider: providerId,
            providerKey: providerId,
            label: id,
            id,
            reasoning: [],
            icon: iconFor(providerId),
            badge: String(providerId).slice(0, 3).toUpperCase(),
            available: true,
          });
        }
      }
    }
    // 2. Append ALL enabled user-configured API profiles
    for (const p of this.apiProfiles()) {
      if (p.enabled === false) continue;
      out.push({
        value: "api:" + p.id,
        kind: "api",
        profileId: p.id,
        providerId: "api",
        provider: p.name,
        providerKey: p.preset || "custom",
        protocol: p.protocol,
        baseUrl: p.baseUrl,
        label: p.model || p.name,
        id: p.model || p.id,
        reasoning: [],
        icon: p.icon || "api",
        badge: p.badge || "API",
        hasKey: p.keyRequired === false || Boolean(this.getSecretForProfile(p)),
        available: true,
      });
    }
    return out;
  }
  currentChoice(list) {
    if (!list.length) return null;
    const find = (v) => list.find((x) => x.value === v);
    if (this.state.chatChoice && find(this.state.chatChoice))
      return find(this.state.chatChoice);
    if (this.state.activeProfileId && find("api:" + this.state.activeProfileId))
      return find("api:" + this.state.activeProfileId);
    if (this.state.engine === "api")
      return list.find((x) => x.kind === "api") || list[0];
    const c = this.getClaudianPlugin(),
      last = (c?.chatHost?.settings || c?.settings)?.lastSelectedChatModel
        ?.model;
    if (last && find(last)) return find(last);
    return list[0];
  }
  effortFor(m) {
    if (!m || m.kind === "api") return "";
    const ids = (m.reasoning || []).map((r) => r.id),
      c = this.getClaudianPlugin(),
      settings = c?.chatHost?.settings || c?.settings || {},
      pid = m.providerId || "deepseek",
      pref =
        settings.providerConfigs?.[pid]?.preferredReasoningByModel?.[m.value] ||
        settings.savedProviderEffort?.[pid],
      saved = this.state.efforts?.[m.value];
    return (
      [saved, pref].find((x) => x && ids.includes(x)) ||
      (ids.includes("high") ? "high" : ids[0] || "")
    );
  }
  providerIconEl(parent, icon, badgeText = "API") {
    if (icon === "api" || !PROVIDER_ICONS[icon]) {
      return parent.createEl("span", {
        cls: "sb-provider-icon sb-provider-badge",
        text: badgeText || "API",
      });
    }
    const data = PROVIDER_ICONS[icon],
      color =
        icon === "deepseek"
          ? "#4D6BFE"
          : icon === "claude"
            ? "#D97757"
            : icon === "codex"
              ? "#111111"
              : icon === "gemini"
                ? "#4285F4"
                : "#b06c1b",
      svg = parent.createSvg("svg", {
        cls: "sb-provider-icon",
        attr: { viewBox: data.viewBox, "aria-hidden": "true" },
      });
    svg.setAttribute("style", "color:" + color);
    const p = svg.createSvg("path");
    p.setAttribute("d", data.path);
    p.setAttribute("fill", "currentColor");
    return svg;
  }
  modelBox(el) {
    const list = this.modelChoices(),
      wrap = el.createDiv({ cls: "sb-model-picker" }),
      title = wrap.createDiv({ cls: "sb-model-title" });
    title.createEl("span", { text: "执行模型" });
    const actions = title.createDiv({ cls: "sb-model-title-actions" });
    const addBtn = button(actions, "＋ 接入模型", () => this.openModelWizard());
    addBtn.addClass("sb-mini-btn");
    const impBtn = button(actions, "导入", () => this.openImportExportModal());
    impBtn.addClass("sb-mini-btn");

    if (!list.length) {
      const empty = wrap.createDiv({ cls: "sb-setup-callout" });
      empty.createEl("strong", { text: "尚未配置可用模型" });
      empty.createEl("p", {
        text: "选一个服务商预设（DeepSeek / OpenAI / Claude / Gemini / 硅基流动 / OpenRouter / Ollama 等），填入 Key 即可开始规划。",
      });
      const row = empty.createDiv({ cls: "brain-actions" });
      button(row, "1 分钟接入模型", () => this.openModelWizard(), true);
      button(row, "导入 JSON / .env", () => this.openImportExportModal());
      return {
        get value() {
          return "";
        },
        get effort() {
          return "";
        },
        get choice() {
          return null;
        },
      };
    }

    const listEl = wrap.createDiv({ cls: "sb-model-list" }),
      effortEl = wrap.createDiv({ cls: "sb-effort-row" }),
      routeEl = wrap.createDiv({ cls: "sb-model-route" });
    let choice = this.currentChoice(list) || list[0],
      effort = this.effortFor(choice);
    const rows = new Map(),
      name = "sb-model-" + Math.random().toString(36).slice(2),
      effortLabel = (m, id) =>
        (m.reasoning || []).find((r) => r.id === id)?.name || id || "默认",
      updateRoute = () => {
        if (choice.kind === "api") {
          const keyHint = choice.hasKey === false ? " · ⚠ 未填 Key" : "";
          routeEl.setText(
            "路由：API · " +
              (choice.protocol || "openai-chat") +
              " · " +
              String(choice.baseUrl || "").replace(/\/+$/, "") +
              " / " +
              choice.id +
              keyHint,
          );
        } else {
          routeEl.setText(
            "路由：Claudian · " +
              choice.provider +
              " / " +
              choice.id +
              (effort ? " · 思考强度 " + effortLabel(choice, effort) : ""),
          );
        }
      },
      renderEffort = () => {
        effortEl.empty();
        effortEl.createEl("span", {
          cls: "sb-effort-label",
          text: "思考强度",
        });
        if (choice.kind === "api") {
          effortEl.createEl("span", {
            cls: "sb-effort-hint",
            text: "API 模式跟随服务商默认值",
          });
          return;
        }
        if (!choice.reasoning.length) {
          effortEl.createEl("span", {
            cls: "sb-effort-hint",
            text: "该模型无思考强度选项",
          });
          return;
        }
        for (const r of choice.reasoning) {
          const b = effortEl.createEl("button", {
            cls: "sb-effort-btn" + (r.id === effort ? " is-active" : ""),
            text: r.name,
            attr: { type: "button" },
          });
          if (r.description) b.title = r.description;
          b.onclick = () => {
            effort = r.id;
            renderEffort();
            updateRoute();
          };
        }
      },
      render = () => {
        for (const [value, row] of rows) {
          row.row.classList.toggle("is-selected", value === choice.value);
          row.radio.checked = value === choice.value;
        }
        renderEffort();
        updateRoute();
      };
    for (const m of list) {
      const row = listEl.createEl("label", { cls: "sb-model-option" }),
        radio = row.createEl("input", {
          attr: { type: "radio", name, value: m.value },
        });
      this.providerIconEl(row, m.icon, m.badge);
      const text = row.createDiv({ cls: "sb-model-text" });
      text.createEl("span", { cls: "sb-model-name", text: m.label });
      text.createEl("span", {
        cls: "sb-model-provider",
        text:
          m.kind === "api"
            ? "API · " + m.provider + (m.hasKey === false ? "（未填 Key）" : "")
            : "Claudian · " + m.provider,
      });
      rows.set(m.value, { row, radio });
      radio.onchange = () => {
        if (!radio.checked) return;
        choice = m;
        effort = this.effortFor(m);
        render();
      };
    }
    render();
    return {
      get value() {
        return choice.value;
      },
      get effort() {
        return effort;
      },
      get choice() {
        return choice;
      },
    };
  }
  engineBox(el) {
    return this.modelBox(el);
  }
  async setClaudianEffort(model, effort) {
    if (!model || !effort) return;
    const c = this.getClaudianPlugin(),
      host = c?.chatHost,
      ph = c?.providerHost,
      mutate = host?.mutateSettings
        ? host.mutateSettings.bind(host)
        : ph?.mutateSettings
          ? ph.mutateSettings.bind(ph)
          : null;
    if (!mutate) return;
    const providerId = model.includes(":") ? model.split(":")[0] : "deepseek";
    try {
      await mutate((s) => {
        s.savedProviderEffort = {
          ...(s.savedProviderEffort || {}),
          [providerId]: effort,
        };
        const cfg = (s.providerConfigs ||= {})[providerId];
        if (!cfg) return;
        cfg.preferredReasoningByModel = {
          ...(cfg.preferredReasoningByModel || {}),
          [model]: effort,
        };
      });
      try {
        c.chatViews?.refreshModelSelector?.(providerId);
      } catch {}
    } catch {}
  }
  async applyEffortToSession(id, model, effort) {
    if (!id || !effort) return;
    const c = this.getClaudianPlugin();
    try {
      const conv = await c?.chatHost?.getConversationById?.(id),
        providerId =
          conv?.providerId ||
          (model.includes(":") ? model.split(":")[0] : "deepseek"),
        selected = conv?.selectedModel || model,
        runtimes = c?.chatHost?.sessionRuntimes;
      if (runtimes?.ensure) {
        const rt = await runtimes.ensure({
          conversationId: id,
          providerId,
          draftModel: null,
        });
        rt?.reasoningSelections?.set(providerId + ":" + selected, effort);
      }
    } catch {}
  }
  async rememberModel(sel) {
    if (!sel || !sel.value) return;
    if (isApiChoice(sel.value)) {
      this.state.engine = "api";
      this.state.activeProfileId = apiProfileIdOf(sel.value);
    } else {
      this.state.engine = "local";
      if (sel.effort) {
        this.state.efforts ||= {};
        this.state.efforts[sel.value] = sel.effort;
        await this.setClaudianEffort(sel.value, sel.effort);
      }
    }
    this.state.chatChoice = sel.value;
    await this.save();
  }
  openModelWizard(editProfile = null) {
    if (!this.llm) {
      new Notice("缺少 llm-providers.cjs 模块");
      return;
    }
    const isEdit = Boolean(editProfile);
    this.modal(isEdit ? "编辑模型接口" : "接入模型接口（向导）", (el, m) => {
      el.addClass("sb-wizard");
      const presets = this.llm.PRESETS;
      let curPreset = this.llm.getPreset(editProfile?.preset || "deepseek");

      const presetRow = el.createDiv({ cls: "sb-field-group" });
      presetRow.createEl("label", { cls: "sb-label", text: "1. 选择服务商预设" });
      const presetSel = presetRow.createEl("select", { cls: "sb-wide dropdown" });
      for (const p of presets) {
        const o = presetSel.createEl("option", { value: p.id, text: p.name });
        if (p.id === curPreset.id) o.selected = true;
      }

      const nameInput = field(el, "显示名称", editProfile?.name || curPreset.name);
      const protoRow = el.createDiv({ cls: "sb-field-group" });
      protoRow.createEl("label", { cls: "sb-label", text: "接口协议" });
      const protoSel = protoRow.createEl("select", { cls: "sb-wide dropdown" });
      for (const proto of this.llm.PROTOCOLS) {
        const o = protoSel.createEl("option", { value: proto.id, text: proto.label });
        if (proto.id === (editProfile?.protocol || curPreset.protocol)) o.selected = true;
      }
      const baseInput = field(
        el,
        "Base URL（基础地址，无需手填 /chat/completions）",
        editProfile?.baseUrl || curPreset.baseUrl,
      );
      const keyRow = el.createDiv({ cls: "sb-field-group" });
      const keyLabel = keyRow.createEl("label", {
        cls: "sb-label",
        text: "2. API Key（安全存于 Obsidian 本机密钥库，不会写入 data.json）",
      });
      const keyInput = keyRow.createEl("input", {
        cls: "sb-wide",
        attr: {
          type: "password",
          autocomplete: "off",
          placeholder: isEdit && this.getSecretForProfile(editProfile)
            ? "已保存密钥（留空保留原密钥）"
            : "粘贴你的 API Key，本地 Ollama/LM Studio 可留空",
        },
      });
      const docHint = keyRow.createEl("small", { cls: "sb-hint" });
      const modelRow = el.createDiv({ cls: "sb-field-group" });
      modelRow.createEl("label", {
        cls: "sb-label",
        text: "3. 模型 ID（可手填，也可先点「拉取模型」自动选择）",
      });
      const modelInput = modelRow.createEl("input", {
        cls: "sb-wide",
        attr: { type: "text", placeholder: curPreset.modelsHint || "例如 deepseek-chat" },
      });
      modelInput.value = editProfile?.model || curPreset.model || "";
      const fetchedSel = modelRow.createEl("select", { cls: "sb-wide dropdown" });
      fetchedSel.hidden = true;
      fetchedSel.onchange = () => {
        if (fetchedSel.value) modelInput.value = fetchedSel.value;
      };

      const statusBox = el.createEl("div", { cls: "sb-wizard-status" });
      const syncPresetHint = () => {
        docHint.empty();
        if (curPreset.docUrl) {
          docHint.appendText("获取 Key：");
          link(docHint, curPreset.docUrl, curPreset.docUrl);
        } else {
          docHint.appendText(curPreset.keyRequired ? "请输入该服务商的 API Key" : "本地服务无需 API Key");
        }
        keyLabel.setText(
          curPreset.keyRequired
            ? "2. API Key（安全存于 Obsidian 本机密钥库，不会写入 data.json）"
            : "2. API Key（本地服务可留空）",
        );
      };
      syncPresetHint();

      presetSel.onchange = () => {
        curPreset = this.llm.getPreset(presetSel.value);
        nameInput.value = curPreset.name;
        protoSel.value = curPreset.protocol;
        baseInput.value = curPreset.baseUrl;
        modelInput.value = curPreset.model;
        modelInput.placeholder = curPreset.modelsHint || "";
        fetchedSel.hidden = true;
        syncPresetHint();
      };

      const draftProfile = () =>
        this.llm.sanitizeProfile({
          id: editProfile?.id,
          name: nameInput.value.trim() || curPreset.name,
          preset: curPreset.id,
          protocol: protoSel.value,
          baseUrl: baseInput.value.trim(),
          model: modelInput.value.trim(),
          keyRequired: curPreset.keyRequired !== false && !this.llm.isLoopbackHost((() => { try { return new URL(baseInput.value.trim()).hostname; } catch { return ""; } })()),
          envVar: curPreset.envVar,
          icon: curPreset.icon,
          badge: curPreset.badge,
          enabled: true,
        }, curPreset.id);

      const btns = el.createDiv({ cls: "brain-actions sb-wizard-actions" });
      button(btns, "拉取模型", async () => {
        statusBox.setText("正在拉取模型列表…");
        const p = draftProfile();
        const models = await this.fetchModelsForProfile(p, keyInput.value.trim());
        if (!models.length) {
          statusBox.setText("连接成功，但接口未返回模型列表，请手动填写模型 ID。");
          return;
        }
        fetchedSel.empty();
        for (const id of models) {
          const o = fetchedSel.createEl("option", { value: id, text: id });
          if (id === modelInput.value.trim()) o.selected = true;
        }
        fetchedSel.hidden = false;
        if (!modelInput.value.trim()) modelInput.value = models[0];
        statusBox.setText("已拉取 " + models.length + " 个模型，可直接在下拉框中选择。");
      });
      button(btns, "测试连接", async () => {
        statusBox.setText("正在测试连接…");
        const p = draftProfile();
        const res = await this.testProfileConnection(p, keyInput.value.trim());
        statusBox.setText("连接成功（" + res.latencyMs + " ms）：" + (res.reply || "OK"));
      });
      button(
        btns,
        isEdit ? "保存修改" : "保存并设为默认",
        async () => {
          const p = draftProfile();
          if (!p.baseUrl) throw Error("请填写 Base URL");
          if (!p.model) throw Error("请填写或拉取模型 ID");
          this.llm.validateBaseUrl(p.baseUrl);
          if (keyInput.value.trim()) {
            this.setSecretForProfile(p.id, keyInput.value.trim());
          }
          const list = [...this.apiProfiles()];
          const idx = list.findIndex((x) => x.id === p.id);
          if (idx >= 0) list[idx] = p;
          else list.push(p);
          this.state.apiProfiles = list;
          if (!isEdit || !this.state.activeProfileId) {
            this.state.activeProfileId = p.id;
            this.state.engine = "api";
            this.state.chatChoice = "api:" + p.id;
          }
          await this.save();
          this.quotaMonitor?.refresh(true);
          this.signal();
          new Notice("已保存模型接口：" + p.name + " / " + p.model);
          m.close();
        },
        true,
      );
      if (!isEdit) {
        button(btns, "改为导入 JSON / .env", () => {
          m.close();
          this.openImportExportModal();
        });
      }
    });
  }
  openImportExportModal() {
    if (!this.llm) {
      new Notice("缺少 llm-providers.cjs 模块");
      return;
    }
    this.modal("导入 / 导出模型接口配置", (el, m) => {
      el.addClass("sb-wizard");
      el.createEl("p", {
        cls: "sb-hint",
        text: "支持直接选择或粘贴：① 本插件导出的 JSON；② 通用单条/数组 JSON（含 baseUrl、model、apiKey 等）；③ .env 文件内容（如 DEEPSEEK_API_KEY=...、OPENAI_API_KEY=...）。导入的 Key 只会写入 Obsidian 安全密钥库，绝不写入 data.json。",
      });
      const pick = el.createEl("input", {
        attr: { type: "file", accept: ".json,.env,.txt" },
      });
      const area = field(
        el,
        "粘贴 JSON 或 .env 内容",
        "",
        true,
      );
      area.rows = 8;
      area.placeholder = '示例：\n{\n  "baseUrl": "https://api.deepseek.com",\n  "model": "deepseek-chat",\n  "apiKey": "sk-..."\n}';
      const preview = el.createDiv({ cls: "sb-import-preview" });
      let pending = [];

      const runPreview = () => {
        preview.empty();
        pending = [];
        const raw = area.value.trim();
        if (!raw) return;
        try {
          pending = this.llm.parseImportText(raw);
          preview.createEl("strong", {
            text: "已识别 " + pending.length + " 个接口：",
          });
          for (const item of pending) {
            const line = preview.createEl("div", { cls: "sb-import-item" });
            line.setText(
              "• " +
                item.profile.name +
                " [" +
                item.profile.protocol +
                "] · " +
                item.profile.model +
                " · " +
                item.profile.baseUrl +
                (item.apiKey
                  ? " · Key: " + this.llm.maskKey(item.apiKey)
                  : " · 无 Key"),
            );
          }
        } catch (e) {
          preview.createEl("small", {
            cls: "sb-error-text",
            text: errorMsg(e),
          });
        }
      };

      pick.onchange = async () => {
        const f = pick.files?.[0];
        if (!f) return;
        area.value = await f.text();
        runPreview();
      };
      area.oninput = runPreview;

      const btns = el.createDiv({ cls: "brain-actions sb-wizard-actions" });
      button(btns, "识别预览", runPreview);
      button(
        btns,
        "确认导入",
        async () => {
          if (!pending.length) runPreview();
          if (!pending.length) throw Error("没有可导入的有效接口");
          const list = [...this.apiProfiles()];
          let lastId = "";
          for (const { profile, apiKey } of pending) {
            const dup = list.find(
              (x) =>
                x.baseUrl === profile.baseUrl &&
                x.model === profile.model &&
                x.protocol === profile.protocol,
            );
            const target = dup ? { ...dup, name: profile.name, enabled: true } : profile;
            if (dup) {
              Object.assign(dup, target);
            } else {
              list.push(target);
            }
            if (apiKey) this.setSecretForProfile(target.id, apiKey);
            lastId = target.id;
          }
          this.state.apiProfiles = list;
          if (!this.state.activeProfileId && lastId) {
            this.state.activeProfileId = lastId;
            this.state.engine = "api";
            this.state.chatChoice = "api:" + lastId;
          }
          await this.save();
          this.quotaMonitor?.refresh(true);
          this.signal();
          new Notice("已导入 " + pending.length + " 个模型接口（密钥已存入安全存储）");
          m.close();
        },
        true,
      );
      button(btns, "导出当前配置（无 Key）", async () => {
        const text = this.llm.exportProfiles(this.apiProfiles());
        try {
          await navigator.clipboard.writeText(text);
          new Notice("已复制配置 JSON 到剪贴板（已自动剥离全部 API Key）");
        } catch {
          area.value = text;
          new Notice("已将无 Key 配置填入文本框，请手动复制");
        }
      });
    });
  }
  openCodexBarModal() {
    if (!this.quotaMod) {
      new Notice("缺少 codexbar-quota.cjs 模块");
      return;
    }
    this.modal("配置 CodexBar 额度 CLI（可选）", (el, m) => {
      el.addClass("sb-wizard");
      el.createEl("p", {
        cls: "sb-hint",
        text: "不安装 CodexBar 也可使用「DeepSeek 官方 API 余额」与全部看板功能。如需查看 Codex / Gemini Antigravity / DeepSeek Harness 账号额度，请选择本机 codexbar-cli.exe。",
      });
      const pathInput = field(el, "codexbar-cli 可执行文件绝对路径", "");
      fs.readFile(this.codexBarConfigPath, "utf8")
        .then((raw) => {
          const parsed = JSON.parse(raw);
          if (parsed?.executable) pathInput.value = parsed.executable;
        })
        .catch(() => {});
      const status = el.createDiv({ cls: "sb-wizard-status" });
      const fileInput = el.createEl("input", {
        attr: { type: "file", accept: ".exe,*" },
      });
      fileInput.hidden = true;
      fileInput.onchange = () => {
        const f = fileInput.files?.[0];
        if (f?.path) pathInput.value = f.path;
      };
      const btns = el.createDiv({ cls: "brain-actions sb-wizard-actions" });
      button(btns, "自动检测", async () => {
        const found = await this.quotaMod.detectCodexBarCli(this.pluginDir);
        if (!found.length) {
          status.setText("未在常见目录检测到 codexbar-cli，请手动浏览选择。");
          return;
        }
        pathInput.value = found[0];
        status.setText("已检测到：" + found.join("；"));
      });
      button(btns, "浏览选择…", () => fileInput.click());
      button(btns, "测试读取", async () => {
        const exe = pathInput.value.trim();
        if (!exe) throw Error("请先选择 codexbar-cli 路径");
        status.setText("正在测试读取额度（最多 45 秒）…");
        const results = await this.quotaMod.testCodexBarCli(exe);
        status.setText(
          results.map((r) => r.name + ": " + (r.ok ? "✓ " + r.detail : "— " + r.detail)).join(" ｜ "),
        );
      });
      button(
        btns,
        "保存并刷新",
        async () => {
          const exe = pathInput.value.trim();
          await this.quotaMod.writeCodexBarConfig(this.codexBarConfigPath, exe);
          this.quotaMonitor?.refresh(true);
          this.signal();
          new Notice("已保存 CodexBar CLI 路径");
          m.close();
        },
        true,
      );
    });
  }
    plan() {
    const w = week();
    this.modal("和 AI 排计划 · " + w.key, (el, m) => {
      const sel = this.engineBox(el),
        q = field(el, "计划、限制或想调整的地方", "", true),
        input = el.createEl("input", {
          attr: {
            type: "file",
            accept:
              ".md,.markdown,.txt,.html,.htm,.csv,.json,.docx,.xlsx",
            multiple: "multiple",
          },
        });
      const info = el.createEl("p", {
        text: "选中的材料会和本周任务一起交给所选模型（支持 Markdown、TXT、HTML、CSV、JSON、Word、Excel）。",
      });
      input.onchange = () =>
        info.setText([...input.files].map((f) => f.name).join("、"));
      button(
        el,
        "发送并归档",
        async () => {
          if (!sel.value) {
            this.openModelWizard();
            throw Error("请先接入一个模型接口");
          }
          if (!q.value.trim() && !input.files.length)
            throw Error("请输入问题或选择材料");
          const files = [...input.files];
          const material = (
            await Promise.all(
              files.map(
                async (f) => "【" + f.name + "】\n" + (await readDocFile(f)),
              ),
            )
          ).join("\n\n");
          if (material.length > 60000)
            throw Error("本轮材料超过六万字，请拆分");
          const note = await this.weekFile(w),
            prompt = promptFor(
              w,
              await this.app.vault.read(note),
              q.value.trim() || "请据此制定计划",
              material,
            );
          await this.rememberModel(sel);
          await this.runModel({
            file: note,
            kind: "plan",
            w,
            prompt,
            engine: isApiChoice(sel.value) ? "api" : "local",
            model: sel.value,
            effort: sel.effort,
          });
          m.close();
        },
        true,
      );
      button(el, "继续本周 Claudian 对话", async () => {
        if (isApiChoice(sel.value)) throw Error("请选择 Claudian 模型");
        const file = await this.weekFile(w);
        await this.rememberModel(sel);
        const id = await this.session(
          file.path,
          "plan",
          sel.value,
          w,
          null,
          sel.effort,
        );
        await this.cl().api.openSession(id, { focus: true });
        m.close();
      });
    });
  }
  draft(w) {
    const draft = this.state.drafts[w.file];
    if (!draft?.items.length)
      throw Error("暂无待采纳任务。可在计划对话中要求生成可采纳任务。");
    this.modal("选择要采用的任务", (el, m) => {
      const picked = draft.items.map((x) => {
        const l = el.createEl("label", { cls: "sb-check" });
        const c = l.createEl("input", { attr: { type: "checkbox" } });
        c.checked = true;
        l.appendText(
          (x.from ? x.from + " → " : "") +
            (x.date === "week" ? "本周" : x.date) +
            " · " +
            x.task,
        );
        return c;
      });
      button(
        el,
        "采用选中项",
        async () => {
          if (this.state.drafts[w.file]?.source !== draft.source)
            throw Error("草案已更新，请重新打开");
          const rows = draft.items.filter((_, i) => picked[i].checked);
          if (!rows.length) throw Error("请勾选至少一项");
          const file = await this.weekFile(w);
          await this.app.vault.process(file, (s) => {
            let next = s;
            for (const x of rows) next = applyItem(next, x);
            return next === s
              ? s
              : changeSection(next, "## 计划变更", (ls) => [
                  ...ls,
                  "- " +
                    new Date().toLocaleString("zh-CN") +
                    " 采纳：" +
                    rows
                      .map(
                        (x) =>
                          (x.from ? x.from + " → " : "") +
                          x.date +
                          " " +
                          x.task,
                      )
                      .join("；"),
                ]);
          });
          draft.items = draft.items.filter((_, i) => !picked[i].checked);
          await this.save();
          m.close();
          this.signal();
        },
        true,
      );
    });
  }
  async autoArticles(data) {
    return this.once("subtitles", async () => {
      for (const item of data.items.filter((i) => i.video?.lang === "other")) {
        const v = item.video;
        const fn =
          "资讯/" +
          item.repo.replace("/", "-") +
          "-" +
          digest(v.url + "video").slice(0, 8) +
          ".md";
        if (this.app.vault.getAbstractFileByPath(fn)) continue;
        let sub;
        try {
          sub = await captions(v);
        } catch {
          continue;
        }
        if (!sub || sub.length > 60000) continue;
        const f = await this.ensure(
          fn,
          "# " +
            item.repo +
            " 中文解读\n\n[原视频](" +
            v.url +
            ") · [仓库](" +
            item.repoUrl +
            ")\n\n## 中文解读\n\n## 与 AI 商讨\n",
        );
        try {
          const autoChoice = this.currentChoice(this.modelChoices());
          if (!autoChoice) continue;
          await this.runModel({
            file: f,
            kind: "article",
            prompt:
              "根据字幕用自己的话撰写中文解读稿，保留已有时间点。\n" +
              v.url +
              "\n" +
              sub,
            engine: autoChoice.kind === "api" ? "api" : "local",
            model: autoChoice.value,
            background: true,
          });
        } catch (e) {
          new Notice("文章生成待重试：" + errorMsg(e));
        }
      }
    });
  }
  async article(item) {
    const v = item.video;
    this.modal("生成中文解读", (el, m) => {
      const sel = this.engineBox(el);
      el.createEl("p", {
        text: "优先读取公开视频字幕；也可粘贴字幕或导入 SRT、VTT、TXT。输出保留来源和时间点。",
      });
      const t = field(el, "字幕或转录", "", true),
        pick = el.createEl("input", {
          attr: { type: "file", accept: ".srt,.vtt,.txt" },
        });
      pick.onchange = async () => {
        try {
          if (pick.files[0])
            t.value = cleanSubs(await readImport(pick.files[0]));
        } catch (e) {
          new Notice(errorMsg(e));
        }
      };
      button(
        el,
        "生成文章",
        async () => {
          let sub = t.value.trim();
          if (!sub && v) {
            try {
              sub = await captions(v);
            } catch {}
          }
          if (!sub && v)
            throw Error(
              "未取得公开字幕。请粘贴或导入字幕，或使用卡片的「项目中文短讯」。",
            );
          if (sub.length > 60000) throw Error("字幕超过六万字，请按章节拆分");
          const name =
            item.repo.replace("/", "-") +
            "-" +
            digest((v?.url || item.url) + (sub ? "video" : "brief")).slice(
              0,
              8,
            );
          const file = await this.ensure(
            "资讯/" + name + ".md",
            "# " +
              item.repo +
              " 中文解读\n\n[项目](" +
              item.repoUrl +
              ") · [原始更新](" +
              item.url +
              ")" +
              (v ? " · [原视频](" + v.url + ")" : "") +
              "\n\n## 中文解读\n\n## 与 AI 商讨\n",
          );
          const prompt = sub
            ? "依据下面的字幕写一篇中文讲解文章，概括核心观点、操作步骤和适用条件，保留字幕中的关键时间点，用自己的话表达。"
            : "根据以下 GitHub 原始更新写一段精简中文项目短讯，区分发布事实与推断。";
          await this.rememberModel(sel);
          await this.runModel({
            file,
            kind: "article",
            prompt:
              prompt +
              "\n项目：" +
              item.repo +
              "\n来源：" +
              (v?.url || item.url) +
              "\n\n" +
              (sub || item.body),
            engine: isApiChoice(sel.value) ? "api" : "local",
            model: sel.value,
            effort: sel.effort,
          });
          m.close();
          await this.open(file.path);
        },
        true,
      );
    });
  }
}

const DOODLE_SVGS = {
  pet: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 116 48" fill="none">
    <g class="sb-anim-twinkle-1"><path d="M16 11l1.4 3.2L20.6 15.6l-3.2 1.4L16 20.2l-1.4-3.2-3.2-1.4 3.2-1.4z" fill="#f59e0b"/></g>
    <g class="sb-anim-twinkle-2"><path d="M98 9l1.1 2.4 2.4 1.1-2.4 1.1L98 16l-1.1-2.4-2.4-1.1 2.4-1.1z" fill="#fbbf24"/></g>
    <g class="sb-anim-float-slow">
      <text x="74" y="15" font-size="9" font-weight="700" fill="#d97706" font-family="Comic Sans MS, cursive">z</text>
      <text x="82" y="10" font-size="11" font-weight="700" fill="#f59e0b" font-family="Comic Sans MS, cursive">Z</text>
    </g>
    <g class="sb-anim-breathe">
      <path d="M36 39c0-9 7-15 17-15s17 6 17 15c0 3-2 5-6 5H42c-4 0-6-2-6-5z" fill="#fffdf6" stroke="#d99b26" stroke-width="1.8"/>
      <path d="M39 27l-2-9 8 5M67 27l2-9-8 5" fill="#fef3c7" stroke="#d99b26" stroke-width="1.8" stroke-linejoin="round"/>
      <path class="sb-anim-tail" d="M70 39c6 0 10-3 9-7" stroke="#d99b26" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M45 32c1.5 1.5 3.5 1.5 5 0M56 32c1.5 1.5 3.5 1.5 5 0" stroke="#784b1a" stroke-width="1.6" stroke-linecap="round"/>
      <ellipse cx="43.5" cy="34.5" rx="2.3" ry="1.3" fill="#fda4af" opacity="0.7"/>
      <ellipse cx="62.5" cy="34.5" rx="2.3" ry="1.3" fill="#fda4af" opacity="0.7"/>
      <path d="M51.5 34.5l1.5 1.2 1.5-1.2" stroke="#784b1a" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </svg>`,
  ranks: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 56" fill="none">
    <g class="sb-anim-twinkle-1"><path d="M14 14l1.5 3.5L19 19l-3.5 1.5L14 24l-1.5-3.5L9 19l3.5-1.5z" fill="#f59e0b"/></g>
    <g class="sb-anim-twinkle-2"><circle cx="52" cy="14" r="2.2" fill="#fbbf24"/></g>
    <g class="sb-anim-bob">
      <path d="M22 18h20v10c0 6.5-4.5 11-10 11s-10-4.5-10-11V18z" fill="#fde68a" stroke="#d97706" stroke-width="1.8"/>
      <path d="M22 21h-4c-1.5 0-2.5 1-2.5 2.5 0 3 2 5 6.5 5M42 21h4c1.5 0 2.5 1 2.5 2.5 0 3-2 5-6.5 5" stroke="#d97706" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M32 39v6M25 46h14" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>
      <path d="M32 23l1.3 2.7 3 .4-2.2 2.1.5 3-2.6-1.4-2.6 1.4.5-3-2.2-2.1 3-.4z" fill="#f59e0b"/>
    </g>
  </svg>`,
  today: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 60" fill="none">
    <g class="sb-anim-spin-slow" style="transform-origin: 32px 30px">
      <path d="M32 6v5M32 49v5M8 30h5M51 30h5M15 13l3.5 3.5M45.5 43.5L49 47M49 13l-3.5 3.5M18.5 43.5L15 47" stroke="#f59e0b" stroke-width="2.2" stroke-linecap="round"/>
    </g>
    <g class="sb-anim-bob">
      <circle cx="32" cy="30" r="14" fill="#fde047" stroke="#d97706" stroke-width="1.8"/>
      <circle class="sb-anim-blink" cx="27" cy="28" r="1.6" fill="#78350f"/>
      <circle class="sb-anim-blink" cx="37" cy="28" r="1.6" fill="#78350f"/>
      <ellipse cx="24" cy="32" rx="2.2" ry="1.3" fill="#fb7185" opacity="0.65"/>
      <ellipse cx="40" cy="32" rx="2.2" ry="1.3" fill="#fb7185" opacity="0.65"/>
      <path d="M28.5 32.5c1.5 2 5.5 2 7 0" stroke="#78350f" stroke-width="1.6" stroke-linecap="round"/>
    </g>
  </svg>`,
  week: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 68 60" fill="none">
    <g class="sb-anim-sway" style="transform-origin: 46px 52px">
      <path d="M46 52V34" stroke="#65a30d" stroke-width="2" stroke-linecap="round"/>
      <circle cx="46" cy="27" r="4" fill="#fffbeb" stroke="#f59e0b" stroke-width="1.5"/>
      <circle cx="41" cy="31" r="4" fill="#fffbeb" stroke="#f59e0b" stroke-width="1.5"/>
      <circle cx="51" cy="31" r="4" fill="#fffbeb" stroke="#f59e0b" stroke-width="1.5"/>
      <circle cx="46" cy="31" r="3.4" fill="#fbbf24"/>
    </g>
    <g class="sb-anim-fly">
      <ellipse cx="22" cy="21" rx="4.5" ry="3" transform="rotate(-25 22 21)" fill="#fffdf7" stroke="#d97706" stroke-width="1.3"/>
      <ellipse cx="29" cy="20" rx="4.2" ry="2.8" transform="rotate(20 29 20)" fill="#fffdf7" stroke="#d97706" stroke-width="1.3"/>
      <ellipse cx="25" cy="27" rx="8" ry="5.5" fill="#fde047" stroke="#92400e" stroke-width="1.6"/>
      <path d="M23 22v10M27 22.5v9" stroke="#92400e" stroke-width="1.8"/>
      <circle cx="20" cy="26.5" r="1.1" fill="#78350f"/>
    </g>
  </svg>`,
  learn: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 60" fill="none">
    <path class="sb-anim-steam-1" d="M26 21c-2-3 2-5 0-8" stroke="#d97706" stroke-width="1.6" stroke-linecap="round"/>
    <path class="sb-anim-steam-2" d="M34 20c-2-3 2-5 0-8" stroke="#f59e0b" stroke-width="1.6" stroke-linecap="round"/>
    <g class="sb-anim-breathe">
      <path d="M18 26h24v12c0 5-4 9-12 9s-12-4-12-9V26z" fill="#fffdf7" stroke="#b45309" stroke-width="1.8"/>
      <path d="M42 29h3.5c2 0 3.5 1.5 3.5 3.5S47.5 36 45.5 36H42" stroke="#b45309" stroke-width="1.8" stroke-linecap="round"/>
      <path d="M14 49h32" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>
      <circle cx="26.5" cy="34" r="1.2" fill="#78350f"/>
      <circle cx="33.5" cy="34" r="1.2" fill="#78350f"/>
      <path d="M28.5 36.5c1 1.2 2 1.2 3 0" stroke="#78350f" stroke-width="1.3" stroke-linecap="round"/>
    </g>
  </svg>`,
  memo: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 68 56" fill="none">
    <g class="sb-anim-float-slow">
      <path d="M16 40c-4 0-7-2.8-7-6.3 0-3.2 2.4-5.8 5.6-6.2C15.8 23.8 19.3 21 23.5 21c4.8 0 8.8 3.6 9.3 8.1 2.7.5 4.7 2.8 4.7 5.5 0 3-2.5 5.4-5.7 5.4H16z" fill="#fffdf6" stroke="#d99b26" stroke-width="1.6"/>
      <circle cx="20" cy="33" r="1.1" fill="#78350f"/>
      <circle cx="26" cy="33" r="1.1" fill="#78350f"/>
      <path d="M22 35c.8.8 1.6.8 2.4 0" stroke="#78350f" stroke-width="1.2" stroke-linecap="round"/>
    </g>
    <g class="sb-anim-plane">
      <path d="M38 22l20-8-7 19-5-6-8-5z" fill="#fef08a" stroke="#d97706" stroke-width="1.6" stroke-linejoin="round"/>
      <path d="M58 14L46 27v6l3.5-4" stroke="#d97706" stroke-width="1.4" stroke-linejoin="round"/>
    </g>
  </svg>`,
  news: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 58" fill="none">
    <g class="sb-anim-sway" style="transform-origin: 32px 48px">
      <path d="M32 16v-5" stroke="#d97706" stroke-width="1.8" stroke-linecap="round"/>
      <circle class="sb-anim-pulse" cx="32" cy="9" r="3" fill="#f59e0b"/>
      <rect x="16" y="16" width="32" height="24" rx="8" fill="#fffdf7" stroke="#b45309" stroke-width="1.8"/>
      <path d="M12 26h4M48 26h4" stroke="#d97706" stroke-width="2" stroke-linecap="round"/>
      <circle class="sb-anim-blink" cx="25" cy="27" r="2.2" fill="#d97706"/>
      <circle class="sb-anim-blink" cx="39" cy="27" r="2.2" fill="#d97706"/>
      <path d="M27 33c2 2 8 2 10 0" stroke="#92400e" stroke-width="1.6" stroke-linecap="round"/>
    </g>
  </svg>`,
};
function addDoodle(parent, cls, svgMarkup) {
  const wrap = parent.createDiv({ cls, attr: { "aria-hidden": "true" } });
  const parsed = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  const svg = parsed.documentElement;
  if (svg && svg.nodeName.toLowerCase() === "svg") {
    wrap.appendChild(document.importNode(svg, true));
  }
  return wrap;
}
const PET_QUOTES = [
  "今天也要元气满满呀 ✨",
  "记得喝口温水休息一下 🍵",
  "一步一步来就很好 ☀️",
  "有灵感想记下来吗 💭",
  "做完一件小事也很棒 🌱",
];

class Dashboard extends Board {
  async mount(dv) {
    const root = dv.container.createDiv({ cls: "brain-board" }),
      component = dv.component;
    this.applyFontScale();
    let active = true,
      rev = 0,
      debounce,
      quotaState,
      redrawQuota,
      stopRankSizing;
    const unsubscribeQuota = this.quotaMonitor?.subscribe((state) => {
      quotaState = state;
      redrawQuota?.();
    });
    const redraw = () => {
      clearTimeout(debounce);
      debounce = setTimeout(
        () =>
          render().catch((e) => {
            if (active) root.setText(errorMsg(e));
          }),
        90,
      );
    };
    const changed = (f) => {
      if ([week().file, inboxPath, topicPath].includes(f.path)) redraw();
    };
    this.bus.addEventListener("update", redraw);
    const ev = this.app.vault.on("modify", changed);
    const tick = setInterval(() => {
      this.quotaMonitor?.refresh();
      if (root.dataset.day !== localDay(new Date())) {
        redraw();
        auto();
      }
    }, 60000);
    let resizeTimer = 0;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(redraw, 240);
    };
    window.addEventListener("resize", onResize);
    let fontSaveTimer = 0,
      fontRedrawTimer = 0;
    const onFontWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const modal = target.closest(".modal-container"),
        leaf = target.closest(".workspace-leaf"),
        inBoard =
          target.closest(".brain-board") ||
          (leaf && leaf.querySelector(".brain-board")),
        inModal =
          target.closest(".sb-modal") ||
          (modal && modal.querySelector(".sb-modal"));
      if (!inBoard && !inModal) return;
      if (e.__sbFontWheelHandled) return;
      e.__sbFontWheelHandled = true;
      e.preventDefault();
      e.stopPropagation();
      const current = this.fontScaleValue(),
        next = Math.min(
          1.6,
          Math.max(
            0.8,
            Math.round((current + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100,
          ),
        );
      if (next === current) return;
      this.state.fontScale = next;
      this.applyFontScale(next);
      clearTimeout(fontSaveTimer);
      fontSaveTimer = setTimeout(() => this.save(), 280);
      clearTimeout(fontRedrawTimer);
      fontRedrawTimer = setTimeout(() => {
        this.signal();
      }, 150);
    };
    window.addEventListener("wheel", onFontWheel, {
      capture: true,
      passive: false,
    });
    const cleanup = () => {
      active = false;
      unsubscribeQuota?.();
      redrawQuota = undefined;
      stopRankSizing?.();
      clearTimeout(debounce);
      clearTimeout(resizeTimer);
      clearTimeout(fontSaveTimer);
      clearTimeout(fontRedrawTimer);
      clearInterval(tick);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("wheel", onFontWheel, { capture: true });
      this.bus.removeEventListener("update", redraw);
      this.app.vault.offref(ev);
    };
    component.register(cleanup);
    const auto = () => {
      for (const key of ["ranking", "videos"]) {
        const data = this.cache[key];
        if (
          data &&
          localDay(new Date(data.at)) === localDay(new Date())
        )
          continue;
        this.attempts ??= {};
        const now = Date.now();
        if (now - (this.attempts[key] || 0) < 600000) continue;
        this.attempts[key] = now;
        this.refresh(key).catch((e) => {
          this.errors ??= {};
          this.errors[key] = errorMsg(e);
          redraw();
        });
      }
    };
    const fetchBtn = (bar, key) =>
      button(bar, "刷新", async () => {
        bar.setAttribute("aria-busy", "true");
        try {
          await this.refresh(key);
          if (this.errors) delete this.errors[key];
          redraw();
        } catch (e) {
          this.errors ??= {};
          this.errors[key] = errorMsg(e);
          redraw();
          throw e;
        }
      });
    const render = async () => {
      const seq = ++rev,
        w = week(),
        today = localDay(new Date()),
        read = async (p) => {
          const f = this.app.vault.getAbstractFileByPath(p);
          return f ? this.app.vault.cachedRead(f) : "";
        };
      const [saved, topic, inbox] = await Promise.all([
        read(w.file),
        read(topicPath),
        read(inboxPath),
      ]);
      if (!active || seq !== rev) return;
      const note = saved || fileTemplate(w);
      stopRankSizing?.();
      stopRankSizing = undefined;
      root.empty();
      root.dataset.day = today;
      const top = root.createDiv({ cls: "brain-banner" });
      top.createEl("h1", { text: "规划板" });
      top.createEl("span", { text: today + " · " + w.key });
      this.fontIndicator(top);
      const hasModel = this.hasAnyConfiguredModel();
      const modelBtn = button(
        top,
        hasModel ? "模型配置" : "接入模型",
        () => (hasModel ? this.openModelWizard() : this.openModelWizard()),
        !hasModel,
      );
      modelBtn.title = "一键接入 DeepSeek / OpenAI / Claude / Gemini / 本地 Ollama 或导入 JSON/.env";
      button(top, "使用指南", () => this.open(guidePath));
      const tabs = root.createDiv({ cls: "brain-actions" });
      button(tabs, "和 AI 排计划", () => this.plan(), true);
      button(tabs, "打开周笔记", async () =>
        this.open((await this.weekFile()).path),
      );
      button(tabs, "随手记", () => this.jot());
      if (this.state.drafts[w.file]?.items.length)
        button(
          tabs,
          "采用草案 · " + this.state.drafts[w.file].items.length,
          () => this.draft(w),
          true,
        );
      const pet = addDoodle(tabs, "sb-pet-stage", DOODLE_SVGS.pet);
      pet.removeAttribute("aria-hidden");
      pet.setAttribute("role", "button");
      pet.setAttribute("tabindex", "0");
      pet.title = "点我换一句小提示";
      this._petIdx ??= 0;
      const bubble = pet.createSpan({
        cls: "sb-pet-bubble",
        text: PET_QUOTES[this._petIdx % PET_QUOTES.length],
      });
      const cyclePet = () => {
        this._petIdx = (this._petIdx + 1) % PET_QUOTES.length;
        bubble.setText(PET_QUOTES[this._petIdx]);
        pet.classList.remove("is-boop");
        void pet.offsetWidth;
        pet.classList.add("is-boop");
      };
      pet.onclick = cyclePet;
      pet.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          cyclePet();
        }
      };
      const planWide = Object.values(this.state.cardPlans || {}).some(
        (x) =>
          x.status === "ready" &&
          x.rows?.length &&
          (!x.week || x.week === w.key),
      );
      let weekTaskCount = 0,
        todayTaskCount = 0;
      try {
        weekTaskCount =
          taskRows(note, head("week")).length +
          w.days.reduce(
            (n, d) => n + taskRows(note, head(d)).length,
            0,
          );
        todayTaskCount = taskRows(note, head(today)).length;
      } catch {}
      this.expanded = this.expanded || {};
      const anyExpanded = Object.values(this.expanded).some(Boolean);
      const wideMode =
        planWide ||
        weekTaskCount >= 5 ||
        todayTaskCount >= 3 ||
        this.state.inspiration?.status === "ready" ||
        anyExpanded;
      const grid = root.createDiv({
        cls: "brain-grid" + (wideMode ? " sb-wide-mode" : ""),
      });
      const overview = grid.createDiv({ cls: "brain-overview" });
      const card = (title, wide = false, kind = "", parent = grid) => {
        const box = parent.createEl("section", {
          cls:
            "brain-card" +
            (wide ? " brain-full" : "") +
            (kind ? " sb-card-" + kind : ""),
        });
        if (kind && DOODLE_SVGS[kind]) {
          addDoodle(box, "sb-doodle sb-doodle-" + kind, DOODLE_SVGS[kind]);
        }
        const bar = box.createDiv({ cls: "brain-head" });
        bar.createEl("h3", { text: title });
        return { box, bar };
      };
      const expandBtn = (bar, key) => {
        const expanded = !!this.expanded[key];
        const b = button(bar, expanded ? "⌃" : "⌄", () => {
          this.expanded[key] = !expanded;
          this.signal();
        });
        b.addClass("sb-expand-btn");
        b.title = expanded ? "收起" : "展开";
        return b;
      };
      const rankExpanded = !!this.expanded.ranking;
      const ranks = card("大模型综合评分", false, "ranks", overview);
      const ranking = this.cache.ranking;
      const rankItems = ranking?.items.slice(0, 20) ?? [];
      const compactRankRows = this.compactRankRows ?? 5;
      fetchBtn(ranks.bar, "ranking");
      link(ranks.bar, "来源", AA + "/leaderboards/models");
      const rankToggle = expandBtn(ranks.bar, "ranking");
      rankToggle.removeClass("sb-expand-btn");
      rankToggle.setText(rankExpanded ? "收起" : "前 " + rankItems.length + " 名");
      rankToggle.hidden = !rankExpanded && rankItems.length <= compactRankRows;
      rankToggle.setAttribute("aria-expanded", String(rankExpanded));
      const status = (box, k) => {
        const d = this.cache[k];
        box.createEl("small", {
          text:
            (d
              ? "上次同步 " +
                new Date(d.at).toLocaleString("zh-CN", { hour12: false })
              : "等待首次同步") +
            (this.errors?.[k] ? " · 刷新失败：" + this.errors[k] : ""),
        });
      };
      const rankList = ranking ? ranks.box.createDiv({
        cls: "brain-ranks" + (rankExpanded ? " is-expanded" : ""),
      }) : null;
      if (rankList) {
        if (rankExpanded) rankList.tabIndex = 0;
        const last = Object.keys(ranking.history)
          .sort()
          .filter((d) => d < localDay(new Date(ranking.at)))
          .pop();
        const items = rankExpanded || this.fitRankingToQuota ? rankItems : rankItems.slice(0, compactRankRows);
        items.forEach((r, i) => {
          const line = rankList.createDiv({ cls: "brain-rank" });
          line.hidden = !rankExpanded && i >= compactRankRows;
          line.createEl("span", { text: String(i + 1).padStart(2, "0") });
          const b = button(line, r.name, () => this.modelNote(r));
          b.title = [r.name, r.org, r.config].filter(Boolean).join(" · ");
          line.createEl("b", { text: String(r.score) });
          const prev =
              last && ranking.history[last].find((x) => x.slug === r.slug),
            delta = prev ? prev.rank - i - 1 : 0;
          line.createEl("small", {
            text: last
              ? prev
                ? delta > 0
                  ? "↑" + delta
                  : delta < 0
                    ? "↓" + -delta
                    : "—"
                : "新"
              : "",
          });
        });
      }
      if (!ranking || this.errors?.ranking) status(ranks.box, "ranking");

      const quota = card("CodexBar · 额度", false, "quota", overview);
      if (this.quotaMonitor) {
        const updated = quota.bar.createEl("small", {
          cls: "sb-quota-status", attr: { role: "status" },
        });
        const refreshQuota = button(quota.bar, "刷新", () => this.quotaMonitor.refresh(true));
        refreshQuota.setAttribute("aria-label", "刷新 CodexBar 额度和 Chrome 公网 IP");
        const body = quota.box.createDiv({ cls: "sb-quota-panels" });
        redrawQuota = () => this.renderQuotaCard(body, updated, refreshQuota, quotaState, {
          onConfigure: () => this.openCodexBarModal(),
        });
        redrawQuota();
      } else {
        quota.box.createEl("small", { text: "本机 CodexBar 额度模块未加载" });
      }
      if (rankList) {
        stopRankSizing = this.fitRankingToQuota?.(rankList, quota.box, rankToggle, rankExpanded);
      }
      const todayExpanded = !!this.expanded.today,
        todayCard = card("今日行动", false, "today");
      const addToday = button(todayCard.bar, "＋", () =>
        this.cardDocBox("today", w, note, topic),
      );
      addToday.title = "增加任务，或导入文档让 AI 排近期计划";
      expandBtn(todayCard.bar, "today");
      const todayStat = this.renderTodayTaskBoard(
        todayCard.box,
        note,
        w,
        today,
        todayExpanded ? Infinity : 3,
      );
      if (todayExpanded) this.renderCardPlan(todayCard.box, "today", w, note, topic);
      else if (
        this.state.cardPlans?.today?.status === "ready" &&
        this.state.cardPlans?.today?.rows?.length
      )
        todayCard.box.createEl("small", {
          cls: "sb-fold-hint",
          text: "有 AI 近期计划 · 点右上角展开查看",
        });
      let todayFoot = "";
      if (todayStat.pending) {
        todayFoot =
          "今日 " +
          todayStat.pending +
          " 项待办" +
          (todayStat.done ? " · 已完成 " + todayStat.done + " 项" : "");
        if (!todayExpanded && todayStat.pending > 3) todayFoot += " · 展开全部";
      } else if (todayStat.done) {
        todayFoot = "今日已完成 " + todayStat.done + " 项";
      }
      if (todayFoot) todayCard.box.createEl("small", { text: todayFoot });

      const weekCard = card("本周任务", false, "week");
      const addWeek = button(weekCard.bar, "＋", () =>
        this.cardDocBox("week", w, note, topic),
      );
      addWeek.title = "增加任务，或导入文档让 AI 排近期计划";
      const weekOpen = button(weekCard.bar, "⌄", () =>
        this.weekPage(note, w, today),
      );
      weekOpen.addClass("sb-expand-btn");
      weekOpen.title = "打开本周课表";
      const weekStat = this.renderWeekTaskBoard(
        weekCard.box,
        note,
        w,
        today,
        true,
      );
      const weekPlan = this.state.cardPlans?.week;
      if (weekPlan?.status === "loading")
        this.renderPlanProgress(weekCard.box, weekPlan, true, "week");
      else if (
        weekPlan?.status === "ready" &&
        weekPlan?.rows?.length
      )
        weekCard.box.createEl("small", {
          cls: "sb-fold-hint",
          text: "有 AI 近期计划 · 点⌄在课表页查看",
        });
      else if (weekPlan?.status === "error")
        weekCard.box.createEl("small", {
          cls: "sb-fold-hint",
          text: "AI 计划生成失败 · 点⌄查看原因",
        });
      weekCard.box.createEl("small", {
        text:
          "今日 " +
          weekStat.pending +
          " 项待办" +
          (weekStat.done ? " · 成果 " + weekStat.done + " 项" : "") +
          " · 点⌄打开本周课表",
      });
      const insp = card("灵感解析", false, "learn");
      const inspAdd = button(insp.bar, "＋", () => this.inspirationBox(w));
      inspAdd.title = "粘贴视频链接，让 AI 总结、追问并发散思考方向";
      if (this.state.inspiration?.status === "ready") {
        const inspOpen = button(insp.bar, "⌄", () =>
          this.inspirationPage(w),
        );
        inspOpen.addClass("sb-expand-btn");
        inspOpen.title = "打开灵感详情页";
      }
      this.renderInspiration(insp.box, w, false);
      const memo = card("随手记", false, "memo");
      button(memo.bar, "记一笔", () => this.jot());
      const entries = inbox
        .replace(/^# 随手记\s*/, "")
        .trim()
        .split(/\n\s*\n/)
        .filter(Boolean);
      const memoExpanded = !!this.expanded.memo;
      if (entries.length > 3) expandBtn(memo.bar, "memo");
      const memoLimit = memoExpanded ? 12 : 3;
      for (const s of entries.slice(-memoLimit).reverse())
        memo.box.createEl("p", { text: s.slice(0, 160) });
      if (!entries.length)
        memo.box.createEl("small", { text: "想法和链接可以先放在这里。" });
      else if (entries.length > memoLimit)
        memo.box.createEl("small", {
          cls: "sb-fold-hint",
          text: "还有 " + (entries.length - memoLimit) + " 条 · 点右上角展开",
        });
      button(memo.box, "打开收件箱", async () => {
        await this.ensure(inboxPath, "# 随手记\n");
        await this.open(inboxPath);
      });
      const news = card("AI 发展 · 最新视频", true, "videos");
      fetchBtn(news.bar, "videos");
      const videos = this.cache.videos?.items || [],
        videoExpanded = !!this.expanded.videos;
      if (videos.length > 4) expandBtn(news.bar, "videos");
      status(news.box, "videos");
      const videoSearch = news.box.createDiv({ cls: "sb-video-search" });
      link(
        videoSearch,
        "B站搜索",
        "https://search.bilibili.com/all?keyword=" +
          encodeURIComponent("AI 应用"),
      );
      link(
        videoSearch,
        "抖音搜索",
        "https://www.douyin.com/search/" + encodeURIComponent("AI 应用"),
      );
      const shownVideos = videoExpanded ? videos : videos.slice(0, 4);
      if (!videos.length)
        news.box.createEl("small", {
          text: "点「刷新」抓取 B 站和抖音的 AI 视频；首次同步可能需要几秒。",
        });
      for (const v of shownVideos) {
        const row = news.box.createDiv({ cls: "sb-video" }),
          cover = row.createEl("a", {
            cls: "sb-video-cover",
            href: v.url,
            attr: { target: "_blank", rel: "noopener noreferrer" },
          });
        if (v.cover) {
          const img = cover.createEl("img", {
            attr: { src: v.cover, alt: v.title, loading: "lazy" },
          });
          img.onerror = () => {
            img.remove();
            cover.addClass("is-broken");
          };
        }
        cover.createEl("span", {
          cls: "sb-video-platform",
          text: v.platformName || (v.platform === "douyin" ? "抖音" : "B站"),
        });
        if (v.duration)
          cover.createEl("span", {
            cls: "sb-video-duration",
            text: v.duration,
          });
        const body = row.createDiv({ cls: "sb-video-body" }),
          h = body.createEl("h4");
        link(h, v.title, v.url);
        body.createEl("small", {
          cls: "sb-video-meta",
          text: [
            v.author,
            v.play ? "▶ " + fmtCount(v.play) : "",
            v.time ? String(v.time).slice(0, 10) : "",
          ]
            .filter(Boolean)
            .join(" · "),
        });
        if (v.desc)
          body.createEl("p", { cls: "sb-video-desc", text: v.desc });
        const a = body.createDiv({
          cls: "brain-actions sb-video-actions",
        });
        link(a, "打开视频", v.url);
        button(a, "记入收件箱", async () => {
          const f = await this.ensure(inboxPath, "# 随手记\n");
          await this.app.vault.process(
            f,
            (s) =>
              s.trimEnd() +
              "\n\n" +
              today +
              " · [" +
              v.title +
              "](" +
              v.url +
              ")\n",
          );
          this.signal();
        });
      }
      if (videos.length > shownVideos.length)
        news.box.createEl("small", {
          cls: "sb-fold-hint",
          text: "显示前 " + shownVideos.length + " 条 · 点右上角展开全部",
        });
      if (wideMode) this.layoutWideCards(grid);
    };
    if (
      this.state.inspiration?.status === "loading" &&
      !this.state.inspiration.progress
    ) {
      for (const [id, b] of Object.entries(this.state.bindings || {}))
        if (b.kind === "inspiration") delete this.state.bindings[id];
      this.state.inspiration = {
        ...this.state.inspiration,
        status: "error",
        error: "上次解析没有完成，点“重新解析”即可再试。",
        progress: { step: 3, failed: true },
      };
      await this.save();
    }
    if (
      this.state.inspiration?.status === "loading" &&
      Date.now() - Date.parse(this.state.inspiration.at || 0) > 60000
    )
      setTimeout(async () => {
        if (this.state.inspiration?.status !== "loading") return;
        const info = this.inspirationRuntimeInfo();
        if (
          !info.has ||
          (!info.working &&
            (!info.attention || info.attention.kind !== "action-required"))
        )
          await this.failInspiration(
            "AI 会话已中断（可能被关闭或重载），请点重新解析。",
          );
      }, 3000);
    await render();
    auto();
    if (active) this.quotaMonitor?.refresh();
  }
  async carry(w) {
    const day = new Date(w.days[0] + "T12:00:00");
    day.setDate(day.getDate() - 7);
    const prev = week(day),
      file = this.app.vault.getAbstractFileByPath(prev.file);
    if (!file) throw Error("上周还没有周计划笔记");
    const src = await this.app.vault.read(file);
    const rows = [
      ...new Set(
        ["week", ...prev.days].flatMap((d) =>
          taskRows(src, head(d))
            .filter((t) => !t.done)
            .map((t) => t.text),
        ),
      ),
    ];
    if (!rows.length) throw Error("上周没有未完成事项");
    this.modal("移入本周目标", (el, m) => {
      const cs = rows.map((t) => {
        const l = el.createEl("label", { cls: "sb-check" }),
          c = l.createEl("input", { attr: { type: "checkbox" } });
        l.appendText(t);
        return c;
      });
      button(
        el,
        "加入本周",
        async () => {
          const selected = rows.filter((_, i) => cs[i].checked);
          if (!selected.length) return;
          const f = await this.weekFile(w);
          await this.app.vault.process(f, (s) => {
            const n = selected.reduce((a, t) => addTask(a, head("week"), t), s);
            return n === s
              ? s
              : changeSection(n, "## 计划变更", (ls) => [
                  ...ls,
                  "- 承接自 [[" +
                    prev.file.slice(0, -3) +
                    "]]：" +
                    selected.join("；"),
                ]);
          });
          m.close();
          this.signal();
        },
        true,
      );
    });
  }
}
class Settings extends PluginSettingTab {
  constructor(app, p) {
    super(app, p);
    this.p = p;
  }
  display() {
    const el = this.containerEl;
    const p = this.p;
    el.empty();
    el.createEl("h2", { text: "第二大脑看板设置" });

    // --- Section 1: 模型接口管理 ---
    el.createEl("h3", { text: "1. 模型接口（初始化 & 一键导入）" });
    const actions = el.createDiv({ cls: "brain-actions sb-settings-actions" });
    button(actions, "＋ 新增模型接口（向导）", () => p.openModelWizard(), true);
    button(actions, "导入 / 导出 JSON · .env", () => p.openImportExportModal());

    const profiles = p.apiProfiles();
    if (!profiles.length) {
      el.createEl("p", {
        cls: "sb-hint",
        text: "尚未添加 API 接口。支持 DeepSeek、OpenAI、Anthropic Claude、Google Gemini、OpenRouter、硅基流动、百炼 Qwen、Kimi、智谱 GLM、火山方舟、MiniMax、Grok、Ollama/LM Studio 本地等。",
      });
    } else {
      const box = el.createDiv({ cls: "sb-profile-list" });
      for (const prof of profiles) {
        const row = box.createDiv({ cls: "sb-profile-row" });
        const meta = row.createDiv({ cls: "sb-profile-meta" });
        const isDefault = p.state.activeProfileId === prof.id && p.state.engine === "api";
        meta.createEl("strong", {
          text: (isDefault ? "★ " : "") + prof.name + " · " + (prof.model || "未选模型"),
        });
        const hasKey = prof.keyRequired === false || Boolean(p.getSecretForProfile(prof));
        meta.createEl("small", {
          text:
            prof.protocol +
            " · " +
            prof.baseUrl +
            " · " +
            (prof.keyRequired === false ? "免 Key" : hasKey ? "已存 Key" : "⚠ 未填 Key"),
        });
        const rowBtns = row.createDiv({ cls: "sb-profile-btns" });
        if (!isDefault) {
          button(rowBtns, "设默认", async () => {
            p.state.activeProfileId = prof.id;
            p.state.engine = "api";
            p.state.chatChoice = "api:" + prof.id;
            await p.save();
            p.signal();
            this.display();
          });
        }
        button(rowBtns, "测试", async () => {
          const res = await p.testProfileConnection(prof);
          new Notice(prof.name + " 连接成功（" + res.latencyMs + " ms）");
        });
        button(rowBtns, "编辑", () => p.openModelWizard(prof));
        button(rowBtns, "删除", async () => {
          p.clearSecretForProfile(prof.id);
          p.state.apiProfiles = p.apiProfiles().filter((x) => x.id !== prof.id);
          if (p.state.activeProfileId === prof.id) {
            p.state.activeProfileId = p.state.apiProfiles[0]?.id || "";
          }
          if (p.state.chatChoice === "api:" + prof.id) {
            p.state.chatChoice = p.state.activeProfileId ? "api:" + p.state.activeProfileId : "";
          }
          await p.save();
          p.signal();
          this.display();
        });
      }
    }

    const cl = p.getClaudianPlugin();
    el.createEl("p", {
      cls: "sb-hint",
      text: cl
        ? "已检测到 Claudian 插件，其所有已启用提供商的模型会自动出现在规划选择器中。"
        : "未检测到 Claudian（可选插件）。不影响 API 模式与看板全部功能。",
    });

    // --- Section 2: CodexBar 额度 & DeepSeek 余额 ---
    el.createEl("h3", { text: "2. CodexBar 额度与 DeepSeek 余额" });
    new Setting(el)
      .setName("CodexBar CLI 路径（可选）")
      .setDesc("用于读取 Codex、Gemini Antigravity、DeepSeek Harness 额度；配置文件保存在本机 AppData，不会写入仓库。")
      .addButton((b) =>
        b.setButtonText("配置 / 自动检测").onClick(() => p.openCodexBarModal()),
      );
    new Setting(el)
      .setName("免 CLI 直查 DeepSeek 官方余额")
      .setDesc("使用已配置的 DeepSeek API Key 调用官方 /user/balance 接口。")
      .addToggle((t) =>
        t.setValue(p.state.deepseekBalanceEnabled !== false).onChange(async (v) => {
          p.state.deepseekBalanceEnabled = v;
          await p.save();
          p.quotaMonitor?.refresh(true);
        }),
      );
    new Setting(el)
      .setName("显示当前公网 IP")
      .setDesc("默认使用本机 Chrome 无头模式查询（反映代理出口）。")
      .addToggle((t) =>
        t.setValue(p.state.showChromeIp !== false).onChange(async (v) => {
          p.state.showChromeIp = v;
          await p.save();
          p.quotaMonitor?.refresh(true);
        }),
      );
    new Setting(el)
      .setName("无 Chrome 时使用普通请求回退查 IP")
      .addToggle((t) =>
        t.setValue(p.state.ipFallbackFetch !== false).onChange(async (v) => {
          p.state.ipFallbackFetch = v;
          await p.save();
          p.quotaMonitor?.refresh(true);
        }),
      );

    // --- Section 3: 内容来源 ---
    el.createEl("h3", { text: "3. 内容与视频来源" });
    for (const [k, title] of [
      ["videoKeywords", "视频关键词（逗号分隔，用于 B 站和抖音 AI 视频）"],
      ["douyinSeeds", "抖音精选视频链接（可选，每行一个；留空则仅显示热榜/搜索入口）"],
      ["watch", "关注仓库（owner/repo，空格或换行分隔，最多 8 个）"],
      ["topic", "发现新项目的 GitHub topic"],
    ]) {
      const s = new Setting(el).setName(title);
      s.addTextArea((t) =>
        t.setValue(p.state[k] || "").onChange(async (v) => {
          p.state[k] = v.trim();
          await p.save();
        }),
      );
    }
    new Setting(el)
      .setName("刷新时自动整理有公开字幕的外语视频")
      .addToggle((t) =>
        t.setValue(p.state.autoArticles !== false).onChange(async (v) => {
          p.state.autoArticles = v;
          await p.save();
        }),
      );
    el.createEl("p", {
      cls: "sb-hint",
      text: "安全提示：所有 API Key 均优先保存于 Obsidian 安全密钥库（secretStorage），也支持系统环境变量（DEEPSEEK_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY / SB_MODEL_KEY 等）。YouTube 搜索可选 SB_YOUTUBE_KEY。",
    });
  }
}
module.exports = Dashboard;
