param(
  [string]$NodeExe = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist\NetdiskBridge'

if (-not $NodeExe) {
  $local = Join-Path $root 'helper\node.exe'
  if (Test-Path $local) {
    $NodeExe = $local
  } else {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { $NodeExe = $cmd.Source }
  }
}
if (-not $NodeExe -or -not (Test-Path $NodeExe)) {
  throw 'node.exe not found. Pass -NodeExe <path> or install Node.js and make node available on PATH.'
}

if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
New-Item -ItemType Directory -Force -Path (Join-Path $dist 'helper') | Out-Null

Copy-Item -Path (Join-Path $root 'extension') -Destination (Join-Path $dist 'extension') -Recurse -Force
Copy-Item -Path (Join-Path $root 'helper\helper.mjs') -Destination (Join-Path $dist 'helper\helper.mjs') -Force
Copy-Item -Path $NodeExe -Destination (Join-Path $dist 'helper\node.exe') -Force
foreach ($name in 'install.ps1', 'uninstall.ps1', 'install.cmd', 'uninstall.cmd', 'README.txt') {
  Copy-Item -Path (Join-Path $root ("installer\" + $name)) -Destination (Join-Path $dist $name) -Force
}
Copy-Item -Path (Join-Path $root 'README.md') -Destination (Join-Path $dist 'README.md') -Force
Copy-Item -Path (Join-Path $root 'CHANGELOG.md') -Destination (Join-Path $dist 'CHANGELOG.md') -Force
Copy-Item -Path (Join-Path $root 'LICENSE') -Destination (Join-Path $dist 'LICENSE') -Force

$zip = Join-Path $root 'dist\NetdiskBridge.zip'
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $dist -DestinationPath $zip -CompressionLevel Optimal
Write-Host ("Built " + $zip)
Write-Host ("Extension folder: " + (Join-Path $dist 'extension'))
