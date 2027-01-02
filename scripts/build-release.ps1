param([string]$OutDir = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'release'))

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot = Split-Path -Parent $PSScriptRoot
$PluginSrc = Join-Path $RepoRoot 'plugin\second-brain-dashboard'
$TemplateSrc = Join-Path $RepoRoot 'vault-template'
$LauncherDir = Join-Path $RepoRoot 'launcher'
$OutDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
$StageDir = Join-Path $OutDir '_payload_stage'
$PayloadZip = Join-Path $OutDir 'payload.zip'
$OutExe = Join-Path $OutDir 'SecondBrain-Setup-v1.2.1.exe'
$CscPath = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $CscPath)) {
  throw "未找到 .NET Framework C# 编译器：$CscPath"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
if (Test-Path $PayloadZip) { Remove-Item -Force $PayloadZip }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

# 1. Whitelist copy ONLY clean plugin & template files
$PluginFiles = @(
  'manifest.json',
  'main.js',
  'styles.css',
  'llm-providers.cjs',
  'codexbar-quota.cjs',
  'codexbar-country-flags.json',
  'data.example.json'
)
$PluginDst = Join-Path $StageDir '.obsidian\plugins\second-brain-dashboard'
New-Item -ItemType Directory -Force -Path $PluginDst | Out-Null
foreach ($f in $PluginFiles) {
  $src = Join-Path $PluginSrc $f
  if (-not (Test-Path $src)) { throw "缺少插件文件：$src" }
  Copy-Item -LiteralPath $src -Destination (Join-Path $PluginDst $f) -Force
}

$TemplateFiles = @(
  '第二大脑.md',
  '第二大脑使用指南.md',
  '_dashboard\view.js',
  '_dashboard\LICENSE'
)
foreach ($rel in $TemplateFiles) {
  $src = Join-Path $TemplateSrc $rel
  if (-not (Test-Path $src)) { throw "缺少模板文件：$src" }
  $dst = Join-Path $StageDir $rel
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
  Copy-Item -LiteralPath $src -Destination $dst -Force
}

# 2. Automated privacy & secret audit on staged payload
Write-Host '[audit] Running privacy & secret scan on staged payload...'
$badNames = Get-ChildItem -Recurse -Force $StageDir | Where-Object {
  ($_.Name -ieq 'data.json') -or
  ($_.Name -ieq 'codexbar-cli.json') -or
  ($_.Name -ieq 'installed-files.json') -or
  ($_.FullName -match '\\\.claudian(\\|$)') -or
  ($_.Name -match '\.(docx|xlsx|pdf|env)$')
}
if ($badNames) {
  $badNames | ForEach-Object { Write-Error "禁止打包的文件：$($_.FullName)" }
  throw '隐私审计失败：存在禁止文件'
}

$patterns = @(
  @{ Name = 'API key (sk-...)'; Regex = '\bsk-[a-zA-Z0-9_-]{20,}' },
  @{ Name = 'GitHub token'; Regex = '\bgh[pousr]_[a-zA-Z0-9]{20,}' },
  @{ Name = 'AIza Google key'; Regex = '\bAIza[0-9A-Za-z_-]{30,}' },
  @{ Name = 'Windows user home path'; Regex = '[A-Za-z]:\\Users\\[^\\\s"'']+' },
  @{ Name = 'Hardcoded Windows drive path'; Regex = '[C-Z]:\\(?:AI|GPT|Codex|Obsidian)' },
  @{ Name = 'Legacy provider literal'; Regex = 'api6' + '78' }
)
# Optional git-ignored local blocklist (one regex per line) for author-specific checks
$localBlocklist = Join-Path $PSScriptRoot 'audit-blocklist.local.txt'
if (Test-Path $localBlocklist) {
  Get-Content -Encoding UTF8 $localBlocklist | Where-Object { $_.Trim() -and -not $_.Trim().StartsWith('#') } | ForEach-Object {
    $patterns += @{ Name = 'Local blocklist'; Regex = $_.Trim() }
  }
}
$textFiles = Get-ChildItem -Recurse -File $StageDir | Where-Object {
  $_.Extension -in @('.js','.cjs','.json','.css','.md','.txt','') -and $_.Name -ne 'codexbar-country-flags.json'
}
foreach ($tf in $textFiles) {
  $content = Get-Content -Raw -Encoding UTF8 $tf.FullName
  foreach ($pat in $patterns) {
    if ($content -match $pat.Regex) {
      throw "隐私审计失败：$($tf.FullName) 命中 [$($pat.Name)]"
    }
  }
}
Write-Host "[audit] PASS! Verified $($textFiles.Count) clean text files."

# 3. Zip payload
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($StageDir, $PayloadZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Write-Host "[pack] payload.zip created ($([math]::Round((Get-Item $PayloadZip).Length / 1KB, 1)) KB)"

# 4. Compile single-file EXE installer with embedded payload.zip
Write-Host "[build] Compiling $OutExe..."
& $CscPath `
  /nologo `
  /target:winexe `
  /optimize+ `
  /utf8output `
  /win32manifest:"$(Join-Path $LauncherDir 'app.manifest')" `
  /resource:"$PayloadZip,payload.zip" `
  /out:$OutExe `
  /reference:System.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  /reference:System.Web.Extensions.dll `
  /reference:System.IO.Compression.dll `
  /reference:System.IO.Compression.FileSystem.dll `
  "$(Join-Path $LauncherDir 'Program.cs')"

if ($LASTEXITCODE -ne 0) {
  throw "C# 编译失败，退出码：$LASTEXITCODE"
}

# Clean up temporary staging dir (keep payload.zip or clean it)
Remove-Item -Recurse -Force $StageDir
Remove-Item -Force $PayloadZip

Write-Host "[build] SUCCESS! $OutExe ($([math]::Round((Get-Item $OutExe).Length / 1KB, 1)) KB)"
