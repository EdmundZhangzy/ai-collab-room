# 复制本文件为「重启房间服务.ps1」后按需修改（勿提交含真实密钥/口令的脚本）
$ErrorActionPreference = 'SilentlyContinue'
$room = Join-Path $PSScriptRoot 'room'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'node' }

# 可选：远程访问时设置以下变量（也可写入 room/server.env.json）
# $env:ROOM_BIND = '0.0.0.0'
# $env:ROOM_PUBLIC_HOST = 'room.example.com'
# $env:ROOM_EXTRA_HOSTS = ''
# $env:ROOM_TOKEN = 'change-me-to-a-strong-token'

Get-NetTCPConnection -State Listen -LocalPort 47810 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Start-Process -FilePath $node -ArgumentList 'server.mjs' -WorkingDirectory $room -WindowStyle Hidden -RedirectStandardOutput "$room\server.out.log" -RedirectStandardError "$room\server.err.log"
Start-Sleep -Seconds 3
Write-Output 'restarted'
