# CodexBar Harness Edition Patch

本目录记录了相对于上游 [nesszer/Win-CodexBar](https://github.com/nesszer/Win-CodexBar)（MIT License，基线提交 `f0b45ed`）用于支持 **DeepSeek Harness 余额查询（`source: "harness"`）** 的增量补丁。

## 文件清单

- `codexbar-harness.patch`：对上游仓库的完整 `git diff`
- `harness_account.rs`：新增的 `rust/src/providers/deepseek/harness_account.rs`

## 说明

- **仓库中不提交 `.exe` 二进制文件**；预编译好的精简版 `codexbar-cli.exe`（Windows x64 Release stripped）请放在 GitHub Releases 的独立附件中下载。
- 如果用户只需查看 **DeepSeek 官方 API 余额**，**无需下载或配置 CodexBar CLI**——直接在「第二大脑看板」插件中填入 DeepSeek API Key 即可。
- 仅当需要同时查看 **Codex (OAuth)**、**Gemini (Antigravity)** 或 **DeepSeek Harness** 账户额度时，才需要安装并本机登录 `codexbar-cli.exe`。

## 自行复现精简 Release 编译

```powershell
git clone https://github.com/nesszer/Win-CodexBar.git
cd Win-CodexBar
git checkout f0b45ed
git apply path\to\codexbar-harness.patch
Copy-Item path\to\harness_account.rs rust\src\providers\deepseek\harness_account.rs

$env:CARGO_PROFILE_RELEASE_OPT_LEVEL = "3"
$env:CARGO_PROFILE_RELEASE_LTO = "thin"
$env:CARGO_PROFILE_RELEASE_STRIP = "symbols"
$env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = "1"
cargo build --release -p codexbar --bin codexbar
```
