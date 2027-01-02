# 第二大脑 · 可初始化分享版（Second Brain Starter）

基于 [ziyu-llm/obsidian-ai-dashboard](https://github.com/ziyu-llm/obsidian-ai-dashboard)（MIT）深度改造的 Obsidian 个人规划看板初始化发行版，集成 **主流大模型 API 一键接入与导入**、**免 Dataview 原生视图**、**DeepSeek 官方余额直查** 与 **可选 CodexBar 额度面板**。

> **隐私承诺**：本仓库与安装包采用严格白名单构建，**不包含任何个人笔记、历史对话、`data.json`、`.claudian/`、API 密钥、本机路径或公网 IP 记录**。

## ✨ 核心特性

- **开箱即用原生视图**：点击 Obsidian 左侧「仪表盘」图标即可直接打开完整规划板（也保留 `第二大脑.md` 原生 `second-brain` 代码块与旧版 Dataview 兼容桥）。
- **单个 `.exe` 一键全家桶安装器（v1.2.0）**：Windows 双击 `SecondBrain-Setup-v1.2.0.exe` 即可一站式完成：
  - 若本机**未安装 Obsidian**，自动从官网 GitHub Release 下载并静默安装（SHA-256 校验）；
  - 无损挂载到已有 Obsidian 库，**或** 一键创建全新空白「第二大脑」库；
  - 自动从本项目 Release 下载并配置 **CodexBar CLI（Harness 版）**，可选下载 **CodexBar 桌面托盘端**（方便 GUI 登录 Codex / Gemini / DeepSeek）；
  - 联网从 GitHub 官方 Release 自动下载并启用配套第三方插件（`Dataview`、可选 `Claudian`、`Obsidian Git`、`Commander`）；
  - 安装完成后自动打开 Obsidian 并定位到「第二大脑」。
- **主流大模型 API 全覆盖 + 超低门槛导入**：
  - 支持 **4 种原生协议**：OpenAI Chat Completions 兼容、OpenAI Responses API、Anthropic Claude Messages API、Google Gemini 原生 API；
  - 内置 18+ 预设：DeepSeek、OpenAI、Claude、Gemini、OpenRouter、硅基流动、阿里云百炼 Qwen、Moonshot Kimi、智谱 GLM、火山方舟、MiniMax、xAI Grok、Groq、Together、Mistral、Ollama / LM Studio 本地免 Key 等；
  - **3 步向导**：选预设 → 粘 Key → 点「拉取模型 / 测试连接」→ 保存；
  - **一键导入 / 导出**：支持 JSON 文件、粘贴 JSON 或 `.env` 文件批量识别；API Key 仅写入 Obsidian 本机 `secretStorage`，导出自动剥离全部 Key；
  - 若本机启用了 **Claudian**，自动识别其**所有已启用提供商**的模型（不再写死单一服务商）。
- **CodexBar 额度 & DeepSeek 官方余额**：
  - **免 CLI 直查 DeepSeek 官方余额**：填好 DeepSeek API Key 即可调用 `GET https://api.deepseek.com/user/balance`；
  - **可选挂载 `codexbar-cli.exe`**：查看 Codex (OAuth)、Gemini Antigravity (CLI) 与 DeepSeek Harness 余额，设置页提供「自动检测 / 浏览 / 测试读取」；
  - 可开关公网 IP 显示（优先 Chrome 无头模式反映代理出口，无 Chrome 时可选回退）。

## 🚀 快速开始

### 方式一：Windows 一键安装包（推荐）

1. 前往 Releases 下载 `SecondBrain-Setup-v1.2.0.exe`；
2. 双击运行，选择「创建全新空白库」或「挂载到已有库」，按需勾选 Obsidian 自动安装、CodexBar 组件与第三方插件；
3. 点击「一键安装并启动」，进入 Obsidian 后信任并启用第三方插件；
4. 点击左侧「仪表盘」图标，再点击顶部右上角「**接入模型**」，完成 1 分钟配置即可使用。

> 提示：由于安装包为个人开源未做代码签名，Windows SmartScreen 首次打开可能提示“已保护你的电脑”，点击「更多信息 → 仍要运行」即可。

### 方式二：手动安装 / macOS · Linux 用户

1. 将 `plugin/second-brain-dashboard/` 复制到你的 Obsidian 库 `.obsidian/plugins/second-brain-dashboard/`；
2. 将 `vault-template/第二大脑.md`、`第二大脑使用指南.md` 复制到库根目录（可选）；
3. 在 Obsidian「设置 → 第三方插件」启用「第二大脑看板」。

### 方式三：可选 CodexBar Harness 版组件（CLI + 桌面托盘端）

安装器默认已支持一键自动下载并校验配置，无需手动搬运文件。如需单独下载，请前往 Releases：

- `codexbar-cli-harness-win-x64.zip`（7.26 MB，供插件调用读取 Codex / Gemini Antigravity / DeepSeek Harness 额度）
- `codexbar-desktop-harness-win-x64.zip`（11.24 MB，可选桌面托盘端，方便 GUI 登录和查看）

补丁源码与复现步骤见 [docs/codexbar-harness/README.md](docs/codexbar-harness/README.md)。

## 📁 仓库结构

```text
second-brain-starter/
├── plugin/second-brain-dashboard/   # 插件本体（main.js, styles.css, llm-providers.cjs, codexbar-quota.cjs, data.example.json）
├── vault-template/                  # 空白初始化库模板（无任何个人数据）
├── launcher/                        # Windows 单文件安装器源码（C# WinForms）
├── scripts/                         # 白名单打包与防泄漏自检脚本
├── docs/codexbar-harness/           # Win-CodexBar Harness 增量补丁与编译说明
└── THIRD_PARTY_NOTICES.md           # 上游 MIT 开源声明
```

## 🔐 开发与发布自检

```powershell
# 构建 payload.zip、编译单文件 EXE 安装器并执行隐私/密钥自动审计
powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1
```

## 📄 许可协议

遵循上游开源协议，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
