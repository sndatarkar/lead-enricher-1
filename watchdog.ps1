# Watchdog: keep the Leader-One server alive. The app carries on with interrupted searches itself.
# Stop it by creating a file named  watchdog.stop  in this folder (or closing the window).

Set-Location -Path $PSScriptRoot
$port = 5178
$base = "http://localhost:$port"

function Server-Up {
  try { Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Out-Null; return $true }
  catch { return $false }
}

Write-Host "[watchdog] watching $base - create 'watchdog.stop' to end"
while (-not (Test-Path "watchdog.stop")) {
  if (-not (Server-Up)) {
    Write-Host "[watchdog] $(Get-Date -Format HH:mm:ss) server down - restarting"
    $ids = docker ps -q --filter "name=gmaps-"
    if ($ids) { foreach ($c in $ids) { docker kill $c | Out-Null } }
    Start-Process -FilePath "node" -ArgumentList "server.mjs" -RedirectStandardOutput "server-night.log" -RedirectStandardError "server-night.err" -WindowStyle Hidden
  }
  Start-Sleep -Seconds 30
}
Remove-Item "watchdog.stop" -ErrorAction SilentlyContinue
Write-Host "[watchdog] stopped"
