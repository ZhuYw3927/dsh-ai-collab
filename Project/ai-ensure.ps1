#Requires -Version 5.1
<#
.SYNOPSIS
    会话启动/收尾的统一入口：确保工作区已接入，并让 AGENTS.md、框架副本、跨项目看板都保持最新。

.DESCRIPTION
    幂等、快（通常 0.1~0.2s；首次接入约 5s）。按顺序：
      1) 未接入（缺 .ai\llm.cmd）且看起来是长期项目 → 调用 ai-init.ps1 接入；
      2) 框架副本过期（.ai\framework-hash 与当前模板不一致）→ install.ps1 -Force 升级 .ai\ 内文件；
      3) .ai\placeholders.json 比 AGENTS.md 新 → 重渲染 AGENTS.md；
      4) 兄弟项目 status.json 比 ..\.ai\board.md 新 → 刷新看板。

    输出一行 JSON：{"ok":true,"adopted":true,"agentsUpdated":false,"filesUpdated":true,"boardUpdated":false,...}
    1.0.1：installer 门禁未通过（占位符缺键 / 片段降级需 -AllowSectionLoss）时输出
    ok=false、agentsBlocked=true、agentsMessage=失败原因，exit 1，且不写 framework-hash。
    -DryRun 只预演（透传给 install.ps1 -DryRun），不写任何文件。

.EXAMPLE
    & "$env:DSH_HOME\tools\ai-ensure.ps1" -Root "<project-root>"

.EXAMPLE
    # 只接入、不刷新看板
    & "$env:DSH_HOME\tools\ai-ensure.ps1" -Root . -NoBoard
#>
[CmdletBinding()]
param(
    [string]$Root = (Get-Location).Path,
    [string]$Framework = '',
    [string]$Placeholders = '',
    [switch]$Force,
    [switch]$NoAgents,
    [switch]$NoBoard,
    [switch]$DryRun,
    [switch]$AllowPlaceholderDefaults,
    [switch]$AllowSectionLoss
)

$ErrorActionPreference = 'Stop'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$sw = [Diagnostics.Stopwatch]::StartNew()

function Out-Result($obj) { ($obj | ConvertTo-Json -Compress -Depth 5) }

if ([string]::IsNullOrWhiteSpace($Framework)) { $Framework = $PSScriptRoot }
if (-not (Test-Path -LiteralPath $Root)) {
    Out-Result @{ ok = $false; error = "路径不存在: $Root" }
    exit 1
}
$Root = (Resolve-Path -LiteralPath $Root).Path
$ai = Join-Path $Root '.ai'
$llmCmd = Join-Path $ai 'llm.cmd'
$agents = Join-Path $Root 'AGENTS.md'
$installer = Join-Path $Framework 'install.ps1'
$init = Join-Path $PSScriptRoot 'ai-init.ps1'
$templateDir = Join-Path $Framework 'template\.ai'
$templateLlm = Join-Path $templateDir 'llm.ps1'
$templateAgents = Join-Path $Framework 'AGENTS.template.md'
$hashMarker = Join-Path $ai 'framework-hash'

$changed = @()
$adopted = Test-Path -LiteralPath $llmCmd
$agentsUpdated = $false
$filesUpdated = $false
$agentsPreserved = $false
$agentsBlocked = $false
$agentsMessage = ''
$boardUpdated = $false

