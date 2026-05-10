# Start all SDLC Assistant services in separate terminal windows
#
# Order matters:
#   1. Qdrant   (vector store - backend depends on this)
#   2. Backend  (FastAPI - frontend depends on this)
#   3. Frontend (Vite dev server)
#
# Prerequisites: Docker Desktop must already be running

$root = Split-Path $PSScriptRoot -Parent

Write-Host ""
Write-Host "SDLC AI Assistant - starting all services" -ForegroundColor Magenta
Write-Host "==========================================" -ForegroundColor Magenta
Write-Host ""
Write-Host "Make sure Docker Desktop is running before proceeding." -ForegroundColor Yellow
Write-Host ""

# 1. Qdrant
Write-Host "[1/3] Launching Qdrant..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-File", "$PSScriptRoot\start_qdrant.ps1"
Start-Sleep -Seconds 3

# 2. Backend
Write-Host "[2/3] Launching FastAPI backend..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-File", "$PSScriptRoot\start_backend.ps1"
Start-Sleep -Seconds 2

# 3. Frontend
Write-Host "[3/3] Launching frontend..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-File", "$PSScriptRoot\start_frontend.ps1"

Write-Host ""
Write-Host "All services launched. URLs:" -ForegroundColor Green
Write-Host "  Frontend : http://localhost:5173" -ForegroundColor White
Write-Host "  Swagger  : http://localhost:8000/docs" -ForegroundColor White
Write-Host "  API      : http://localhost:8000" -ForegroundColor White
Write-Host "  Qdrant   : http://localhost:6333/dashboard" -ForegroundColor White
Write-Host ""
