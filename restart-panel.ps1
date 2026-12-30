# 重启协作房间面板：彻底杀掉旧实例（外壳 + node 服务 + 端口占用者），再启动一个
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

$pids = Get-NetTCPConnection -LocalPort 47812 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
foreach ($id in $pids) { if ($id -and $id -ne 0) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue } }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'server.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-Process -Name "neutralino-win_x64" -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 5

$lock = Join-Path $root 'room\notify.pid'
if (Test-Path $lock) { Remove-Item $lock -Force }

$p2 = Join-Path $root 'panel'
$vbs = Get-ChildItem -Path $p2 -Filter *.vbs | Select-Object -First 1
Start-Process -FilePath $vbs.FullName -WorkingDirectory $p2
Start-Sleep -Seconds 12

$port = (Get-NetTCPConnection -LocalPort 47812 -State Listen -ErrorAction SilentlyContinue | Measure-Object).Count
$srv = (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'server.mjs' } | Measure-Object).Count
Write-Host ("端口监听=" + $port + " 服务进程=" + $srv + "（正常应为 1/1）")
Read-Host "按回车退出"