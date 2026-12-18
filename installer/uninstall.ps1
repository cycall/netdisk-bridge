$ErrorActionPreference = 'SilentlyContinue'
$appDir = Join-Path $env:LOCALAPPDATA 'NetdiskBridge'
$startup = [Environment]::GetFolderPath('Startup')

Write-Host '停止加速助手...'
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
  Where-Object {
    $_.Name -eq 'node.exe' -and $_.CommandLine -match 'helper\.mjs' -and
    ($_.CommandLine -match 'NetdiskBridge' -or $_.CommandLine -match 'netdisk-bridge')
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($startup) {
  Remove-Item -Path (Join-Path $startup 'NetdiskBridgeHelper.vbs') -Force -ErrorAction SilentlyContinue
}
$desktop = [Environment]::GetFolderPath('Desktop')
Remove-Item -Path (Join-Path $desktop '网盘直下 - 打开 Chrome 扩展页.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item -Path (Join-Path $desktop '网盘直下 - 扩展文件夹.lnk') -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host '已停止助手并移除开机自启。'
Write-Host '请先在 Chrome 扩展页移除“网盘直下”，然后删除这个文件夹：'
Write-Host ('  ' + $appDir)
Write-Host ''
