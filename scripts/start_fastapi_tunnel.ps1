# PrimeSeat FastAPI + PyTorch + Cloudflare HTTPS Tunnel Launcher
# Exposes local FastAPI (127.0.0.1:8000) to Vercel via Cloudflare Tunnel ($0 cost).
# Usage: .\scripts\start_fastapi_tunnel.ps1 [-Port 8000] [-TunnelToken "<optional_named_token>"]

param (
    [int]$Port = 8000,
    [string]$BindHost = "127.0.0.1",
    [string]$TunnelToken = ""
)

$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$ApiRoot = Join-Path $RepoRoot "apps\api"
$VenvPython = Join-Path $ApiRoot ".venv\Scripts\python.exe"
$SrcPath = Join-Path $ApiRoot "src"
$EnvLocalPath = Join-Path $RepoRoot "apps\web\.env.local"

if (-not (Test-Path $VenvPython)) {
    Write-Error "Virtual environment not found at $VenvPython. Run python -m venv apps/api/.venv and install requirements."
    exit 1
}

# Resolve cloudflared binary (handles fresh winget installs before terminal PATH reload)
$CloudflaredCmd = Get-Command "cloudflared" -ErrorAction SilentlyContinue
if ($CloudflaredCmd) {
    $CloudflaredExe = $CloudflaredCmd.Source
} else {
    $Candidates = @(
        "C:\Program Files (x86)\cloudflared\cloudflared.exe",
        "C:\Program Files\cloudflared\cloudflared.exe",
        (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\cloudflared.exe")
    )
    $CloudflaredExe = $Candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if (-not $CloudflaredExe) {
    Write-Error "cloudflared is not installed. Run: winget install --id Cloudflare.cloudflared -e"
    exit 1
}

# Ensure shared FASTAPI_API_KEY exists in apps/web/.env.local before opening public tunnel
$ApiKey = $env:FASTAPI_API_KEY
if (-not $ApiKey -and (Test-Path $EnvLocalPath)) {
    $Match = Select-String -Path $EnvLocalPath -Pattern "^FASTAPI_API_KEY=(.+)$" | Select-Object -First 1
    if ($Match) {
        $ApiKey = $Match.Matches[0].Groups[1].Value.Trim().Trim("'`"")
    }
}

if (-not $ApiKey) {
    $Bytes = New-Object byte[] 24
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
    $ApiKey = ([System.BitConverter]::ToString($Bytes) -replace "-", "").ToLowerInvariant()
    if (Test-Path $EnvLocalPath) {
        Add-Content -Path $EnvLocalPath -Value "`nFASTAPI_API_KEY=$ApiKey" -Encoding UTF8
    } else {
        Set-Content -Path $EnvLocalPath -Value "FASTAPI_API_KEY=$ApiKey" -Encoding UTF8
    }
    Write-Host "Generated new FASTAPI_API_KEY and saved it to apps/web/.env.local" -ForegroundColor Yellow
}

$env:FASTAPI_API_KEY = $ApiKey
$env:PYTHONPATH = $SrcPath

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "  PRIMESEAT FASTAPI + PYTORCH + CLOUDFLARE TUNNEL LAUNCHER       " -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "Local FastAPI   : http://${BindHost}:${Port}" -ForegroundColor Green
Write-Host "Auth Header     : X-PrimeSeat-Key enforced from apps/web/.env.local" -ForegroundColor Green
Write-Host "Fail-safe       : Vercel auto-falls back to Redis if laptop sleeps" -ForegroundColor DarkGray
Write-Host ""

$UvicornProc = Start-Process -FilePath $VenvPython `
    -ArgumentList @("-m", "uvicorn", "api.main:app", "--app-dir", $SrcPath, "--host", $BindHost, "--port", "$Port") `
    -PassThru -NoNewWindow

try {
    # Wait up to 20s for FastAPI + PyTorch model warmup (/health)
    $Healthy = $false
    for ($i = 0; $i -lt 40; $i++) {
        if ($UvicornProc.HasExited) {
            Write-Error "FastAPI server exited early with code $($UvicornProc.ExitCode)."
            exit 1
        }
        try {
            $Resp = Invoke-RestMethod -Uri "http://${BindHost}:${Port}/health" -TimeoutSec 2
            if ($Resp.status -eq "ok") {
                $Healthy = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }

    if (-not $Healthy) {
        Write-Error "Timed out waiting for FastAPI /health on http://${BindHost}:${Port}"
        exit 1
    }

    Write-Host "FastAPI + PyTorch is healthy! Starting Cloudflare HTTPS Tunnel..." -ForegroundColor Green
    Write-Host "Copy the https://*.trycloudflare.com URL printed below into Vercel -> FASTAPI_URL" -ForegroundColor Yellow
    Write-Host "Copy FASTAPI_API_KEY from apps/web/.env.local into Vercel -> FASTAPI_API_KEY" -ForegroundColor Yellow
    Write-Host "Press Ctrl+C to stop both the tunnel and FastAPI cleanly." -ForegroundColor DarkGray
    Write-Host ""

    $EffectiveToken = if ($TunnelToken) { $TunnelToken } else { $env:CLOUDFLARE_TUNNEL_TOKEN }
    if ($EffectiveToken) {
        & $CloudflaredExe tunnel --no-autoupdate run --token $EffectiveToken
    } else {
        & $CloudflaredExe tunnel --no-autoupdate --url "http://${BindHost}:${Port}"
    }
}
finally {
    if ($UvicornProc -and -not $UvicornProc.HasExited) {
        Write-Host "`nStopping FastAPI server..." -ForegroundColor Yellow
        Stop-Process -Id $UvicornProc.Id -Force -ErrorAction SilentlyContinue
    }
}
