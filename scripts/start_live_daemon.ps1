# scripts/start_live_daemon.ps1
# Starts the PrimeSeat Autonomous Real-Time AMC Seat Scraping Daemon
param (
    [int]$Interval = 0,
    [string]$RedisUrl = "",
    [string]$RedisToken = "",
    [string]$Topic = ""
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$PythonExe = Join-Path $RepoRoot "apps\api\.venv\Scripts\python.exe"
$EnvLocalPath = Join-Path $RepoRoot "apps\web\.env.local"

if (-not (Test-Path $PythonExe)) {
    Write-Error "Python venv not found at $PythonExe. Please initialize the apps/api venv."
    exit 1
}

$DisplayTopic = $Topic
if ([string]::IsNullOrWhiteSpace($DisplayTopic)) {
    $DisplayTopic = $env:NTFY_TOPIC
}
if ([string]::IsNullOrWhiteSpace($DisplayTopic) -and (Test-Path $EnvLocalPath)) {
    $Match = Select-String -Path $EnvLocalPath -Pattern "^NTFY_TOPIC=(.+)$" | Select-Object -First 1
    if ($Match) {
        $DisplayTopic = $Match.Matches[0].Groups[1].Value.Trim().Trim("'`"")
    }
}
if ([string]::IsNullOrWhiteSpace($DisplayTopic)) {
    $DisplayTopic = "prime-seat-alerts"
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "⚡ STARTING PRIMESEAT LIVE AMC SEAT SCRAPER DAEMON" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Target: Active Redis Alerts Only (Adaptive Anti-429 Pacing)" -ForegroundColor Gray
$IntervalText = if ($Interval -gt 0) { "$Interval seconds" } else { "Adaptive (90s-300s daytime / 600s overnight)" }
Write-Host "Poll Interval: $IntervalText" -ForegroundColor Gray
Write-Host "Mobile Alert Channel: https://ntfy.sh/$DisplayTopic" -ForegroundColor Yellow
Write-Host "Press Ctrl+C at any time to stop the daemon.`n" -ForegroundColor DarkGray

$DaemonScript = Join-Path $RepoRoot "apps\api\src\scraper\live_redis_daemon.py"
$DaemonArgs = @($DaemonScript)
if (-not [string]::IsNullOrWhiteSpace($Topic)) {
    $DaemonArgs += @("--topic", $Topic)
}
if ($Interval -gt 0) {
    $DaemonArgs += @("--interval", $Interval)
}
if (-not [string]::IsNullOrWhiteSpace($RedisUrl)) {
    $DaemonArgs += @("--redis-url", $RedisUrl)
}
if (-not [string]::IsNullOrWhiteSpace($RedisToken)) {
    $DaemonArgs += @("--redis-token", $RedisToken)
}

& $PythonExe @DaemonArgs
