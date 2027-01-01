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

    internal static class InstallerCore
    {
        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        public static readonly PluginSpec[] ThirdPartyPlugins = new PluginSpec[]
        {
            new PluginSpec(
                "dataview",
                "Dataview（表格/脚本兼容，推荐）",
                "blacksmithgu/obsidian-dataview",
                true,
                "{\n  \"enableDataviewJs\": true,\n  \"enableInlineDataview\": true,\n  \"enableInlineDataviewJs\": false,\n  \"allowHtml\": true\n}\n"
            ),
            new PluginSpec(
                "realclaudian",
                "Claudian（对话栏 & 本地 Agent 联动，安装为空白）",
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
                "phibr0/cmdr",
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
            string pf = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                "Obsidian", "Obsidian.exe");
            if (File.Exists(pf)) return pf;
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

        public static bool RunInstall(
            string vaultPath,
            bool createNew,
            List<string> selectedPluginIds,
            string codexBarExe,
            bool openObsidian,
            Action<string> log,
            Action<int> progress)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768 | SecurityProtocolType.Tls;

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

            string obsDir = Path.Combine(vault, ".obsidian");
            string pluginsDir = Path.Combine(obsDir, "plugins");
            Directory.CreateDirectory(pluginsDir);
            progress(15);

            // 1. Ensure base Obsidian config files only if missing (non-destructive!)
            EnsureFileIfMissing(Path.Combine(obsDir, "app.json"), "{}\n");
            EnsureFileIfMissing(Path.Combine(obsDir, "appearance.json"), "{\n  \"showRibbon\": true,\n  \"theme\": \"moonstone\"\n}\n");
            EnsureFileIfMissing(Path.Combine(obsDir, "core-plugins.json"),
                "{\n  \"file-explorer\": true,\n  \"global-search\": true,\n  \"switcher\": true,\n  \"graph\": true,\n  \"backlink\": true,\n  \"canvas\": true,\n  \"outgoing-link\": true,\n  \"tag-pane\": true,\n  \"properties\": true,\n  \"page-preview\": true,\n  \"daily-notes\": true,\n  \"templates\": true,\n  \"note-composer\": true,\n  \"command-palette\": true,\n  \"editor-status\": true,\n  \"bookmarks\": true,\n  \"outline\": true,\n  \"word-count\": true,\n  \"file-recovery\": true\n}\n");

            // 2. Extract embedded whitelist payload.zip
            log("正在解压内置插件与空白模板…");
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
                        // Hard safety guard: never write data.json or personal session folders!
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
                        bool isTemplateNote = rel.Equals("第二大脑.md", StringComparison.OrdinalIgnoreCase) ||
                                              rel.Equals("第二大脑使用指南.md", StringComparison.OrdinalIgnoreCase) ||
                                              rel.StartsWith("_dashboard\\", StringComparison.OrdinalIgnoreCase);
                        // For existing vaults, don't overwrite user-modified template notes if present
                        if (!createNew && isTemplateNote && File.Exists(dst))
                        {
                            // Update view.js only if it matches legacy marker or is missing
                            log("  保留已有文件：" + rel);
                            continue;
                        }
                        using (Stream es = entry.Open())
                        using (FileStream fs = new FileStream(dst, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            es.CopyTo(fs);
                        }
                    }
                }
            }

            // Ensure blank directories exist
            string[] emptyDirs = new string[] { "计划", "灵感\\解析", "随手记", "模型档案", "学习" };
            foreach (string d in emptyDirs) Directory.CreateDirectory(Path.Combine(vault, d));
            log("✓ 已安装「第二大脑看板」插件与空白模板（不含任何个人记录或密钥）");
            progress(45);

            // 3. Enable community plugins list
            List<string> enabledIds = ReadCommunityPlugins(Path.Combine(obsDir, "community-plugins.json"));
            AddUnique(enabledIds, "second-brain-dashboard");

            // 4. Optional third-party plugins downloaded directly from official GitHub Releases
            int totalPlugins = selectedPluginIds.Count;
            int done = 0;
            foreach (string pid in selectedPluginIds)
            {
                PluginSpec spec = null;
                foreach (PluginSpec s in ThirdPartyPlugins)
                {
                    if (string.Equals(s.Id, pid, StringComparison.OrdinalIgnoreCase)) { spec = s; break; }
                }
                if (spec == null) continue;
                done++;
                progress(45 + (int)(35.0 * done / Math.Max(1, totalPlugins)));
                try
                {
                    log("正在从 GitHub 官方 Release 下载 " + spec.Id + " (" + spec.Repo + ")…");
                    DownloadGitHubPlugin(spec, Path.Combine(pluginsDir, spec.Id), log);
                    AddUnique(enabledIds, spec.Id);
                    log("✓ 已安装并启用 " + spec.Id);
                }
                catch (Exception ex)
                {
                    log("⚠ " + spec.Id + " 下载失败（可稍后在 Obsidian 插件市场手动安装）：" + ex.Message);
                }
            }

            WriteCommunityPlugins(Path.Combine(obsDir, "community-plugins.json"), enabledIds);
            progress(85);

            // 5. Optional CodexBar CLI path config (stored in %LOCALAPPDATA%, never in vault!)
            if (!string.IsNullOrWhiteSpace(codexBarExe))
            {
                string exe = Path.GetFullPath(codexBarExe.Trim());
                string baseName = Path.GetFileName(exe).ToLowerInvariant();
                if (baseName != "codexbar-cli.exe" || !File.Exists(exe))
                {
                    log("⚠ 指定的 CodexBar 路径无效或不存在，已跳过：" + exe);
                }
                else
                {
                    string cacheDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "ObsidianSecondBrain",
                        VaultDigest(vault));
                    Directory.CreateDirectory(cacheDir);
                    JavaScriptSerializer js = new JavaScriptSerializer();
                    string json = js.Serialize(new Dictionary<string, string> { { "executable", exe } });
                    File.WriteAllText(Path.Combine(cacheDir, "codexbar-cli.json"), json, Utf8NoBom);
                    log("✓ 已写入本机 CodexBar CLI 配置：" + cacheDir);
                }
            }
            progress(95);

            // 6. Auto-open Obsidian if requested
            if (openObsidian)
            {
                string obsExe = FindObsidianExe();
                if (obsExe != null)
                {
                    RegisterVaultInObsidianJson(vault, log);
                    string uri = "obsidian://open?path=" + Uri.EscapeDataString(vault);
                    try
                    {
                        Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                        log("✓ 正在打开 Obsidian…");
                    }
                    catch
                    {
                        Process.Start(new ProcessStartInfo(obsExe) { UseShellExecute = true });
                        log("✓ 已启动 Obsidian，请在库选择界面打开：" + vault);
                    }
                }
                else
                {
                    log("ℹ 未检测到本机 Obsidian，请先安装 Obsidian（https://obsidian.md/download），然后点击「打开本地仓库」选择：" + vault);
                }
            }
            progress(100);
            log("🎉 部署完成！首次进入 Obsidian 请信任并启用第三方插件，再点左侧「仪表盘」图标打开第二大脑，并点右上角「接入模型」。");
            return true;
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

        private static void RegisterVaultInObsidianJson(string vaultPath, Action<string> log)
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
                log("  提示：未能自动写入 obsidian.json：" + ex.Message);
            }
        }

        private static void DownloadGitHubPlugin(PluginSpec spec, string targetDir, Action<string> log)
        {
            string apiUrl = "https://api.github.com/repos/" + spec.Repo + "/releases/latest";
            string metaJson;
            using (WebClient wc = NewClient())
            {
                metaJson = wc.DownloadString(apiUrl);
            }
            JavaScriptSerializer js = new JavaScriptSerializer();
            Dictionary<string, object> meta = js.DeserializeObject(metaJson) as Dictionary<string, object>;
            object[] assets = meta != null && meta.ContainsKey("assets") ? meta["assets"] as object[] : null;
            if (assets == null || assets.Length == 0)
                throw new InvalidOperationException("Release 中未找到可下载资源。");

            string[] wanted = new string[] { "manifest.json", "main.js", "styles.css" };
            Directory.CreateDirectory(targetDir);
            int downloaded = 0;
            foreach (object a in assets)
            {
                Dictionary<string, object> asset = a as Dictionary<string, object>;
                if (asset == null) continue;
                string name = asset.ContainsKey("name") ? asset["name"] as string : "";
                string dl = asset.ContainsKey("browser_download_url") ? asset["browser_download_url"] as string : "";
                if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(dl)) continue;
                bool match = false;
                foreach (string w in wanted)
                    if (string.Equals(name, w, StringComparison.OrdinalIgnoreCase)) { match = true; break; }
                if (!match) continue;
                using (WebClient wc = NewClient())
                {
                    wc.DownloadFile(dl, Path.Combine(targetDir, name));
                }
                downloaded++;
            }
            if (downloaded < 2)
                throw new InvalidOperationException("Release 缺少 main.js 或 manifest.json。");

            if (!string.IsNullOrEmpty(spec.DefaultDataJson))
            {
                EnsureFileIfMissing(Path.Combine(targetDir, "data.json"), spec.DefaultDataJson);
            }
        }

        private static WebClient NewClient()
        {
            WebClient wc = new WebClient();
            wc.Encoding = Encoding.UTF8;
            wc.Headers.Add("User-Agent", "SecondBrain-Setup/1.1.0");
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
        private readonly CheckedListBox _clbPlugins = new CheckedListBox();
        private readonly TextBox _tbCodexBar = new TextBox();
        private readonly CheckBox _chkOpenObsidian = new CheckBox();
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

            Text = "第二大脑 · 一键安装器 v1.1.0";
            ClientSize = new Size(640, 610);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            BackColor = bg;
            ForeColor = ink;
            Font = new Font("Microsoft YaHei UI", 9.5f);

            Label title = new Label
            {
                Text = "第二大脑 · 本地一键安装器",
                Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold),
                ForeColor = Color.FromArgb(109, 67, 27),
                Location = new Point(24, 18),
                Size = new Size(590, 32)
            };
            Controls.Add(title);

            Label sub = new Label
            {
                Text = "初始化空白版本 · 不含任何个人数据或 API 密钥 · 主流模型接口打开即配",
                ForeColor = soft,
                Location = new Point(26, 52),
                Size = new Size(590, 22)
            };
            Controls.Add(sub);

            // Step 1 panel
            Panel p1 = MakeCard(card, 24, 82, 592, 146);
            p1.Controls.Add(MakeSectionLabel("1. 选择安装位置", 14, 10));

            _rbExisting.Text = "挂载到已有 Obsidian 库（无损，不覆盖已有笔记）";
            _rbExisting.Location = new Point(16, 36);
            _rbExisting.Size = new Size(460, 24);
            _rbExisting.Checked = true;
            _rbExisting.CheckedChanged += (s, e) => SyncMode();
            p1.Controls.Add(_rbExisting);

            _cbVaults.Location = new Point(36, 62);
            _cbVaults.Size = new Size(452, 26);
            _cbVaults.DropDownStyle = ComboBoxStyle.DropDown;
            List<string> vaults = InstallerCore.FindExistingVaults();
            foreach (string v in vaults) _cbVaults.Items.Add(v);
            if (vaults.Count > 0) _cbVaults.SelectedIndex = 0;
            p1.Controls.Add(_cbVaults);

            _btnBrowseExisting.Text = "浏览…";
            _btnBrowseExisting.Location = new Point(496, 61);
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
            _rbCreate.Size = new Size(400, 24);
            _rbCreate.CheckedChanged += (s, e) => SyncMode();
            p1.Controls.Add(_rbCreate);

            string docsDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            _tbParent.Text = docsDir;
            _tbParent.Location = new Point(36, 118);
            _tbParent.Size = new Size(320, 24);
            p1.Controls.Add(_tbParent);

            Label lblName = new Label { Text = "库名:", Location = new Point(360, 121), Size = new Size(38, 20), ForeColor = soft };
            p1.Controls.Add(lblName);

            _tbNewName.Text = "第二大脑";
            _tbNewName.Location = new Point(398, 118);
            _tbNewName.Size = new Size(90, 24);
            p1.Controls.Add(_tbNewName);

            _btnBrowseParent.Text = "浏览…";
            _btnBrowseParent.Location = new Point(496, 117);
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

            // Step 2 panel: companion plugins
            Panel p2 = MakeCard(card, 24, 238, 592, 122);
            p2.Controls.Add(MakeSectionLabel("2. 同时安装配套第三方插件（联网从 GitHub 官方下载）", 14, 10));
            _clbPlugins.Location = new Point(16, 36);
            _clbPlugins.Size = new Size(560, 76);
            _clbPlugins.CheckOnClick = true;
            _clbPlugins.BackColor = card;
            _clbPlugins.BorderStyle = BorderStyle.FixedSingle;
            foreach (PluginSpec spec in InstallerCore.ThirdPartyPlugins)
            {
                int idx = _clbPlugins.Items.Add(spec.Label);
                _clbPlugins.SetItemChecked(idx, spec.DefaultChecked);
            }
            p2.Controls.Add(_clbPlugins);
            Controls.Add(p2);

            // Step 3 panel: optional CodexBar
            Panel p3 = MakeCard(card, 24, 370, 592, 74);
            p3.Controls.Add(MakeSectionLabel("3. CodexBar CLI 路径（可选，留空不影响 DeepSeek 官方余额 API）", 14, 10));
            _tbCodexBar.Location = new Point(16, 36);
            _tbCodexBar.Size = new Size(388, 25);
            List<string> detected = InstallerCore.DetectCodexBarCli();
            if (detected.Count > 0) _tbCodexBar.Text = detected[0];
            p3.Controls.Add(_tbCodexBar);

            Button btnDetect = new Button { Text = "自动检测", Location = new Point(410, 35), Size = new Size(80, 27) };
            btnDetect.Click += (s, e) =>
            {
                List<string> f = InstallerCore.DetectCodexBarCli();
                if (f.Count > 0)
                {
                    _tbCodexBar.Text = f[0];
                    AppendLog("检测到 CodexBar CLI：" + f[0]);
                }
                else
                {
                    AppendLog("未在常见目录检测到 codexbar-cli.exe，可留空或稍后在插件设置中配置。");
                }
            };
            p3.Controls.Add(btnDetect);

            Button btnBrowseCli = new Button { Text = "浏览…", Location = new Point(496, 35), Size = new Size(80, 27) };
            btnBrowseCli.Click += (s, e) =>
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    ofd.Filter = "codexbar-cli.exe|codexbar-cli.exe|可执行文件 (*.exe)|*.exe";
                    if (ofd.ShowDialog(this) == DialogResult.OK) _tbCodexBar.Text = ofd.FileName;
                }
            };
            p3.Controls.Add(btnBrowseCli);
            Controls.Add(p3);

            _chkOpenObsidian.Text = "安装完成后自动打开 Obsidian";
            _chkOpenObsidian.Checked = true;
            _chkOpenObsidian.Location = new Point(26, 452);
            _chkOpenObsidian.Size = new Size(250, 24);
            Controls.Add(_chkOpenObsidian);

            _btnInstall.Text = "开始一键安装";
            _btnInstall.Location = new Point(386, 448);
            _btnInstall.Size = new Size(140, 32);
            _btnInstall.BackColor = accent;
            _btnInstall.ForeColor = Color.White;
            _btnInstall.FlatStyle = FlatStyle.Flat;
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            _btnInstall.Click += StartInstall;
            Controls.Add(_btnInstall);

            _btnClose.Text = "关闭";
            _btnClose.Location = new Point(536, 448);
            _btnClose.Size = new Size(80, 32);
            _btnClose.Click += (s, e) => Close();
            Controls.Add(_btnClose);

            _progress.Location = new Point(24, 488);
            _progress.Size = new Size(592, 12);
            _progress.Style = ProgressBarStyle.Continuous;
            Controls.Add(_progress);

            _tbLog.Location = new Point(24, 508);
            _tbLog.Size = new Size(592, 86);
            _tbLog.Multiline = true;
            _tbLog.ReadOnly = true;
            _tbLog.ScrollBars = ScrollBars.Vertical;
            _tbLog.BackColor = Color.FromArgb(255, 253, 247);
            _tbLog.ForeColor = ink;
            _tbLog.Font = new Font("Consolas", 8.8f);
            Controls.Add(_tbLog);

            SyncMode();
        }

        private Panel MakeCard(Color back, int x, int y, int w, int h)
        {
            Panel p = new Panel
            {
                Location = new Point(x, y),
                Size = new Size(w, h),
                BackColor = back,
                BorderStyle = BorderStyle.FixedSingle
            };
            return p;
        }

        private Label MakeSectionLabel(string text, int x, int y)
        {
            return new Label
            {
                Text = text,
                Location = new Point(x, y),
                Size = new Size(560, 22),
                Font = new Font("Microsoft YaHei UI", 9.8f, FontStyle.Bold),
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

        private void SetProgress(int v)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<int>(SetProgress), v);
                return;
            }
            _progress.Value = Math.Max(0, Math.Min(100, v));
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

            string cli = _tbCodexBar.Text.Trim();
            bool openObs = _chkOpenObsidian.Checked;

            _btnInstall.Enabled = false;
            _tbLog.Clear();
            SetProgress(5);

            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    InstallerCore.RunInstall(target, createNew, selectedPlugins, cli, openObs, AppendLog, SetProgress);
                }
                catch (Exception ex)
                {
                    AppendLog("✖ 安装失败：" + ex.Message);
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
            // Optional silent CLI mode for testing / automation
            string vault = null;
            bool create = false;
            bool noOpen = false;
            bool noPlugins = false;
            string codexBar = null;
            List<string> plugins = new List<string>();

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--vault" && i + 1 < args.Length) vault = args[++i];
                else if (a == "--create") create = true;
                else if (a == "--no-open") noOpen = true;
                else if (a == "--no-plugins") noPlugins = true;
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
                    InstallerCore.RunInstall(vault, create, plugins, codexBar, !noOpen,
                        m => Console.WriteLine(m),
                        v => { });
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
