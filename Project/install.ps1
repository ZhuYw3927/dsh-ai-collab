#Requires -Version 5.1
<#
.SYNOPSIS
    把 v2 协作层安装到一个项目根（AGENTS.md + .ai/ + 多工具入口文件）。

.DESCRIPTION
    幂等：可重复运行。框架文件（LOG_FORMAT / SECURITY / llm.ps1 / schema）按内容差异更新
    （内容相同则跳过，不刷 mtime；-Force 强制重写）。项目自有文件（changelog/README.md、
    patches、log.jsonl、status.json）只在缺失时创建。AGENTS.md 只有带分区标记时才重渲染
    generated 区；无标记的文件视为项目自有，永不改写。
    门禁（1.0.1）：模板要求的占位符缺键/空值或替换后仍有 {{...}} → 不写 AGENTS.md 并 exit 1；
    generated 区 §4/§5 将有实质内容被降级为默认句/TODO/空 → 默认中止，需 -AllowSectionLoss；
    -DryRun 只预演不写盘。

.EXAMPLE
    .\install.ps1 -ProjectRoot <project-root> -Placeholders .\_projects\demo.json

.EXAMPLE
    # 只预演，不写任何文件
    .\install.ps1 -ProjectRoot <project-root> -Placeholders .\_projects\demo.json -DryRun

.EXAMPLE
    # 只装 .ai 不生成入口文件
    .\install.ps1 -ProjectRoot <project-root> -Placeholders .\_projects\demo.json -NoEntries
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ProjectRoot,
    [string]$Placeholders = '',
    [switch]$Force,
    [switch]$ForceAgents,
    [switch]$ResetAgents,
    [switch]$NoEntries,
    [switch]$DryRun,
    [switch]$AllowPlaceholderDefaults,
    [switch]$AllowSectionLoss
)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
# 默认只写有变化的文件；-Force 强制重写（备份/调试用）。
$script:SkipUnchanged = -not [bool]$Force
$script:DryRun = [bool]$DryRun

function Read-Utf8([string]$Path) { return [System.IO.File]::ReadAllText($Path, $Utf8NoBom) }

# PS 5.1 的 ConvertTo-Json 会把中文转义成 \uXXXX；还原成真实字符，便于阅读
function ConvertFrom-JsonEscapes([string]$Text) {
    $sb = New-Object System.Text.StringBuilder
    $i = 0
    while ($i -lt $Text.Length) {
        if ($Text[$i] -eq '\' -and ($i + 5) -lt $Text.Length -and $Text[$i + 1] -eq 'u') {
            $hex = $Text.Substring($i + 2, 4)
            $code = 0
            if ([int]::TryParse($hex, [System.Globalization.NumberStyles]::HexNumber, $null, [ref]$code)) {
                [void]$sb.Append([char]$code)
                $i += 6
                continue
            }
        }
        [void]$sb.Append($Text[$i])
        $i++
    }
    return $sb.ToString()
}

