# PrimeSeat FastAPI Telemetry & PyTorch Inference Launcher
# Usage: .\scripts\start_fastapi.ps1 [-Port 8000]

param (
    [int]$Port = 8000,
    [string]$BindHost = "127.0.0.1"
)

$ErrorActionPreference = "Stop"

$ApiRoot = Join-Path $PSScriptRoot "..\apps\api"
$VenvPython = Join-Path $ApiRoot ".venv\Scripts\python.exe"
$SrcPath = Join-Path $ApiRoot "src"

if (-not (Test-Path $VenvPython)) {
    Write-Error "Virtual environment not found at $VenvPython. Run python -m venv apps/api/.venv and install requirements."
    exit 1
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  PRIMESEAT FASTAPI BACKEND + PYTORCH INFERENCE SERVER    " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Swagger Docs: http://${BindHost}:${Port}/docs" -ForegroundColor Green
Write-Host "Health Check: http://${BindHost}:${Port}/health" -ForegroundColor Gray
Write-Host "Press Ctrl+C to stop cleanly." -ForegroundColor DarkGray
Write-Host ""

$env:PYTHONPATH = $SrcPath
& $VenvPython -m uvicorn api.main:app --app-dir $SrcPath --host $BindHost --port $Port --reload
