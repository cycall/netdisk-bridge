param(
  [string]$SourceRoot = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'
$appDir = Join-Path $env:LOCALAPPDATA 'NetdiskBridge'
$extDest = Join-Path $appDir 'extension'
$nodeSrc = Join-Path $SourceRoot 'helper\node.exe'
$helperSrc = Join-Path $SourceRoot 'helper\helper.mjs'
$extSrc = Join-Path $SourceRoot 'extension'

if (-not (Test-Path $helperSrc)) { throw "找不到 helper.mjs：$helperSrc" }
if (-not (Test-Path (Join-Path $extSrc 'manifest.json'))) { throw "找不到扩展文件：$extSrc" }
if (-not (Test-Path $nodeSrc)) {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { throw '找不到 node.exe，请把安装包放完整，或先安装 Node.js。' }
  $nodeSrc = $cmd.Source
}

Write-Host '停止旧的加速助手...'
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object {
    $_.Name -eq 'node.exe' -and $_.CommandLine -match 'helper\.mjs' -and
    ($_.CommandLine -match 'NetdiskBridge' -or $_.CommandLine -match 'netdisk-bridge')
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500

New-Item -ItemType Directory -Force -Path $appDir | Out-Null
New-Item -ItemType Directory -Force -Path $extDest | Out-Null

Write-Host '安装扩展文件...'
Copy-Item -Path (Join-Path $extSrc '*') -Destination $extDest -Recurse -Force

Write-Host '安装加速助手...'
Copy-Item -Path $helperSrc -Destination (Join-Path $appDir 'helper.mjs') -Force
Copy-Item -Path $nodeSrc -Destination (Join-Path $appDir 'node.exe') -Force
foreach ($doc in 'README.txt', 'README.md', 'CHANGELOG.md', 'LICENSE') {
  $docPath = Join-Path $SourceRoot $doc
  if (Test-Path $docPath) {
    Copy-Item -Path $docPath -Destination (Join-Path $appDir $doc) -Force
  }
}

# Generate one random helper token for this machine and patch only the installed
# extension copy. The repository/package contains a placeholder, not a secret.
$tokenBytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($tokenBytes)
$rng.Dispose()
$helperToken = -join ($tokenBytes | ForEach-Object { $_.ToString('x2') })
$tokenPath = Join-Path $appDir 'token.txt'
[IO.File]::WriteAllText($tokenPath, $helperToken, (New-Object System.Text.UTF8Encoding($false)))
$extConfigPath = Join-Path $extDest 'config.js'
if (-not (Test-Path $extConfigPath)) { throw '扩展目录缺少 config.js' }
$configText = [IO.File]::ReadAllText($extConfigPath, [Text.Encoding]::UTF8)
$configText = [regex]::Replace($configText, "HELPER_TOKEN\s*=\s*'[^']*'", ("HELPER_TOKEN = '" + $helperToken + "'"))
[IO.File]::WriteAllText($extConfigPath, $configText, (New-Object System.Text.UTF8Encoding($false)))

$vbsTemplate = @'
Set sh = CreateObject("WScript.Shell")
base = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\NetdiskBridge"
sh.CurrentDirectory = base
sh.Run Chr(34) & base & "\node.exe" & Chr(34) & " " & Chr(34) & base & "\helper.mjs" & Chr(34), 0, False
'@
$vbsPath = Join-Path $appDir 'start-helper.vbs'
Set-Content -Path $vbsPath -Value $vbsTemplate -Encoding ASCII

$startup = [Environment]::GetFolderPath('Startup')
if ($startup) {
  Copy-Item -Path $vbsPath -Destination (Join-Path $startup 'NetdiskBridgeHelper.vbs') -Force
}

Write-Host '启动加速助手...'
try {
  Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $vbsPath + '"') -WindowStyle Hidden | Out-Null
} catch {
  Write-Host ('启动脚本失败：' + $_.Exception.Message)
}
$online = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 300
  try {
    $r = Invoke-WebRequest -Uri 'http://127.0.0.1:17568/ping' -UseBasicParsing -TimeoutSec 1
    if ($r.StatusCode -eq 200) { $online = $true; break }
  } catch { }
}

$chromeCandidates = @()
if ($env:ProgramFiles) { $chromeCandidates += (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe') }
$x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
if ($x86) { $chromeCandidates += (Join-Path $x86 'Google\Chrome\Application\chrome.exe') }
if ($env:LOCALAPPDATA) { $chromeCandidates += (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe') }
$chrome = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
try {
  $ws = New-Object -ComObject WScript.Shell
  $desktop = [Environment]::GetFolderPath('Desktop')
  $oldChromeShortcut = Join-Path $desktop '网盘直下 - 打开 Chrome 扩展页.lnk'
  if (Test-Path $oldChromeShortcut) { Remove-Item $oldChromeShortcut -Force -ErrorAction SilentlyContinue }
  if ($chrome) {
    $sc = $ws.CreateShortcut((Join-Path $desktop '网盘直下 - 打开 Chrome.lnk'))
    $sc.TargetPath = $chrome
    $sc.Arguments = ''
    $sc.Description = '打开 Chrome；刷新扩展请点扩展图标里的“打开扩展管理页”'
    $sc.Save()
  }
  $sc2 = $ws.CreateShortcut((Join-Path $desktop '网盘直下 - 扩展文件夹.lnk'))
  $sc2.TargetPath = 'explorer.exe'
  $sc2.Arguments = '"' + $extDest + '"'
  $sc2.Description = '打开网盘直下扩展文件夹'
  $sc2.Save()
} catch { }

Write-Host ''
Write-Host '============================================================'
Write-Host ' 本地加速助手：' $(if ($online) { '已启动' } else { '启动失败，请运行安装目录下的 start-helper.vbs' })
Write-Host ' 扩展文件夹：' $extDest
Write-Host ' 下一步：打开 Chrome，在地址栏输入 chrome://extensions 后回车'
Write-Host '          -> 打开右上角“开发者模式”'
Write-Host '          -> 点“加载已解压的扩展程序” -> 选择上面的文件夹'
Write-Host ' 如果已经加载过扩展：点扩展图标的弹窗 -> 打开扩展管理页 -> 刷新'
Write-Host ' 加载后，在百度/夸克/迅雷/UC/天翼/移动分享页右下角会出现“网盘直下”'
Write-Host '============================================================'