function Write-Utf8([string]$Path, [string]$Text, [switch]$PreserveEol) {
    $dir = Split-Path -Parent $Path
    if ($script:DryRun) {
        $would = '将写入'
        if (Test-Path -LiteralPath $Path) {
            $existingDry = [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
            $normDry = $Text -replace "`r`n", "`n"
            if (($existingDry -replace "`r`n", "`n") -ceq $normDry) { $would = '无变化' }
        }
        Step ("[dry-run] {0}: {1}" -f $would, $Path)
        return
    }
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $normalized = $Text -replace "`r`n", "`n"
    # 合并写 AGENTS.md 时保留原文件的换行风格，user 区才真正逐字节不变
    if ($PreserveEol -and (Test-Path -LiteralPath $Path)) {
        $existingRaw = [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
        if ($existingRaw.Contains("`r`n")) { $normalized = $normalized -replace "`n", "`r`n" }
    }
    # -Force 的真实语义：即使内容未变也重写。默认跳过无变化的写入，
    # 避免每次 ai-ensure 都刷新 AGENTS.md/脚本的 mtime，也能让 diff 保持干净。
    if ($script:SkipUnchanged -and (Test-Path -LiteralPath $Path)) {
        $existing = [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
        if ($existing -ceq $normalized) { return }
    }
    $tmp = Join-Path $dir ('.' + [System.IO.Path]::GetFileName($Path) + '.tmp-' + [guid]::NewGuid().ToString('N'))
    [System.IO.File]::WriteAllText($tmp, $normalized, $Utf8NoBom)
    for ($i = 0; $i -lt 8; $i++) {
        try {
            if (Test-Path -LiteralPath $Path) {
                [System.IO.File]::Replace($tmp, $Path, [NullString]::Value)
            } else {
                [System.IO.File]::Move($tmp, $Path)
            }
            return
        } catch {
            if ($i -eq 7) {
                Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
                throw
            }
            Start-Sleep -Milliseconds (30 * ($i + 1))
        }
    }
}

# AGENTS.md 变更前留一份可回滚快照（最多 10 份，位于 .ai\backups\）
function Backup-Agents([string]$Path) {
    if ($script:DryRun) { Step ("[dry-run] 将备份: {0} → .ai\backups\" -f $Path); return }
    if (-not (Test-Path -LiteralPath $Path)) { return }
    # 备份失败必须中止覆写：吞掉异常再往下走等于把旧 AGENTS.md 直接交给新版本覆盖，
    # 回滚路径就断了。
    $backupDir = Join-Path (Join-Path (Split-Path -Parent $Path) '.ai') 'backups'
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
    $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
    Copy-Item -LiteralPath $Path -Destination (Join-Path $backupDir ("AGENTS.{0}.md" -f $stamp)) -ErrorAction Stop
    Get-ChildItem -LiteralPath $backupDir -Filter 'AGENTS.*.md' -File |
        Sort-Object LastWriteTime -Descending | Select-Object -Skip 10 |
        Remove-Item -Force -ErrorAction SilentlyContinue
}

function Test-Flag([string]$Value) {
    if ([string]::IsNullOrWhiteSpace($Value)) { return $true }
    return -not ($Value -match '^(?i)(0|false|no|off|disabled)$')
}

# 处理 <!-- IF:KEY --> ... <!-- ENDIF -->：KEY 为假值时删除整段
function Remove-ConditionalBlocks([string]$Text, $Map) {
    # 支持 <!-- IF:KEY --> 与 <!-- IFNOT:KEY -->，均以 <!-- ENDIF --> 结束
    $pattern = '(?s)<!--\s*(IF|IFNOT):([A-Z0-9_]+)\s*-->(.*?)<!--\s*ENDIF\s*-->'
    $sb = New-Object System.Text.StringBuilder
    $pos = 0
    foreach ($m in [regex]::Matches($Text, $pattern)) {
        [void]$sb.Append($Text.Substring($pos, $m.Index - $pos))
        $mode = $m.Groups[1].Value
        $key = $m.Groups[2].Value
        $value = ''
        if ($Map.ContainsKey($key)) { $value = [string]$Map[$key] }
        $flag = Test-Flag $value
        $keep = if ($mode -eq 'IF') { $flag } else { -not $flag }
        if ($keep) { [void]$sb.Append($m.Groups[3].Value) }
        $pos = $m.Index + $m.Length
    }
    if ($pos -lt $Text.Length) { [void]$sb.Append($Text.Substring($pos)) }
    $result = $sb.ToString()
    # 删除条件块后可能出现连续空行，压成最多一个空行
    return [regex]::Replace($result, '(\r?\n){3,}', "`n`n")
}

function Format-JsonPretty([string]$Text) {
    $t = $Text -replace '":\s{2,}', '": '
    $t = [regex]::Replace($t, '\[\r?\n\s*\]', '[]')
    $t = [regex]::Replace($t, '\{\r?\n\s*\}', '{}')
    $lines = New-Object System.Collections.ArrayList
    $depth = 0
    foreach ($line in $t.Split("`n")) {
        $trim = $line.Trim()
        if ($trim -eq '') { continue }
        if ($trim -match '^[\]\}]') { $depth = $depth - 1 }
        if ($depth -lt 0) { $depth = 0 }
        [void]$lines.Add(('  ' * $depth) + $trim)
        if ($trim -match '[\{\[]$') { $depth = $depth + 1 }
    }
    return ($lines -join "`n")
}

function Fail([string]$Message) { Write-Host "错误: $Message" -ForegroundColor Red; exit 1 }
function Step([string]$Message) { Write-Host "• $Message" -ForegroundColor Cyan }

# ---------- AGENTS.md 辅助 ----------
function Get-MarkedSpan([string]$Text, [string]$StartMarker, [string]$EndMarker) {
    $i = $Text.IndexOf($StartMarker)
    if ($i -lt 0) { return $null }
    $j = $Text.IndexOf($EndMarker, $i)
    if ($j -lt 0) { return $null }
    return [pscustomobject]@{
        Start = $i
        End   = $j + $EndMarker.Length
    }
}

# 取 "## <Number>. ..." 到下一个 "## " 之间的正文（不含标题行）
function Get-SectionBody([string]$Text, [string]$Number) {
    $m = [regex]::Match($Text, '(?m)^##\s+' + [regex]::Escape($Number) + '\.\s*[^\r\n]*$')
    if (-not $m.Success) { return $null }
    $rest = $Text.Substring($m.Index + $m.Length)
    $n = [regex]::Match($rest, '(?m)^##\s+')
    if ($n.Success) { $rest = $rest.Substring(0, $n.Index) }
    return $rest.Trim()
}

# 返回该节的「实质行数」：非空、非 TODO、不含 {{TOKEN}}、不是母版固定样板行。
# 降级判定用它做「旧多新少」比较：旧节有实质行而新节更少 → 视为实质内容丢失，需 -AllowSectionLoss。
function Measure-SubstantiveSection([string]$Body, [string]$Number, [string[]]$Boiler = @()) {
    if ([string]::IsNullOrWhiteSpace($Body)) { return 0 }
    $n = 0
    foreach ($ln in ($Body -split "`n")) {
        $t = $ln.Trim()
        if ($t -eq '') { continue }
        if ($t -match '(?i)TODO') { continue }
        if ($t -match '\{\{[A-Z0-9_]+\}\}') { continue }
        if ($Boiler -contains $t) { continue }
        if ($Number -eq '4' -and ($t -match '先跑项目自带的检查命令' -or $t -match '^改完执行：\s*(\{\{|TODO|$)' -or $t -match '^\-\s*改完执行：\s*(\{\{|TODO|$)')) { continue }
        $n++
    }
    return $n
}

# 读取纪律注册表，生成 AGENTS.md §8 的清单表与内联规则块。
# 全局模块：$DSH_HOME\disciplines\（只列表，正文已在全局 AGENTS.md）；
# 项目规则：<root>\.ai\disciplines\rules\（启用才内联，停用只列表）。
function Get-DisciplineSection([string]$Root) {
    $dshHome = $env:DSH_HOME
    if ([string]::IsNullOrWhiteSpace($dshHome)) { $dshHome = Join-Path $HOME '.dsh' }
    $table = New-Object System.Collections.ArrayList
    [void]$table.Add('| 编号 | 范围 | 纪律 | 状态 | 来源 |')
    [void]$table.Add('|---|---|---|---|---|')
    $rules = New-Object System.Collections.ArrayList
    $indexed = New-Object System.Collections.ArrayList
    $count = 0

    $globalReg = Join-Path $dshHome 'disciplines\disciplines.json'
    if (Test-Path -LiteralPath $globalReg) {
        try { $g = (Read-Utf8 $globalReg) | ConvertFrom-Json } catch { $g = $null }
        foreach ($m in @($g.modules)) {
            if (-not $m -or [string]::IsNullOrWhiteSpace([string]$m.id)) { continue }
            if ($m.removed -eq $true) { continue }
            $id = [string]$m.id
            $disp = 'G' + ($id -replace '^g', '')
            $title = ([string]$m.title) -replace '\|', '\|'
            $gmode = if ([string]$m.mode -eq 'indexed') { 'indexed' } else { 'inline' }
            $state = if ($m.enabled -eq $false) { '停用' } elseif ($gmode -eq 'indexed') { '启用·按需' } else { '启用' }
            $src = if ($m.file) { [string]$m.file } else { 'AGENTS.md' }
            [void]$table.Add(('| {0} | 全局 | {1} | {2} | {3} |' -f $disp, $title, $state, $src))
            if ($m.enabled -ne $false -and $gmode -eq 'indexed') {
                $trigger = ([string]$m.trigger).Trim()
                if ([string]::IsNullOrWhiteSpace($trigger)) { $trigger = '相关任务' }
                $gsrc = '$DSH_HOME\disciplines\' + ($src -replace '/', '\')
                [void]$indexed.Add(('- **{0} · {1}** — {2}前必读：`{3}`' -f $disp, $title, $trigger, $gsrc))
            }
            $count++
        }
    }

    $projReg = Join-Path $Root '.ai\disciplines\disciplines.json'
    $projRules = Join-Path $Root '.ai\disciplines\rules'
    if (Test-Path -LiteralPath $projReg) {
        try { $p = (Read-Utf8 $projReg) | ConvertFrom-Json } catch { $p = $null }
        foreach ($r in @($p.rules)) {
            if (-not $r -or [string]::IsNullOrWhiteSpace([string]$r.id)) { continue }
            $id = [string]$r.id
            $disp = 'P-' + ($id -replace '^p-', '')
            $title = ([string]$r.title) -replace '\|', '\|'
            $enabled = ($r.enabled -ne $false)
            $mode = if ([string]$r.mode -eq 'indexed') { 'indexed' } else { 'inline' }
            $state = if (-not $enabled) { '停用' } elseif ($mode -eq 'indexed') { '启用·按需' } else { '启用' }
            $file = if ($r.file) { [string]$r.file } else { "$id.md" }
            $src = '.ai\disciplines\rules\' + ($file -replace '/', '\')
            [void]$table.Add(('| {0} | 项目 | {1} | {2} | {3} |' -f $disp, $title, $state, $file))
            if ($enabled -and $mode -eq 'indexed') {
                $trigger = ([string]$r.trigger).Trim()
                if ([string]::IsNullOrWhiteSpace($trigger)) { $trigger = '相关任务' }
                [void]$indexed.Add(('- **{0} · {1}** — {2}前必读：`{3}`' -f $disp, $title, $trigger, $src))
            }
            elseif ($enabled) {
                $bodyPath = Join-Path $projRules $file
                if (Test-Path -LiteralPath $bodyPath) {
                    $body = (Read-Utf8 $bodyPath).Trim()
                    $body = [regex]::Replace($body, '(?s)^#{1,3}\s+.*?\r?\n\r?\n', '')
                    [void]$rules.Add(("<!-- dsh-ai-collab:discipline:{0}:start -->`n### {1} · {2}`n`n{3}`n<!-- dsh-ai-collab:discipline:{0}:end -->" -f $id, $disp, $title, $body))
                }
            }
            $count++
        }
    }

    if ($indexed.Count -gt 0) { [void]$rules.Add("### 按需纪律（触发前必读，正文不常驻）`n`n" + ($indexed -join "`n")) }
    if ($count -eq 0) { [void]$table.Add('| — | — | （暂无纪律清单） | — | — |') }
    if ($rules.Count -eq 0) { [void]$rules.Add('（暂无启用的项目纪律）') }
    return @{ Table = ($table -join "`n"); Rules = ($rules -join "`n`n") }
}

if (-not (Test-Path -LiteralPath $ProjectRoot)) { Fail "项目根不存在: $ProjectRoot" }
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path

$dstLlm = Join-Path $ProjectRoot '.ai'
$tplLlm = Join-Path $here 'template\.ai'
if (-not (Test-Path -LiteralPath $tplLlm)) { Fail "模板缺失: $tplLlm" }

# ---------- 占位符 ----------
$defaultBuildVerify = '先跑项目自带的检查命令（如 npm run check 或编译），再跑全量测试并记录用例数'
$map = @{}
if (-not [string]::IsNullOrWhiteSpace($Placeholders)) {
    if (-not (Test-Path -LiteralPath $Placeholders)) { Fail "占位符文件不存在: $Placeholders" }
    $json = (Read-Utf8 $Placeholders) | ConvertFrom-Json
    foreach ($p in $json.PSObject.Properties) {
        if ($p.Value -is [array]) { $map[$p.Name] = ($p.Value -join "`n") }
        else { $map[$p.Name] = [string]$p.Value }
    }
}
else {
    Write-Host '提示: 未提供 -Placeholders，AGENTS.md 将保留 {{...}} 占位符，需要手工补全。' -ForegroundColor Yellow
}
$map['NOW'] = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz')
if (-not $map.ContainsKey('PROJECT_ROOT')) { $map['PROJECT_ROOT'] = $ProjectRoot }
if (-not $map.ContainsKey('PROJECT_NAME')) { $map['PROJECT_NAME'] = (Split-Path -Leaf $ProjectRoot) }

# BUILD_VERIFY：未填/空/TODO 时先从 BUILD_CMD 派生（仅本次渲染的内存值，不回写 placeholders.json）。
# 派生不出且未带 -AllowPlaceholderDefaults → 不补默认句，交给下面的必需键门禁。
$buildCmd = if ($map.ContainsKey('BUILD_CMD')) { ([string]$map['BUILD_CMD']).Trim() } else { '' }
$buildVerify = if ($map.ContainsKey('BUILD_VERIFY')) { ([string]$map['BUILD_VERIFY']).Trim() } else { '' }
$cmdDerivable = ($buildCmd -ne '') -and ($buildCmd -notmatch '^(?i)TODO') -and ($buildCmd -notmatch '\{\{[A-Z0-9_]+\}\}')
if (($buildVerify -eq '') -or ($buildVerify -match '^(?i)TODO')) {
    if ($cmdDerivable) {
        $map['BUILD_VERIFY'] = $buildCmd
        Write-Host '提示: BUILD_VERIFY 未填写，已按 BUILD_CMD 派生（仅本次渲染，不回写 placeholders.json）。' -ForegroundColor Yellow
    }
    elseif ($AllowPlaceholderDefaults) {
        $map['BUILD_VERIFY'] = $defaultBuildVerify
        Write-Host '提示: 已带 -AllowPlaceholderDefaults，BUILD_VERIFY 使用默认句（仅本次渲染）。' -ForegroundColor Yellow
    }
    else {
        $map['BUILD_VERIFY'] = $buildVerify
    }
}

# ---------- 0. 预渲染与门禁（只算不写） ----------
$discipline = Get-DisciplineSection $ProjectRoot
$map['DISCIPLINE_TABLE'] = $discipline.Table
$map['DISCIPLINE_RULES'] = $discipline.Rules

$tplAgentsRaw = Read-Utf8 (Join-Path $here 'AGENTS.template.md')
$requiredKeys = @([regex]::Matches($tplAgentsRaw, '\{\{([A-Z0-9_]+)\}\}') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
$missingKeys = New-Object System.Collections.ArrayList
$emptyKeys = New-Object System.Collections.ArrayList
foreach ($k in $requiredKeys) {
    if (-not $map.ContainsKey($k)) { [void]$missingKeys.Add($k) }
    elseif ([string]::IsNullOrWhiteSpace([string]$map[$k])) { [void]$emptyKeys.Add($k) }
}
$gateErrors = New-Object System.Collections.ArrayList
if ($missingKeys.Count -gt 0) { [void]$gateErrors.Add(('placeholders 缺少必需键: ' + ($missingKeys -join ', '))) }
if ($emptyKeys.Count -gt 0) { [void]$gateErrors.Add(('placeholders 以下键为空: ' + ($emptyKeys -join ', '))) }

$tplAgents = $tplAgentsRaw
foreach ($k in $map.Keys) { $tplAgents = $tplAgents.Replace('{{' + $k + '}}', [string]$map[$k]) }
$tplAgents = Remove-ConditionalBlocks $tplAgents $map
$left = @([regex]::Matches($tplAgents, '\{\{[A-Z0-9_]+\}\}') | ForEach-Object { $_.Value } | Sort-Object -Unique)
if ($left.Count -gt 0) { [void]$gateErrors.Add(('仍有未替换的占位符: ' + ($left -join ', '))) }
if ($gateErrors.Count -gt 0) {
    foreach ($e in $gateErrors) { Write-Host ("错误: " + $e) -ForegroundColor Red }
    Write-Host '未写入 AGENTS.md：请补全 .ai\placeholders.json 后重试（BUILD_VERIFY 可先用 -AllowPlaceholderDefaults 或由 BUILD_CMD 派生）。' -ForegroundColor Yellow
    exit 1
}

$gStart = '<!-- dsh-ai-collab:generated:start -->'
$gEnd = '<!-- dsh-ai-collab:generated:end -->'
$uStart = '<!-- dsh-ai-collab:user:start -->'
$uEnd = '<!-- dsh-ai-collab:user:end -->'
$agentsPath = Join-Path $ProjectRoot 'AGENTS.md'
$oldAgentsText = ''
$oldAgentsGenerated = $false
if (Test-Path -LiteralPath $agentsPath) {
    $oldAgentsText = Read-Utf8 $agentsPath
    $oldAgentsGenerated = ($oldAgentsText.IndexOf($gStart) -ge 0) -and ($oldAgentsText.IndexOf($gEnd) -ge 0)
}

# ---------- 0b. 片段丢失门禁 + K2 迁移提示 ----------
if ($oldAgentsGenerated -and -not $ResetAgents -and -not $ForceAgents) {
    $oldSpan = Get-MarkedSpan $oldAgentsText $gStart $gEnd
    $newSpan = Get-MarkedSpan $tplAgents $gStart $gEnd
    if ($oldSpan -and $newSpan) {
        $oldGen = $oldAgentsText.Substring($oldSpan.Start, $oldSpan.End - $oldSpan.Start)
        $newGen = $tplAgents.Substring($newSpan.Start, $newSpan.End - $newSpan.Start)
        $oldBuild = Get-SectionBody $oldGen '4'
        $newBuild = Get-SectionBody $newGen '4'
        if (-not [string]::IsNullOrWhiteSpace($oldBuild)) {
            $dropped = New-Object System.Collections.ArrayList
            foreach ($ln in ($oldBuild -split "`n")) {
                $t = $ln.Trim()
                if ($t -eq '') { continue }
                if ($t -match '^```') { continue }
                if ($t -match '^#+\s') { continue }
                if ($newBuild -and ($newBuild -match [regex]::Escape($t))) { continue }
                [void]$dropped.Add($t)
            }
            if ($dropped.Count -gt 0) {
                Write-Host '提示: 旧 §4 中以下行将随 generated 区更新移出 AGENTS.md（K2）：' -ForegroundColor Yellow
                foreach ($d in $dropped) { Write-Host ("  - " + $d) -ForegroundColor DarkYellow }
                Write-Host '  如需保留：请把产物目录 / 烧录 / 全量 rebuild 口径写入 .ai\docs\build-release.md。' -ForegroundColor Yellow
            }
        }
        $losses = New-Object System.Collections.ArrayList
        # §5 的固定样板行（母版 §5 中不含占位符的行）不计入实质内容；有实质内容只可能是占位符填出的值。
        $tplSec5 = Get-SectionBody $tplAgentsRaw '5'
        $boiler = @()
        if ($tplSec5) {
            $boiler = @($tplSec5 -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' -and $_ -notmatch '\{\{[A-Z0-9_]+\}\}' })
        }
        foreach ($num in @('4', '5')) {
            $oldBody = Get-SectionBody $oldGen $num
            $newBody = Get-SectionBody $newGen $num
            $oldSub = Measure-SubstantiveSection $oldBody $num $boiler
            $newSub = Measure-SubstantiveSection $newBody $num $boiler
            if ($oldSub -gt 0 -and $newSub -lt $oldSub) { [void]$losses.Add("§$num") }
        }
        if ($losses.Count -gt 0 -and $AllowSectionLoss) {
            Write-Host ("提示: 已带 -AllowSectionLoss，放行 §4/§5 降级（" + ($losses -join '、') + '）。') -ForegroundColor Yellow
        }
        elseif ($losses.Count -gt 0) {
            Write-Host ("错误: 本次渲染会把原有实质内容降级为默认句 / TODO / 空（" + ($losses -join '、') + '），已中止且未写 AGENTS.md。') -ForegroundColor Red
            Write-Host '确认要精简：先把旧 §4/§5 文本留档（如 .ai\docs\build-release.md），再带 -AllowSectionLoss 重跑。' -ForegroundColor Yellow
            exit 1
        }
    }
}

# ---------- 1. .ai 骨架 ----------
if ($script:DryRun) {
    Step ("[dry-run] 将确保目录: " + $dstLlm)
    foreach ($sub in @('schema', 'changelog', 'changelog\patches', '_archive', 'docs', 'scripts')) { Step ("[dry-run] 将确保目录: .ai\{0}" -f $sub) }
}
else {
    New-Item -ItemType Directory -Force -Path $dstLlm | Out-Null
    foreach ($sub in @('schema', 'changelog', 'changelog\patches', '_archive', 'docs', 'scripts')) {
        New-Item -ItemType Directory -Force -Path (Join-Path $dstLlm $sub) | Out-Null
    }
}

# 框架自有文件：总是更新
foreach ($rel in @('LOG_FORMAT.md', 'SECURITY.md', 'llm.ps1', 'llm.cmd', 'schema\log.schema.json', 'docs\rules-full.md', 'docs\workflow.md', 'docs\build-release.md', 'docs\integrations.md', 'docs\agents-slimming.md', 'scripts\slim-agents-user.mjs', 'scripts\measure-agents.mjs')) {
    $src = Join-Path $tplLlm $rel
    $dst = Join-Path $dstLlm $rel
    if ($script:DryRun) { Step ("[dry-run] 将更新: .ai\{0}" -f $rel); continue }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Step ("更新: .ai\{0}" -f $rel)
}

# 项目自有文件：只在缺失时创建
$createIfMissing = @(
    @{ Rel = 'changelog\README.md'; Src = 'changelog\README.md' },
    @{ Rel = 'changelog\patches\apply_patches.ps1'; Src = 'changelog\patches\apply_patches.ps1' },
    @{ Rel = '_archive\.keep'; Src = '_archive\.keep' }
)
foreach ($item in $createIfMissing) {
    $src = Join-Path $tplLlm $item.Src
    $dst = Join-Path $dstLlm $item.Rel
    if (-not (Test-Path -LiteralPath $src)) { continue }
    if (Test-Path -LiteralPath $dst) { Step ("保留: .ai\{0}（已存在）" -f $item.Rel); continue }
    if ($script:DryRun) { Step ("[dry-run] 将创建: .ai\{0}" -f $item.Rel); continue }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Step ("创建: .ai\{0}" -f $item.Rel)
}

# log.jsonl：只在缺失时创建空文件，绝不覆盖历史
$logPath = Join-Path $dstLlm 'log.jsonl'
if (-not (Test-Path -LiteralPath $logPath)) {
    if ($script:DryRun) { Step '[dry-run] 将创建: .ai\log.jsonl（空）' }
    else {
        [System.IO.File]::WriteAllText($logPath, '', $Utf8NoBom)
        Step '创建: .ai\log.jsonl（空）'
    }
}
else {
    $count = @(Get-Content -LiteralPath $logPath -Encoding UTF8 | Where-Object { $_.Trim() }).Count
    Step ("保留: .ai\log.jsonl（已有 {0} 条）" -f $count)
}

# status.json：只在缺失时按模板渲染（先当 JSON 解析再赋值，避免路径反斜杠破坏 JSON）
$statusPath = Join-Path $dstLlm 'status.json'
if (-not (Test-Path -LiteralPath $statusPath)) {
    if ($script:DryRun) { Step '[dry-run] 将创建: .ai\status.json' }
    else {
        $st = (Read-Utf8 (Join-Path $tplLlm 'status.json')) | ConvertFrom-Json
        $st.project = [string]$map['PROJECT_NAME']
        $st.root = $ProjectRoot
        $st.updated_at = [string]$map['NOW']
        $stJson = ConvertTo-Json -InputObject $st -Depth 8
        $stJson = ConvertFrom-JsonEscapes $stJson
        $stJson = Format-JsonPretty $stJson
        Write-Utf8 $statusPath $stJson
        Step '创建: .ai\status.json'
    }
}
else {
    Step '保留: .ai\status.json（已存在）'
}

# 任务清单标记：接入本身就是显式动作，默认启用 TASKS.html / TASKS.md 渲染；
# 删除该文件即可关闭（ai-ensure / 插件都不会再自动创建它）。
$tasksMarker = Join-Path $dstLlm 'tasks-enabled'
if (-not (Test-Path -LiteralPath $tasksMarker)) {
    if ($script:DryRun) { Step '[dry-run] 将创建: .ai\tasks-enabled（启用 TASKS.md / TASKS.html 渲染）' }
    else {
        New-Item -ItemType File -Force -Path $tasksMarker | Out-Null
        Step '创建: .ai\tasks-enabled（启用 TASKS.md / TASKS.html 渲染）'
    }
}

# ---------- 2. AGENTS.md ----------
$agentsExists = Test-Path -LiteralPath $agentsPath
$agentsGenerated = $oldAgentsGenerated
$agentsPreserved = $false
if ($agentsExists) { $currentAgents = $oldAgentsText }

if (-not $agentsExists) {
    Write-Utf8 $agentsPath $tplAgents
    if (-not $script:DryRun) { Step '写入: AGENTS.md' }
}
elseif ($ResetAgents) {
    Backup-Agents $agentsPath
    Write-Utf8 $agentsPath $tplAgents
    if (-not $script:DryRun) { Step '写入: AGENTS.md（-ResetAgents：丢弃旧内容，仅按模板重建；旧文件已备份到 .ai\backups\）' }
}
elseif ($agentsGenerated) {
    # 只替换 generated 区，user 区与其它内容原样保留
    $newSpan = Get-MarkedSpan $tplAgents $gStart $gEnd
    $oldSpan = Get-MarkedSpan $currentAgents $gStart $gEnd
    $merged = $currentAgents.Substring(0, $oldSpan.Start) +
        $tplAgents.Substring($newSpan.Start, $newSpan.End - $newSpan.Start) +
        $currentAgents.Substring($oldSpan.End)
    if ($merged -ne $currentAgents) {
        Backup-Agents $agentsPath
        Write-Utf8 $agentsPath $merged -PreserveEol
        if (-not $script:DryRun) { Step '更新: AGENTS.md（仅替换自动区，项目自维护区原样保留）' }
    }
    else {
        Step '保留: AGENTS.md（内容未变化）'
    }
}
elseif ($ForceAgents) {
    # 旧格式/手工文件：保留全部旧内容，放进 user 区，绝不删除
    $newSpan = Get-MarkedSpan $tplAgents $gStart $gEnd
    $generated = $tplAgents.Substring($newSpan.Start, $newSpan.End - $newSpan.Start)
    $preserved = $currentAgents.TrimEnd()
    $composed = $generated + "`n`n" + $uStart + "`n" +
        "<!-- 以下为原 AGENTS.md 内容，由 -ForceAgents 原样迁入，未做删改 -->`n`n" +
        $preserved + "`n" + $uEnd + "`n"
    Backup-Agents $agentsPath
    Write-Utf8 $agentsPath $composed
    if (-not $script:DryRun) { Step '写入: AGENTS.md（-ForceAgents：自动区重建，旧内容整体迁入项目自维护区；旧文件已备份）' }
}
else {
    $response = Join-Path (Join-Path $ProjectRoot '.ai') 'AGENTS.generated.md'
    Write-Utf8 $response $tplAgents
    $agentsPreserved = $true
    Step '保留: AGENTS.md（无自动区标记，视为项目自维护；未覆盖）'
    Write-Host '  参考渲染已写到 .ai\AGENTS.generated.md' -ForegroundColor Yellow
    Write-Host '  迁移到分区结构（旧内容整体保留）：install.ps1 ... -ForceAgents' -ForegroundColor Yellow
}

# ---------- 3. 多工具入口 ----------
# 用 -ExecutionPolicy Bypass 调用，避免部分目录的脚本执行策略限制
if (-not $NoEntries -and -not $script:DryRun) {
    $llm = Join-Path $dstLlm 'llm.ps1'
    if (Test-Path -LiteralPath $llm) {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $llm entries
    }
}

# ---------- 4. 收尾提示 ----------
Write-Host ''
if ($script:DryRun) { Write-Host 'dry-run：以上为预演，未写入任何文件。' -ForegroundColor Yellow }
Write-Host '下一步：' -ForegroundColor Yellow
Write-Host '  1) 检查 AGENTS.md 第 1/3/5 节是否为真实值（无 {{...}} 残留）'
Write-Host '  2) 初始化状态快照:  & .ai\llm.cmd status -FromLog -Phase init -Focus "接入 v2"'
Write-Host '  3) 写第一条日志:    & .ai\llm.cmd add -Tool human -Action task_done -Status ok -Summary "接入 AI 协作层 v2"'
Write-Host '  4) 校验:            & .ai\llm.cmd check -Sensitive'
Write-Host '  5) 若整目录纳入 SVN，建议（本脚本不执行）:  svn propset svn:ignore -F .\svn-ignore.txt .'
Write-Host ''
Write-Host '注意：AGENTS.md 与 .ai\ 属本地协作层，默认不入库；敏感值放 .ai\private\（见 .ai\SECURITY.md）。'
