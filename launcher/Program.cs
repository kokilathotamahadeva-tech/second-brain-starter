using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace SecondBrainSetup
{
    internal sealed class PluginSpec
    {
        public string Id;
        public string Label;
        public string Repo;
        public bool DefaultChecked;
        public string DefaultDataJson;

        public PluginSpec(string id, string label, string repo, bool defaultChecked, string defaultDataJson)
        {
            Id = id;
            Label = label;
            Repo = repo;
            DefaultChecked = defaultChecked;
            DefaultDataJson = defaultDataJson;
        }
    }

    internal sealed class ReleaseAssetInfo
    {
        public string Name;
        public string DownloadUrl;
        public long Size;
        public string Sha256;
    }

    internal static class InstallerCore
    {
        public const string AppVersion = "1.2.1";
        private const string OwnRepo = "kokilathotamahadeva-tech/second-brain-starter";
        private const string ObsidianRepo = "obsidianmd/obsidian-releases";
        private const string CodexBarCliAssetName = "codexbar-cli-harness-win-x64.zip";
        private const string CodexBarDesktopAssetName = "codexbar-desktop-harness-win-x64.zip";
        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        public static readonly PluginSpec[] ThirdPartyPlugins = new PluginSpec[]
        {
            new PluginSpec(
                "dataview",
                "Dataview（兼容旧版脚本/查询，推荐）",
                "blacksmithgu/obsidian-dataview",
                true,
                "{\n  \"enableDataviewJs\": true,\n  \"enableInlineDataview\": true,\n  \"enableInlineDataviewJs\": false,\n  \"allowHtml\": true\n}\n"
            ),
            new PluginSpec(
                "realclaudian",
                "Claudian（AI 对话栏联动，下载为空白无配置）",
                "YishenTu/claudian",
                true,
                null
            ),
            new PluginSpec(
                "obsidian-git",
                "Obsidian Git（自动备份库，可选）",
                "Vinzent03/obsidian-git",
                false,
                null
            ),
            new PluginSpec(
                "cmdr",
                "Commander（自定义工具栏图标，可选）",
                "jsmorabito/obsidian-commander",
                false,
                null
            )
        };

        public static string NormalizeVaultPath(string p)
        {
            if (string.IsNullOrWhiteSpace(p)) return "";
            string full = Path.GetFullPath(p.Trim());
            return full.TrimEnd('\\', '/');
        }

        public static string VaultDigest(string vaultPath)
        {
            string norm = NormalizeVaultPath(vaultPath).ToLowerInvariant();
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(norm));
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString().Substring(0, 20);
            }
        }

        public static string ManagedBinDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ObsidianSecondBrain",
                "bin");
        }

        public static string ManagedDesktopDir()
        {
            return Path.Combine(ManagedBinDir(), "desktop");
        }

        public static List<string> FindExistingVaults()
        {
            List<string> list = new List<string>();
            try
            {
                string cfg = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "obsidian", "obsidian.json");
                if (!File.Exists(cfg)) return list;
                string raw = File.ReadAllText(cfg, Encoding.UTF8);
                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> root = js.DeserializeObject(raw) as Dictionary<string, object>;
                if (root == null || !root.ContainsKey("vaults")) return list;
                Dictionary<string, object> vaults = root["vaults"] as Dictionary<string, object>;
                if (vaults == null) return list;
                foreach (KeyValuePair<string, object> kv in vaults)
                {
                    Dictionary<string, object> entry = kv.Value as Dictionary<string, object>;
                    if (entry != null && entry.ContainsKey("path"))
                    {
                        string vp = entry["path"] as string;
                        if (!string.IsNullOrWhiteSpace(vp) && Directory.Exists(vp))
                        {
                            list.Add(NormalizeVaultPath(vp));
                        }
                    }
                }
            }
            catch { }
            return list;
        }

        public static List<string> DetectCodexBarCli()
        {
            List<string> found = new List<string>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string[] roots = new string[]
            {
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
            };
            List<string> candidates = new List<string>();
            candidates.Add(Path.Combine(ManagedBinDir(), "codexbar-cli.exe"));
            foreach (string r in roots)
            {
                if (string.IsNullOrEmpty(r)) continue;
                candidates.Add(Path.Combine(r, "Programs", "CodexBar", "codexbar-cli.exe"));
                candidates.Add(Path.Combine(r, "CodexBar", "codexbar-cli.exe"));
                candidates.Add(Path.Combine(r, "ObsidianSecondBrain", "bin", "codexbar-cli.exe"));
            }
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(Path.PathSeparator))
            {
                if (!string.IsNullOrWhiteSpace(dir))
                {
                    candidates.Add(Path.Combine(dir.Trim(), "codexbar-cli.exe"));
                }
            }
            foreach (string c in candidates)
            {
                try
                {
                    if (File.Exists(c) && seen.Add(Path.GetFullPath(c)))
                        found.Add(Path.GetFullPath(c));
                }
                catch { }
            }
            return found;
        }

        public static string FindObsidianExe()
        {
            string local = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Obsidian", "Obsidian.exe");
            if (File.Exists(local)) return local;
            string localPrograms = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "obsidian", "Obsidian.exe");
            if (File.Exists(localPrograms)) return localPrograms;
            string pf = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "Obsidian", "Obsidian.exe");
            if (File.Exists(pf)) return pf;
            string pfx86 = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                "Obsidian", "Obsidian.exe");
            if (File.Exists(pfx86)) return pfx86;
            try
            {
                using (RegistryKey rk = Registry.CurrentUser.OpenSubKey(@"Software\Classes\obsidian\shell\open\command"))
                {
                    if (rk != null)
                    {
                        string val = rk.GetValue(null) as string;
                        if (!string.IsNullOrEmpty(val))
                        {
                            Match m = Regex.Match(val, "^\"([^\"]+\\.exe)\"", RegexOptions.IgnoreCase);
                            if (m.Success && File.Exists(m.Groups[1].Value)) return m.Groups[1].Value;
                        }
                    }
                }
            }
            catch { }
            return null;
        }

        public static List<string> RunInstall(
            string vaultPath,
            bool createNew,
            bool installObsidian,
            bool downloadCodexBarCli,
            bool downloadCodexBarDesktop,
            List<string> selectedPluginIds,
            string codexBarExe,
            bool openObsidian,
            bool launchCodexBarDesktop,
            Action<string> log,
            Action<int, string> progress)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768 | SecurityProtocolType.Tls;
            List<string> failures = new List<string>();

            string vault = NormalizeVaultPath(vaultPath);
            if (string.IsNullOrEmpty(vault)) throw new ArgumentException("请先选择或填写 Obsidian 库目录。");

            if (createNew)
            {
                log("正在创建空白「第二大脑」库：" + vault);
                Directory.CreateDirectory(vault);
            }
            else if (!Directory.Exists(vault))
            {
                throw new DirectoryNotFoundException("找不到指定的库目录：" + vault);
            }

            // 1. Auto-install Obsidian if missing and requested
            string obsExe = FindObsidianExe();
            if (obsExe == null && installObsidian)
            {
                progress(5, "正在获取官方 Obsidian 安装包信息…");
                try
                {
                    obsExe = DownloadAndInstallObsidian(log, progress);
                    if (obsExe == null)
                    {
                        RecordFailure(failures, log, "安装 Obsidian", "未检测到已安装的 Obsidian，请完成安装向导或前往 https://obsidian.md/download 手动安装。");
                    }
                }
                catch (Exception ex)
                {
                    RecordFailure(failures, log, "安装 Obsidian", ex.Message + "。请前往 https://obsidian.md/download 手动安装。");
                }
            }
            else if (obsExe != null)
            {
                log("✓ 检测到本机已安装 Obsidian：" + obsExe);
            }

            string obsDir = Path.Combine(vault, ".obsidian");
            string pluginsDir = Path.Combine(obsDir, "plugins");
            Directory.CreateDirectory(pluginsDir);
            progress(28, "正在安装第二大脑插件与空白模板…");

            // 2. Ensure base Obsidian config files only if missing (non-destructive!)
            EnsureFileIfMissing(Path.Combine(obsDir, "app.json"), "{}\n");
            EnsureFileIfMissing(Path.Combine(obsDir, "appearance.json"), "{\n  \"showRibbon\": true,\n  \"theme\": \"moonstone\"\n}\n");
            EnsureFileIfMissing(Path.Combine(obsDir, "core-plugins.json"),
                "{\n  \"file-explorer\": true,\n  \"global-search\": true,\n  \"switcher\": true,\n  \"graph\": true,\n  \"backlink\": true,\n  \"canvas\": true,\n  \"outgoing-link\": true,\n  \"tag-pane\": true,\n  \"properties\": true,\n  \"page-preview\": true,\n  \"daily-notes\": true,\n  \"templates\": true,\n  \"note-composer\": true,\n  \"command-palette\": true,\n  \"editor-status\": true,\n  \"bookmarks\": true,\n  \"outline\": true,\n  \"word-count\": true,\n  \"file-recovery\": true\n}\n");

            // 3. Extract embedded whitelist payload.zip
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream("payload.zip"))
            {
                if (stream == null) throw new InvalidOperationException("安装包损坏：缺少内置 payload.zip 资源。");
                using (ZipArchive zip = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in zip.Entries)
                    {
                        string rel = entry.FullName.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
                        if (string.IsNullOrEmpty(rel) || rel.EndsWith("\\") || rel.EndsWith("/")) continue;
                        if (rel.EndsWith("data.json", StringComparison.OrdinalIgnoreCase) &&
                            !rel.EndsWith("data.example.json", StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                        if (rel.StartsWith(".claudian", StringComparison.OrdinalIgnoreCase)) continue;

                        string dst = Path.GetFullPath(Path.Combine(vault, rel));
                        string vaultPrefix = vault.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                        if (!dst.StartsWith(vaultPrefix, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidOperationException("检测到非法路径：" + rel);
                        }

                        Directory.CreateDirectory(Path.GetDirectoryName(dst));
                        bool isVaultTemplate = !rel.StartsWith(".obsidian\\plugins\\second-brain-dashboard\\", StringComparison.OrdinalIgnoreCase);
                        FileStream output;
                        try
                        {
                            output = new FileStream(dst, isVaultTemplate ? FileMode.CreateNew : FileMode.Create, FileAccess.Write, FileShare.None);
                        }
                        catch (IOException)
                        {
                            if (!isVaultTemplate || !File.Exists(dst)) throw;
                            log("  保留已有文件：" + rel);
                            continue;
                        }
                        using (output)
                        using (Stream es = entry.Open())
                        {
                            es.CopyTo(output);
                        }
                    }
                }
            }

            string[] emptyDirs = new string[] { "计划", "灵感\\解析", "随手记", "模型档案", "学习" };
            foreach (string d in emptyDirs) Directory.CreateDirectory(Path.Combine(vault, d));
            log("✓ 已安装「第二大脑看板」插件与空白模板（不含任何个人记录或密钥）");
            progress(38, "正在安装配套第三方插件…");

            // 4. Community plugins list + optional GitHub Release downloads
            List<string> enabledIds = ReadCommunityPlugins(Path.Combine(obsDir, "community-plugins.json"));
            AddUnique(enabledIds, "second-brain-dashboard");

            int totalPlugins = selectedPluginIds.Count;
            int done = 0;
            foreach (string pid in selectedPluginIds)
            {
                PluginSpec spec = null;
                foreach (PluginSpec s in ThirdPartyPlugins)
                {
                    if (string.Equals(s.Id, pid, StringComparison.OrdinalIgnoreCase)) { spec = s; break; }
                }
                if (spec == null)
                {
                    RecordFailure(failures, log, "安装插件 " + pid, "不支持该插件 ID。");
                    continue;
                }
                done++;
                int basePct = 38 + (int)(26.0 * (done - 1) / Math.Max(1, totalPlugins));
                progress(basePct, "正在下载插件 " + spec.Id + "…");
                try
                {
                    log("正在从 GitHub 官方 Release 下载 " + spec.Id + " (" + spec.Repo + ")…");
                    DownloadGitHubPlugin(spec, Path.Combine(pluginsDir, spec.Id), log);
                    AddUnique(enabledIds, spec.Id);
                    log("✓ 已安装并启用 " + spec.Id);
                }
                catch (Exception ex)
                {
                    RecordFailure(failures, log, "安装 " + spec.Label, ex.Message + "。可在 Obsidian 插件市场手动安装。");
                }
            }
            WriteCommunityPlugins(Path.Combine(obsDir, "community-plugins.json"), enabledIds);

            // 5. CodexBar CLI (either user-provided path OR one-click download from our GitHub Release)
            string finalCliPath = "";
            string cliPathError = null;
            if (!string.IsNullOrWhiteSpace(codexBarExe))
            {
                try
                {
                    string candidate = Path.GetFullPath(codexBarExe.Trim());
                    if (string.Equals(Path.GetFileName(candidate), "codexbar-cli.exe", StringComparison.OrdinalIgnoreCase) &&
                        File.Exists(candidate))
                    {
                        finalCliPath = candidate;
                    }
                    else
                    {
                        cliPathError = "指定的路径无效或文件不存在。";
                    }
                }
                catch (Exception ex)
                {
                    cliPathError = ex.Message;
                }
            }

            if (string.IsNullOrEmpty(finalCliPath) && downloadCodexBarCli)
            {
                progress(68, "正在下载 CodexBar CLI（Harness 版）…");
                try
                {
                    finalCliPath = DownloadAndExtractCodexBarCli(log, progress);
                }
                catch (Exception ex)
                {
                    RecordFailure(failures, log, "下载 CodexBar CLI", ex.Message + "。可稍后在插件设置中配置。");
                }
            }
            else if (cliPathError != null)
            {
                RecordFailure(failures, log, "绑定 CodexBar CLI", cliPathError);
            }

            if (!string.IsNullOrEmpty(finalCliPath))
            {
                try
                {
                    string cacheDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "ObsidianSecondBrain",
                        VaultDigest(vault));
                    Directory.CreateDirectory(cacheDir);
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    string json = js.Serialize(new Dictionary<string, string> { { "executable", finalCliPath } });
                    File.WriteAllText(Path.Combine(cacheDir, "codexbar-cli.json"), json, Utf8NoBom);
                    log("✓ 已绑定 CodexBar CLI：" + finalCliPath);
                }
                catch (Exception ex)
                {
                    RecordFailure(failures, log, "绑定 CodexBar CLI", ex.Message);
                }
            }

            // 6. Optional CodexBar Desktop tray app (GUI helper for easy provider login)
            string desktopExePath = "";
            if (downloadCodexBarDesktop)
            {
                progress(82, "正在下载 CodexBar 桌面托盘端…");
                try
                {
                    desktopExePath = DownloadAndExtractCodexBarDesktop(log, progress);
                }
                catch (Exception ex)
                {
                    RecordFailure(failures, log, "下载 CodexBar 桌面端", ex.Message);
                }
                if (!string.IsNullOrEmpty(desktopExePath))
                {
                    TryCreateDesktopShortcut("CodexBar Harness", desktopExePath, "CodexBar Harness 桌面托盘端（用于登录查看 Codex / Gemini / DeepSeek 额度）", log, failures);
                }
            }

            progress(94, "正在收尾并注册库路径…");
            if (obsExe != null) RegisterVaultInObsidianJson(vault, log, failures);

            if (launchCodexBarDesktop && !string.IsNullOrEmpty(desktopExePath) && File.Exists(desktopExePath))
            {
                try
                {
                    Process.Start(new ProcessStartInfo(desktopExePath)
                    {
                        WorkingDirectory = Path.GetDirectoryName(desktopExePath),
                        UseShellExecute = true
                    });
                    log("✓ 已启动 CodexBar 桌面托盘端");
                }
                catch (Exception ex)
                {
                    RecordFailure(failures, log, "启动 CodexBar 桌面端", ex.Message);
                }
            }

            if (openObsidian)
            {
                if (obsExe != null)
                {
                    string uri = "obsidian://open?path=" + Uri.EscapeDataString(vault);
                    try
                    {
                        Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                        log("✓ 正在打开 Obsidian…");
                    }
                    catch
                    {
                        try
                        {
                            Process.Start(new ProcessStartInfo(obsExe) { UseShellExecute = true });
                            log("✓ 已启动 Obsidian，请在库列表打开：" + vault);
                        }
                        catch (Exception ex)
                        {
                            RecordFailure(failures, log, "打开 Obsidian", ex.Message);
                        }
                    }
                }
                else if (!installObsidian)
                {
                    RecordFailure(failures, log, "打开 Obsidian", "未检测到 Obsidian。请前往 https://obsidian.md/download 安装，再打开库：" + vault);
                }
            }

            progress(100, failures.Count == 0 ? "安装完成" : "安装完成，部分项目失败");
            log("进入 Obsidian 后：① 点「信任作者并启用」 → ② 点左侧「仪表盘」 → ③ 点右上角「接入模型」。");
            return failures;
        }

        private static void RecordFailure(List<string> failures, Action<string> log, string step, string reason)
        {
            string message = step + "：" + reason;
            failures.Add(message);
            log("⚠ " + message);
        }

        public static string FormatFailures(List<string> failures)
        {
            return "以下项目未完成：\n• " + string.Join("\n• ", failures);
        }

        private static string DownloadAndInstallObsidian(Action<string> log, Action<int, string> progress)
        {
            List<ReleaseAssetInfo> assets = GetReleaseAssets(ObsidianRepo);
            ReleaseAssetInfo picked = null;
            foreach (ReleaseAssetInfo a in assets)
            {
                string lower = a.Name.ToLowerInvariant();
                if (lower.StartsWith("obsidian-") && lower.EndsWith(".exe") &&
                    !lower.Contains("arm64") && !lower.Contains("ia32") && !lower.Contains("32"))
                {
                    picked = a;
                    break;
                }
            }
            if (picked == null) throw new InvalidOperationException("未在 Obsidian 官方 Release 中找到 Windows x64 安装包。");

            string tmpExe = Path.Combine(Path.GetTempPath(), "SecondBrain-" + picked.Name);
            log("正在下载官方 Obsidian 安装包：" + picked.Name + "（约 " + (picked.Size / 1024 / 1024) + " MB）…");
            DownloadFileWithProgress(picked.DownloadUrl, tmpExe, 5, 22, "下载 Obsidian", progress);
            VerifyAssetIntegrity(tmpExe, picked.Sha256, 50L * 1024 * 1024, log);

            progress(23, "正在静默安装 Obsidian（约 15–40 秒）…");
            log("正在静默安装 Obsidian…");
            ProcessStartInfo psi = new ProcessStartInfo(tmpExe, "/S") { UseShellExecute = true };
            using (Process proc = Process.Start(psi))
            {
                if (proc != null)
                {
                    bool exited = proc.WaitForExit(300000);
                    if (!exited)
                    {
                        log("⚠ 静默安装超时，请留意弹出的 Obsidian 安装向导窗口。");
                    }
                    else if (proc.ExitCode != 0)
                    {
                        log("⚠ 静默安装返回退出码 " + proc.ExitCode + "，尝试打开交互式安装窗口…");
                        Process.Start(new ProcessStartInfo(tmpExe) { UseShellExecute = true });
                    }
                }
            }

            string found = FindObsidianExe();
            if (found != null)
            {
                log("✓ Obsidian 安装完成：" + found);
                try { File.Delete(tmpExe); } catch { }
            }
            else
            {
                log("⚠ 未检测到 Obsidian 安装完成路径，安装包已保留在：" + tmpExe);
            }
            return found;
        }

        private static string DownloadAndExtractCodexBarCli(Action<string> log, Action<int, string> progress)
        {
            List<ReleaseAssetInfo> assets = GetReleaseAssets(OwnRepo);
            ReleaseAssetInfo picked = FindAsset(assets, CodexBarCliAssetName);
            if (picked == null) throw new InvalidOperationException("当前 Release 未包含 " + CodexBarCliAssetName);

            string tmpZip = Path.Combine(Path.GetTempPath(), "SecondBrain-" + CodexBarCliAssetName);
            log("正在下载 CodexBar CLI（" + FormatSize(picked.Size) + "）…");
            DownloadFileWithProgress(picked.DownloadUrl, tmpZip, 68, 78, "下载 CodexBar CLI", progress);
            VerifyAssetIntegrity(tmpZip, picked.Sha256, 1024 * 1024, log);

            string dstDir = ManagedBinDir();
            Directory.CreateDirectory(dstDir);
            ExtractZipOverwrite(tmpZip, dstDir);
            try { File.Delete(tmpZip); } catch { }

            string exe = Path.Combine(dstDir, "codexbar-cli.exe");
            if (!File.Exists(exe)) throw new InvalidOperationException("压缩包中缺少 codexbar-cli.exe");
            log("✓ CodexBar CLI 已解压到：" + dstDir);
            return exe;
        }

        private static string DownloadAndExtractCodexBarDesktop(Action<string> log, Action<int, string> progress)
        {
            List<ReleaseAssetInfo> assets = GetReleaseAssets(OwnRepo);
            ReleaseAssetInfo picked = FindAsset(assets, CodexBarDesktopAssetName);
            if (picked == null) throw new InvalidOperationException("当前 Release 未包含 " + CodexBarDesktopAssetName);

            string tmpZip = Path.Combine(Path.GetTempPath(), "SecondBrain-" + CodexBarDesktopAssetName);
            log("正在下载 CodexBar 桌面托盘端（" + FormatSize(picked.Size) + "）…");
            DownloadFileWithProgress(picked.DownloadUrl, tmpZip, 82, 92, "下载 CodexBar 桌面端", progress);
            VerifyAssetIntegrity(tmpZip, picked.Sha256, 1024 * 1024, log);

            string dstDir = ManagedDesktopDir();
            Directory.CreateDirectory(dstDir);
            ExtractZipOverwrite(tmpZip, dstDir);
            try { File.Delete(tmpZip); } catch { }

            string exe = Path.Combine(dstDir, "CodexBar-Harness.exe");
            if (!File.Exists(exe)) throw new InvalidOperationException("压缩包中缺少 CodexBar-Harness.exe");
            log("✓ CodexBar 桌面托盘端已解压到：" + dstDir);
            return exe;
        }

        private static void ExtractZipOverwrite(string zipPath, string targetDir)
        {
            string prefix = Path.GetFullPath(targetDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            using (ZipArchive zip = ZipFile.OpenRead(zipPath))
            {
                foreach (ZipArchiveEntry entry in zip.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    string dst = Path.GetFullPath(Path.Combine(targetDir, entry.FullName));
                    if (!dst.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("压缩包包含非法路径：" + entry.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(dst));
                    entry.ExtractToFile(dst, true);
                }
            }
        }

        private static void VerifyAssetIntegrity(string filePath, string expectedSha256, long minBytes, Action<string> log)
        {
            FileInfo fi = new FileInfo(filePath);
            if (!fi.Exists || fi.Length < minBytes)
                throw new InvalidOperationException("下载文件不完整（大小 " + fi.Length + " 字节）。");
            if (!string.IsNullOrEmpty(expectedSha256))
            {
                string actual = ComputeSha256(filePath);
                if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("SHA-256 校验失败，已中止安装。");
                log("  SHA-256 校验通过");
            }
        }

        private static string ComputeSha256(string filePath)
        {
            using (FileStream fs = File.OpenRead(filePath))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static string FormatSize(long bytes)
        {
            if (bytes >= 1024L * 1024L) return (bytes / 1024.0 / 1024.0).ToString("F1") + " MB";
            return (bytes / 1024.0).ToString("F0") + " KB";
        }

        private static void DownloadFileWithProgress(
            string url,
            string dstPath,
            int pctStart,
            int pctEnd,
            string label,
            Action<int, string> progress)
        {
            string tmp = dstPath + ".part";
            if (File.Exists(tmp)) try { File.Delete(tmp); } catch { }
            using (ManualResetEvent done = new ManualResetEvent(false))
            using (WebClient wc = NewClient())
            {
                Exception err = null;
                int lastPct = -1;
                wc.DownloadProgressChanged += (s, e) =>
                {
                    int mapped = pctStart + (int)((pctEnd - pctStart) * (e.ProgressPercentage / 100.0));
                    if (e.ProgressPercentage != lastPct)
                    {
                        lastPct = e.ProgressPercentage;
                        string detail = e.TotalBytesToReceive > 0
                            ? label + " " + e.ProgressPercentage + "% (" + FormatSize(e.BytesReceived) + " / " + FormatSize(e.TotalBytesToReceive) + ")"
                            : label + " (" + FormatSize(e.BytesReceived) + ")";
                        progress(mapped, detail);
                    }
                };
                wc.DownloadFileCompleted += (s, e) =>
                {
                    if (e.Error != null) err = e.Error;
                    else if (e.Cancelled) err = new OperationCanceledException("下载已取消");
                    done.Set();
                };
                wc.DownloadFileAsync(new Uri(url), tmp);
                done.WaitOne();
                if (err != null)
                {
                    try { File.Delete(tmp); } catch { }
                    throw err;
                }
            }
            if (File.Exists(dstPath)) File.Delete(dstPath);
            File.Move(tmp, dstPath);
        }

        private static ReleaseAssetInfo FindAsset(List<ReleaseAssetInfo> assets, string name)
        {
            foreach (ReleaseAssetInfo a in assets)
                if (string.Equals(a.Name, name, StringComparison.OrdinalIgnoreCase)) return a;
            return null;
        }

        private static List<ReleaseAssetInfo> GetReleaseAssets(string repo)
        {
            string apiUrl = "https://api.github.com/repos/" + repo + "/releases/latest";
            string metaJson;
            using (WebClient wc = NewClient())
            {
                metaJson = wc.DownloadString(apiUrl);
            }
            JavaScriptSerializer js = new JavaScriptSerializer();
            Dictionary<string, object> meta = js.DeserializeObject(metaJson) as Dictionary<string, object>;
            object[] assets = meta != null && meta.ContainsKey("assets") ? meta["assets"] as object[] : null;
            List<ReleaseAssetInfo> result = new List<ReleaseAssetInfo>();
            if (assets == null) return result;
            foreach (object a in assets)
            {
                Dictionary<string, object> d = a as Dictionary<string, object>;
                if (d == null) continue;
                string name = d.ContainsKey("name") ? d["name"] as string : "";
                string dl = d.ContainsKey("browser_download_url") ? d["browser_download_url"] as string : "";
                long size = 0;
                if (d.ContainsKey("size") && d["size"] != null) size = Convert.ToInt64(d["size"]);
                string sha = "";
                if (d.ContainsKey("digest") && d["digest"] is string)
                {
                    string dig = (string)d["digest"];
                    if (dig.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase))
                        sha = dig.Substring(7).Trim();
                }
                if (!string.IsNullOrEmpty(name) && !string.IsNullOrEmpty(dl))
                {
                    result.Add(new ReleaseAssetInfo { Name = name, DownloadUrl = dl, Size = size, Sha256 = sha });
                }
            }
            return result;
        }

        private static void TryCreateDesktopShortcut(string name, string targetExe, string desc, Action<string> log, List<string> failures)
        {
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string lnkPath = Path.Combine(desktop, name + ".lnk");
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) throw new InvalidOperationException("系统无法创建快捷方式。");
                object shell = Activator.CreateInstance(shellType);
                object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = sc.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetExe });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { Path.GetDirectoryName(targetExe) });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
                log("✓ 已创建桌面快捷方式：" + name + ".lnk");
            }
            catch (Exception ex)
            {
                RecordFailure(failures, log, "创建 CodexBar 桌面快捷方式", ex.Message);
            }
        }

        private static void EnsureFileIfMissing(string path, string content)
        {
            if (!File.Exists(path))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllText(path, content, Utf8NoBom);
            }
        }

        private static void AddUnique(List<string> list, string id)
        {
            foreach (string x in list)
                if (string.Equals(x, id, StringComparison.OrdinalIgnoreCase)) return;
            list.Add(id);
        }

        private static List<string> ReadCommunityPlugins(string path)
        {
            List<string> list = new List<string>();
            try
            {
                if (!File.Exists(path)) return list;
                JavaScriptSerializer js = new JavaScriptSerializer();
                object parsed = js.DeserializeObject(File.ReadAllText(path, Encoding.UTF8));
                object[] arr = parsed as object[];
                if (arr != null)
                {
                    foreach (object item in arr)
                        if (item is string && !string.IsNullOrWhiteSpace((string)item))
                            AddUnique(list, (string)item);
                }
            }
            catch { }
            return list;
        }

        private static void WriteCommunityPlugins(string path, List<string> list)
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            File.WriteAllText(path, js.Serialize(list) + "\n", Utf8NoBom);
        }

        private static void RegisterVaultInObsidianJson(string vaultPath, Action<string> log, List<string> failures)
        {
            try
            {
                string cfg = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "obsidian", "obsidian.json");
                Directory.CreateDirectory(Path.GetDirectoryName(cfg));
                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> root = File.Exists(cfg)
                    ? js.DeserializeObject(File.ReadAllText(cfg, Encoding.UTF8)) as Dictionary<string, object>
                    : new Dictionary<string, object>();
                if (root == null) root = new Dictionary<string, object>();
                Dictionary<string, object> vaults = root.ContainsKey("vaults")
                    ? root["vaults"] as Dictionary<string, object>
                    : null;
                if (vaults == null)
                {
                    vaults = new Dictionary<string, object>();
                    root["vaults"] = vaults;
                }
                string norm = NormalizeVaultPath(vaultPath);
                foreach (KeyValuePair<string, object> kv in vaults)
                {
                    Dictionary<string, object> entry = kv.Value as Dictionary<string, object>;
                    if (entry != null && entry.ContainsKey("path") &&
                        string.Equals(NormalizeVaultPath(entry["path"] as string), norm, StringComparison.OrdinalIgnoreCase))
                    {
                        return;
                    }
                }
                string id = VaultDigest(norm).Substring(0, 16);
                long ts = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds;
                vaults[id] = new Dictionary<string, object>
                {
                    { "path", norm },
                    { "ts", ts }
                };
                File.WriteAllText(cfg, js.Serialize(root), Utf8NoBom);
            }
            catch (Exception ex)
            {
                RecordFailure(failures, log, "注册 Obsidian 库", ex.Message + "。可在 Obsidian 中手动打开库目录。");
            }
        }

        private static void DownloadGitHubPlugin(PluginSpec spec, string targetDir, Action<string> log)
        {
            List<ReleaseAssetInfo> assets = GetReleaseAssets(spec.Repo);
            if (assets.Count == 0) throw new InvalidOperationException("Release 中未找到可下载资源。");
            if (FindAsset(assets, "manifest.json") == null || FindAsset(assets, "main.js") == null)
                throw new InvalidOperationException("Release 缺少 main.js 或 manifest.json。");

            string[] wanted = new string[] { "manifest.json", "main.js", "styles.css" };
            Directory.CreateDirectory(targetDir);
            foreach (ReleaseAssetInfo a in assets)
            {
                bool match = false;
                foreach (string w in wanted)
                    if (string.Equals(a.Name, w, StringComparison.OrdinalIgnoreCase)) { match = true; break; }
                if (!match) continue;
                string dst = Path.Combine(targetDir, a.Name);
                using (WebClient wc = NewClient())
                {
                    wc.DownloadFile(a.DownloadUrl, dst);
                }
                if (!string.IsNullOrEmpty(a.Sha256))
                {
                    string actual = ComputeSha256(dst);
                    if (!string.Equals(actual, a.Sha256, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException(a.Name + " SHA-256 校验失败");
                }
            }

            if (!string.IsNullOrEmpty(spec.DefaultDataJson))
            {
                EnsureFileIfMissing(Path.Combine(targetDir, "data.json"), spec.DefaultDataJson);
            }
        }

        private static WebClient NewClient()
        {
            WebClient wc = new WebClient();
            wc.Encoding = Encoding.UTF8;
            wc.Headers.Add("User-Agent", "SecondBrain-Setup/" + AppVersion);
            wc.Headers.Add("Accept", "application/vnd.github+json");
            return wc;
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly RadioButton _rbExisting = new RadioButton();
        private readonly RadioButton _rbCreate = new RadioButton();
        private readonly ComboBox _cbVaults = new ComboBox();
        private readonly Button _btnBrowseExisting = new Button();
        private readonly TextBox _tbParent = new TextBox();
        private readonly Button _btnBrowseParent = new Button();
        private readonly TextBox _tbNewName = new TextBox();
        private readonly CheckBox _chkInstallObsidian = new CheckBox();
        private readonly CheckBox _chkCodexBarCli = new CheckBox();
        private readonly CheckBox _chkCodexBarDesktop = new CheckBox();
        private readonly CheckedListBox _clbPlugins = new CheckedListBox();
        private readonly TextBox _tbCodexBar = new TextBox();
        private readonly CheckBox _chkOpenObsidian = new CheckBox();
        private readonly CheckBox _chkLaunchDesktop = new CheckBox();
        private readonly Label _lblStatus = new Label();
        private readonly ProgressBar _progress = new ProgressBar();
        private readonly TextBox _tbLog = new TextBox();
        private readonly Button _btnInstall = new Button();
        private readonly Button _btnClose = new Button();

        public SetupForm()
        {
            Color bg = Color.FromArgb(251, 246, 234);
            Color card = Color.FromArgb(255, 251, 242);
            Color ink = Color.FromArgb(74, 54, 36);
            Color soft = Color.FromArgb(125, 100, 71);
            Color accent = Color.FromArgb(224, 160, 68);

            Text = "第二大脑 · 一键全家桶安装器 v" + InstallerCore.AppVersion;
            ClientSize = new Size(650, 700);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            BackColor = bg;
            ForeColor = ink;
            Font = new Font("Microsoft YaHei UI", 9.5f);

            Controls.Add(new Label
            {
                Text = "第二大脑 · 一键全家桶安装器",
                Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold),
                ForeColor = Color.FromArgb(109, 67, 27),
                Location = new Point(24, 16),
                Size = new Size(600, 32)
            });

            Controls.Add(new Label
            {
                Text = "单文件零门槛部署：Obsidian 本体 + 空白库/挂载 + 配套插件 + CodexBar（不含任何个人数据或密钥）",
                ForeColor = soft,
                Location = new Point(26, 49),
                Size = new Size(600, 22)
            });

            // Step 1: Vault
            Panel p1 = MakeCard(card, 24, 78, 602, 146);
            p1.Controls.Add(MakeSectionLabel("1. 选择安装位置", 14, 10));

            _rbExisting.Text = "挂载到已有 Obsidian 库（无损，不覆盖已有笔记和 data.json）";
            _rbExisting.Location = new Point(16, 36);
            _rbExisting.Size = new Size(500, 24);
            _rbExisting.Checked = true;
            _rbExisting.CheckedChanged += (s, e) => SyncMode();
            p1.Controls.Add(_rbExisting);

            _cbVaults.Location = new Point(36, 62);
            _cbVaults.Size = new Size(462, 26);
            _cbVaults.DropDownStyle = ComboBoxStyle.DropDown;
            List<string> vaults = InstallerCore.FindExistingVaults();
            foreach (string v in vaults) _cbVaults.Items.Add(v);
            if (vaults.Count > 0) _cbVaults.SelectedIndex = 0;
            p1.Controls.Add(_cbVaults);

            _btnBrowseExisting.Text = "浏览…";
            _btnBrowseExisting.Location = new Point(506, 61);
            _btnBrowseExisting.Size = new Size(80, 27);
            _btnBrowseExisting.Click += (s, e) =>
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.Description = "选择已有 Obsidian 库根目录";
                    if (fbd.ShowDialog(this) == DialogResult.OK) _cbVaults.Text = fbd.SelectedPath;
                }
            };
            p1.Controls.Add(_btnBrowseExisting);

            _rbCreate.Text = "创建全新空白「第二大脑」库（零基础推荐）";
            _rbCreate.Location = new Point(16, 94);
            _rbCreate.Size = new Size(440, 24);
            _rbCreate.CheckedChanged += (s, e) => SyncMode();
            p1.Controls.Add(_rbCreate);

            _tbParent.Text = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            _tbParent.Location = new Point(36, 118);
            _tbParent.Size = new Size(326, 24);
            p1.Controls.Add(_tbParent);

            p1.Controls.Add(new Label { Text = "库名:", Location = new Point(366, 121), Size = new Size(38, 20), ForeColor = soft });

            _tbNewName.Text = "第二大脑";
            _tbNewName.Location = new Point(404, 118);
            _tbNewName.Size = new Size(94, 24);
            p1.Controls.Add(_tbNewName);

            _btnBrowseParent.Text = "浏览…";
            _btnBrowseParent.Location = new Point(506, 117);
            _btnBrowseParent.Size = new Size(80, 26);
            _btnBrowseParent.Click += (s, e) =>
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.Description = "选择新建空白库的存放位置";
                    if (fbd.ShowDialog(this) == DialogResult.OK) _tbParent.Text = fbd.SelectedPath;
                }
            };
            p1.Controls.Add(_btnBrowseParent);
            Controls.Add(p1);
            if (vaults.Count == 0) _rbCreate.Checked = true;

            // Step 2: Environment & CodexBar auto-download
            Panel p2 = MakeCard(card, 24, 232, 602, 160);
            p2.Controls.Add(MakeSectionLabel("2. 一键下载安装运行环境与 CodexBar 组件（官方源 + SHA-256 校验）", 14, 10));

            string foundObs = InstallerCore.FindObsidianExe();
            _chkInstallObsidian.Location = new Point(16, 36);
            _chkInstallObsidian.Size = new Size(570, 22);
            if (foundObs != null)
            {
                _chkInstallObsidian.Text = "✓ 已检测到本机 Obsidian（无需重复下载）";
                _chkInstallObsidian.Checked = false;
                _chkInstallObsidian.Enabled = false;
            }
            else
            {
                _chkInstallObsidian.Text = "自动从官网 GitHub Release 下载并静默安装 Obsidian（约 240 MB）";
                _chkInstallObsidian.Checked = true;
            }
            p2.Controls.Add(_chkInstallObsidian);

            _chkCodexBarCli.Text = "自动下载并配置 CodexBar CLI（Harness 版，约 7.3 MB，用于看板额度）";
            _chkCodexBarCli.Location = new Point(16, 61);
            _chkCodexBarCli.Size = new Size(570, 22);
            _chkCodexBarCli.Checked = true;
            p2.Controls.Add(_chkCodexBarCli);

            _chkCodexBarDesktop.Text = "同时下载 CodexBar 桌面托盘端（可选，方便 GUI 登录 Codex / Gemini / DeepSeek）";
            _chkCodexBarDesktop.Location = new Point(16, 86);
            _chkCodexBarDesktop.Size = new Size(570, 22);
            _chkCodexBarDesktop.Checked = false;
            _chkCodexBarDesktop.CheckedChanged += (s, e) => { _chkLaunchDesktop.Enabled = _chkCodexBarDesktop.Checked; if (!_chkCodexBarDesktop.Checked) _chkLaunchDesktop.Checked = false; };
            p2.Controls.Add(_chkCodexBarDesktop);

            p2.Controls.Add(new Label
            {
                Text = "已有本机 codexbar-cli.exe（留空则按上方勾选自动下载）：",
                Location = new Point(18, 111),
                Size = new Size(400, 18),
                ForeColor = soft,
                Font = new Font("Microsoft YaHei UI", 8.5f)
            });
            _tbCodexBar.Location = new Point(16, 130);
            _tbCodexBar.Size = new Size(398, 24);
            List<string> detected = InstallerCore.DetectCodexBarCli();
            if (detected.Count > 0)
            {
                _tbCodexBar.Text = detected[0];
                _chkCodexBarCli.Checked = false;
            }
            p2.Controls.Add(_tbCodexBar);

            Button btnDetect = new Button { Text = "自动检测", Location = new Point(420, 129), Size = new Size(80, 26) };
            btnDetect.Click += (s, e) =>
            {
                List<string> f = InstallerCore.DetectCodexBarCli();
                if (f.Count > 0)
                {
                    _tbCodexBar.Text = f[0];
                    _chkCodexBarCli.Checked = false;
                    AppendLog("检测到 CodexBar CLI：" + f[0]);
                }
                else
                {
                    AppendLog("未检测到已有 codexbar-cli.exe，保持勾选上方「自动下载并配置」即可。");
                }
            };
            p2.Controls.Add(btnDetect);

            Button btnBrowseCli = new Button { Text = "浏览…", Location = new Point(506, 129), Size = new Size(80, 26) };
            btnBrowseCli.Click += (s, e) =>
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    ofd.Filter = "codexbar-cli.exe|codexbar-cli.exe|可执行文件 (*.exe)|*.exe";
                    if (ofd.ShowDialog(this) == DialogResult.OK)
                    {
                        _tbCodexBar.Text = ofd.FileName;
                        _chkCodexBarCli.Checked = false;
                    }
                }
            };
            p2.Controls.Add(btnBrowseCli);
            Controls.Add(p2);

            // Step 3: Companion plugins
            Panel p3 = MakeCard(card, 24, 400, 602, 118);
            p3.Controls.Add(MakeSectionLabel("3. 同时安装 Obsidian 配套第三方插件（GitHub 官方 Release）", 14, 10));
            _clbPlugins.Location = new Point(16, 34);
            _clbPlugins.Size = new Size(570, 74);
            _clbPlugins.CheckOnClick = true;
            _clbPlugins.BackColor = card;
            _clbPlugins.BorderStyle = BorderStyle.FixedSingle;
            foreach (PluginSpec spec in InstallerCore.ThirdPartyPlugins)
            {
                int idx = _clbPlugins.Items.Add(spec.Label);
                _clbPlugins.SetItemChecked(idx, spec.DefaultChecked);
            }
            p3.Controls.Add(_clbPlugins);
            Controls.Add(p3);

            // Options & CTA
            _chkOpenObsidian.Text = "完成后打开 Obsidian";
            _chkOpenObsidian.Checked = true;
            _chkOpenObsidian.Location = new Point(26, 526);
            _chkOpenObsidian.Size = new Size(165, 24);
            Controls.Add(_chkOpenObsidian);

            _chkLaunchDesktop.Text = "同时启动 CodexBar 桌面端";
            _chkLaunchDesktop.Checked = false;
            _chkLaunchDesktop.Enabled = false;
            _chkLaunchDesktop.Location = new Point(194, 526);
            _chkLaunchDesktop.Size = new Size(195, 24);
            Controls.Add(_chkLaunchDesktop);

            _btnInstall.Text = "一键安装并启动";
            _btnInstall.Location = new Point(394, 522);
            _btnInstall.Size = new Size(146, 32);
            _btnInstall.BackColor = accent;
            _btnInstall.ForeColor = Color.White;
            _btnInstall.FlatStyle = FlatStyle.Flat;
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            _btnInstall.Click += StartInstall;
            Controls.Add(_btnInstall);

            _btnClose.Text = "关闭";
            _btnClose.Location = new Point(546, 522);
            _btnClose.Size = new Size(80, 32);
            _btnClose.Click += (s, e) => Close();
            Controls.Add(_btnClose);

            _lblStatus.Text = "就绪，点击「一键安装并启动」开始全自动部署。";
            _lblStatus.Location = new Point(26, 560);
            _lblStatus.Size = new Size(600, 18);
            _lblStatus.ForeColor = soft;
            _lblStatus.Font = new Font("Microsoft YaHei UI", 8.8f);
            Controls.Add(_lblStatus);

            _progress.Location = new Point(24, 581);
            _progress.Size = new Size(602, 12);
            _progress.Style = ProgressBarStyle.Continuous;
            Controls.Add(_progress);

            _tbLog.Location = new Point(24, 600);
            _tbLog.Size = new Size(602, 86);
            _tbLog.Multiline = true;
            _tbLog.ReadOnly = true;
            _tbLog.ScrollBars = ScrollBars.Vertical;
            _tbLog.BackColor = Color.FromArgb(255, 253, 247);
            _tbLog.ForeColor = ink;
            _tbLog.Font = new Font("Consolas", 8.6f);
            Controls.Add(_tbLog);

            SyncMode();
        }

        private Panel MakeCard(Color back, int x, int y, int w, int h)
        {
            return new Panel
            {
                Location = new Point(x, y),
                Size = new Size(w, h),
                BackColor = back,
                BorderStyle = BorderStyle.FixedSingle
            };
        }

        private Label MakeSectionLabel(string text, int x, int y)
        {
            return new Label
            {
                Text = text,
                Location = new Point(x, y),
                Size = new Size(574, 22),
                Font = new Font("Microsoft YaHei UI", 9.6f, FontStyle.Bold),
                ForeColor = Color.FromArgb(146, 95, 34)
            };
        }

        private void SyncMode()
        {
            bool existing = _rbExisting.Checked;
            _cbVaults.Enabled = existing;
            _btnBrowseExisting.Enabled = existing;
            _tbParent.Enabled = !existing;
            _tbNewName.Enabled = !existing;
            _btnBrowseParent.Enabled = !existing;
        }

        private void AppendLog(string msg)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<string>(AppendLog), msg);
                return;
            }
            _tbLog.AppendText(msg + Environment.NewLine);
        }

        private void SetProgress(int v, string status)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<int, string>(SetProgress), v, status);
                return;
            }
            _progress.Value = Math.Max(0, Math.Min(100, v));
            if (!string.IsNullOrEmpty(status)) _lblStatus.Text = status;
        }

        private void StartInstall(object sender, EventArgs e)
        {
            bool createNew = _rbCreate.Checked;
            string target = createNew
                ? Path.Combine(_tbParent.Text.Trim(), string.IsNullOrWhiteSpace(_tbNewName.Text) ? "第二大脑" : _tbNewName.Text.Trim())
                : _cbVaults.Text.Trim();

            if (string.IsNullOrWhiteSpace(target))
            {
                MessageBox.Show(this, "请先选择或填写 Obsidian 库路径。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            List<string> selectedPlugins = new List<string>();
            for (int i = 0; i < _clbPlugins.Items.Count; i++)
            {
                if (_clbPlugins.GetItemChecked(i))
                    selectedPlugins.Add(InstallerCore.ThirdPartyPlugins[i].Id);
            }

            bool installObs = _chkInstallObsidian.Checked && _chkInstallObsidian.Enabled;
            bool dlCli = _chkCodexBarCli.Checked;
            bool dlDesktop = _chkCodexBarDesktop.Checked;
            string cli = _tbCodexBar.Text.Trim();
            bool openObs = _chkOpenObsidian.Checked;
            bool launchDesk = _chkLaunchDesktop.Checked;

            _btnInstall.Enabled = false;
            _tbLog.Clear();
            SetProgress(2, "开始安装…");

            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    List<string> failures = InstallerCore.RunInstall(target, createNew, installObs, dlCli, dlDesktop, selectedPlugins, cli, openObs, launchDesk, AppendLog, SetProgress);
                    bool hasFailures = failures.Count > 0;
                    string title = hasFailures ? "安装完成，部分项目失败" : "安装完成";
                    string summary = hasFailures ? InstallerCore.FormatFailures(failures) : "安装已完成！";
                    BeginInvoke(new Action(() =>
                        MessageBox.Show(
                            this,
                            summary + "\n\n进入 Obsidian 后只需 3 步：\n1. 在弹窗点「信任作者并启用」第三方插件\n2. 点击左侧「仪表盘」图标打开第二大脑\n3. 点击右上角「接入模型」，选预设填 Key 即可开始使用\n\n如需 Codex / Gemini / DeepSeek Harness 额度，可在插件设置点击「CodexBar CLI → 测试读取」。",
                            title,
                            MessageBoxButtons.OK,
                            hasFailures ? MessageBoxIcon.Warning : MessageBoxIcon.Information)));
                }
                catch (Exception ex)
                {
                    AppendLog("✖ 安装失败：" + ex.Message);
                    SetProgress(0, "安装失败：" + ex.Message);
                    BeginInvoke(new Action(() =>
                        MessageBox.Show(this, "安装失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error)));
                }
                finally
                {
                    BeginInvoke(new Action(() => _btnInstall.Enabled = true));
                }
            });
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            string vault = null;
            bool create = false;
            bool noOpen = false;
            bool noPlugins = false;
            bool installObsidian = false;
            bool installCodexBarCli = false;
            bool installCodexBarDesktop = false;
            bool launchDesktop = false;
            string codexBar = null;
            List<string> plugins = new List<string>();

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--vault" && i + 1 < args.Length) vault = args[++i];
                else if (a == "--create") create = true;
                else if (a == "--no-open") noOpen = true;
                else if (a == "--no-plugins") noPlugins = true;
                else if (a == "--install-obsidian") installObsidian = true;
                else if (a == "--install-codexbar-cli") installCodexBarCli = true;
                else if (a == "--install-codexbar-desktop") installCodexBarDesktop = true;
                else if (a == "--launch-desktop") launchDesktop = true;
                else if (a == "--codexbar" && i + 1 < args.Length) codexBar = args[++i];
                else if (a == "--plugins" && i + 1 < args.Length)
                {
                    foreach (string p in args[++i].Split(','))
                        if (!string.IsNullOrWhiteSpace(p)) plugins.Add(p.Trim());
                }
            }

            if (!string.IsNullOrEmpty(vault))
            {
                try { Console.OutputEncoding = Encoding.UTF8; } catch { }
                if (noPlugins) plugins.Clear();
                try
                {
                    List<string> failures = InstallerCore.RunInstall(
                        vault, create, installObsidian, installCodexBarCli, installCodexBarDesktop,
                        plugins, codexBar, !noOpen, launchDesktop,
                        m => Console.WriteLine(m),
                        (v, s) => { if (!string.IsNullOrEmpty(s)) Console.WriteLine("[" + v + "%] " + s); });
                    if (failures.Count > 0) Console.WriteLine(InstallerCore.FormatFailures(failures));
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine("ERROR: " + ex.Message);
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }
    }
}