function Test-Adoptable([string]$Path) {
    $p = $Path.TrimEnd('\')
    # 排除临时目录、系统目录、盘符根、用户主目录、AppData、DSH_HOME
    if ($p -match '(?i)\\Temp\\|\\AppData\\Local\\Temp|\\Downloads\\|\\AppData\\|\\Windows\\|\\Program Files') { return $false }
    if ($p -match '^[A-Za-z]:$') { return $false }
    if ($p -ieq $env:USERPROFILE.TrimEnd('\')) { return $false }
    if ($env:DSH_HOME -and $p -ieq $env:DSH_HOME.TrimEnd('\')) { return $false }
    return $true
}

# ---------- 1. 接入 ----------
if (-not $adopted) {
    if (-not (Test-Adoptable $Root)) {
        Out-Result @{ ok = $true; root = $Root; adopted = $false; reason = 'not-project'; ms = [int]$sw.ElapsedMilliseconds }
        exit 0
    }
    if ($DryRun) {
        Out-Result @{ ok = $true; root = $Root; adopted = $false; dryRun = $true; reason = 'dry-run: 将调用 ai-init 接入（未写入）'; ms = [int]$sw.ElapsedMilliseconds }
        exit 0
    }
    if (-not (Test-Path -LiteralPath $init)) {
        Out-Result @{ ok = $false; root = $Root; error = "缺少初始化脚本: $init" }
        exit 1
    }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $init -Root $Root *> $null
    if ($LASTEXITCODE -ne 0) {
        Out-Result @{ ok = $false; root = $Root; error = "ai-init 失败(exit $LASTEXITCODE)" }
        exit 1
    }
    $adopted = Test-Path -LiteralPath $llmCmd
    if ($adopted) { $changed += 'adopted' }
}
if (-not $adopted) {
    Out-Result @{ ok = $true; root = $Root; adopted = $false; reason = 'init-no-effect'; ms = [int]$sw.ElapsedMilliseconds }
    exit 0
}

# ---------- 2. 占位符 ----------
$ph = $null
if (-not [string]::IsNullOrWhiteSpace($Placeholders) -and (Test-Path -LiteralPath $Placeholders)) {
    $ph = (Resolve-Path -LiteralPath $Placeholders).Path
}
if (-not $ph) {
    $localPh = Join-Path $ai 'placeholders.json'
    if (Test-Path -LiteralPath $localPh) { $ph = $localPh }
}

# ---------- 3. 框架副本 / AGENTS 同步 ----------
function Get-FrameworkHash {
    param([string]$Template, [string]$AgentsTemplate)
    $files = @('LOG_FORMAT.md', 'SECURITY.md', 'llm.ps1', 'llm.cmd', 'schema\log.schema.json', 'docs\rules-full.md', 'docs\workflow.md', 'docs\build-release.md', 'docs\integrations.md', 'docs\agents-slimming.md', 'scripts\slim-agents-user.mjs', 'scripts\measure-agents.mjs')
    $parts = foreach ($rel in $files) {
        $p = Join-Path $Template $rel
        if (Test-Path -LiteralPath $p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash } else { 'missing' }
    }
    $parts += (Get-FileHash -LiteralPath $AgentsTemplate -Algorithm SHA256).Hash
    # 全局纪律注册表：变化时也触发 §8 重渲染，避免新全局纪律只在本仓库生效
    $globalReg = ''
    if ($env:DSH_HOME) { $globalReg = Join-Path $env:DSH_HOME 'disciplines\disciplines.json' }
    if ($globalReg -and (Test-Path -LiteralPath $globalReg)) { $parts += (Get-FileHash -LiteralPath $globalReg -Algorithm SHA256).Hash } else { $parts += 'missing' }
    return ($parts -join '|')
}

$needFiles = $false
if ((Test-Path -LiteralPath $templateLlm) -and (Test-Path -LiteralPath $templateAgents)) {
    $currentHash = Get-FrameworkHash -Template $templateDir -AgentsTemplate $templateAgents
    $storedHash = ''
    if (Test-Path -LiteralPath $hashMarker) { $storedHash = (Get-Content -LiteralPath $hashMarker -Raw -Encoding UTF8).Trim() }
    if ($storedHash -ne $currentHash) { $needFiles = $true }
}
if (-not $NoAgents) {
    $needAgents = $false
    $agentsGenerated = $false
    if (Test-Path -LiteralPath $agents) {
        $agentsText = [System.IO.File]::ReadAllText($agents, [System.Text.Encoding]::UTF8)
        $agentsGenerated = $agentsText.Contains('dsh-ai-collab:generated:start')
    }
    if (-not (Test-Path -LiteralPath $agents)) { $needAgents = $true }
    elseif ($agentsGenerated -and $ph -and (Get-Item -LiteralPath $ph).LastWriteTimeUtc -gt (Get-Item -LiteralPath $agents).LastWriteTimeUtc) { $needAgents = $true }
    # 手工/上一轮的 AGENTS.md：永不自动重渲染（install.ps1 只写参考渲染）
    if ((Test-Path -LiteralPath $agents) -and -not $agentsGenerated) { $agentsPreserved = $true; if (-not ($changed -contains 'agents-preserved')) { $changed += 'agents-preserved' } }
    if ($Force) { $needAgents = $true; $needFiles = $true }

    if (($needFiles -or $needAgents) -and (Test-Path -LiteralPath $installer)) {
        if (-not $ph) {
            if ($needAgents) {
                $agentsBlocked = $true
                $agentsMessage = '缺少 .ai\placeholders.json：无法渲染 AGENTS.md（未写入）'
            }
        }
        else {
            $instArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installer, '-ProjectRoot', $Root, '-Placeholders', $ph)
            if ($DryRun) { $instArgs += '-DryRun' }
            if ($AllowPlaceholderDefaults) { $instArgs += '-AllowPlaceholderDefaults' }
            if ($AllowSectionLoss) { $instArgs += '-AllowSectionLoss' }
            if ($Force) { $instArgs += '-Force' }
            $agentsBefore = $null
            if (Test-Path -LiteralPath $agents) { $agentsBefore = (Get-FileHash -LiteralPath $agents -Algorithm SHA256).Hash }
            # PS 5.1：EAP=Stop 时对 native 命令做 2>&1 重定向会把 stderr 变成终止错误，这里临时放宽
            $prevEap = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                $installerOut = & powershell.exe @instArgs 2>&1 | Out-String
                $installerExit = $LASTEXITCODE
            }
            finally { $ErrorActionPreference = $prevEap }
            if ($installerExit -eq 0) {
                if (-not $DryRun) {
                    $agentsAfter = $null
                    if (Test-Path -LiteralPath $agents) { $agentsAfter = (Get-FileHash -LiteralPath $agents -Algorithm SHA256).Hash }
                    # K1：按 AGENTS.md 前后 hash 判定是否真的改了（不再依赖 needAgents 的 mtime 推断）
                    $agentsUpdated = ($agentsAfter -ne $null) -and ($agentsBefore -ne $agentsAfter)
                    $filesUpdated = [bool]$needFiles
                    if ($filesUpdated) { $changed += 'files' }
                    if ($agentsUpdated) { $changed += 'agents' }
                    if ((Test-Path -LiteralPath $templateLlm) -and (Test-Path -LiteralPath $templateAgents)) {
                        [System.IO.File]::WriteAllText($hashMarker, (Get-FrameworkHash -Template $templateDir -AgentsTemplate $templateAgents), $Utf8NoBom)
                    }
                }
            }
            else {
                $agentsBlocked = $true
                $msgLines = @($installerOut -split "`r?`n" | Where-Object { $_ -and $_.Trim() -ne '' })
                $agentsMessage = if ($msgLines.Count -gt 0) { (($msgLines | Select-Object -First 8) -join ' / ') } else { "installer 失败 (exit $installerExit)" }
            }
        }
    }
}

if (-not $DryRun) {
    # ---------- 3b. 任务清单（默认工作区自动启用；其他工作区有标记时同样刷新） ----------
    $tasksMarker = Join-Path $ai 'tasks-enabled'
    if (($Root -match '(?i)\\deepseek-harness\\default-workspace$') -and -not (Test-Path -LiteralPath $tasksMarker)) {
        New-Item -ItemType File -Force -Path $tasksMarker | Out-Null
        $changed += 'tasks-enabled'
    }
    if ((Test-Path -LiteralPath $tasksMarker) -and (Test-Path -LiteralPath $llmCmd)) {
        & $llmCmd tasks *> $null
        if ($LASTEXITCODE -eq 0) { $changed += 'tasks' }
    }
    # ---------- 4. 看板 ----------
    $parent = Split-Path -Parent $Root
    $board = Join-Path $parent '.ai\board.md'
    if (-not $NoBoard -and (Test-Path -LiteralPath $board) -and (Test-Path -LiteralPath $llmCmd)) {
        $boardTime = (Get-Item -LiteralPath $board).LastWriteTimeUtc
        $newer = $false
        foreach ($d in (Get-ChildItem -LiteralPath $parent -Directory -Force -ErrorAction SilentlyContinue)) {
            if ($d.Name.StartsWith('.') -or $d.Name.StartsWith('_')) { continue }
            $s = Join-Path $d.FullName '.ai\status.json'
            if ((Test-Path -LiteralPath $s) -and (Get-Item -LiteralPath $s).LastWriteTimeUtc -gt $boardTime) { $newer = $true; break }
        }
        if ($Force -or $newer -or $filesUpdated -or $agentsUpdated) {
            & $llmCmd board -Root $parent *> $null
            if ($LASTEXITCODE -eq 0) { $boardUpdated = $true; $changed += 'board' }
        }
    }
}

Out-Result @{
    ok              = -not $agentsBlocked
    root            = $Root
    adopted         = $true
    filesUpdated    = $filesUpdated
    agentsUpdated   = $agentsUpdated
    agentsPreserved = $agentsPreserved
    agentsBlocked   = $agentsBlocked
    agentsMessage   = $agentsMessage
    boardUpdated    = $boardUpdated
    dryRun          = [bool]$DryRun
    placeholders    = $ph
    changed         = @($changed)
    ms              = [int]$sw.ElapsedMilliseconds
}
if ($agentsBlocked) { exit 1 }
