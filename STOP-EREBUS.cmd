@echo off
REM Stops the node.exe process running EREBUS (index.js) and triggers a clean shutdown.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$n = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'index\.js' -and $_.CommandLine -notmatch '--test' }; if (-not $n) { Write-Host 'EREBUS is not running.'; exit 0 }; foreach ($p in $n) { Stop-Process -Id $p.ProcessId; Write-Host ('Sent stop to EREBUS (PID ' + $p.ProcessId + ').') }"
echo Done. Press any key to close.
pause >nul
