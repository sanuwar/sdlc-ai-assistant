# Start FastAPI backend (Swagger UI at http://localhost:8000/docs)

Set-Location $PSScriptRoot\..

if (Test-Path ".venv\Scripts\Activate.ps1") {
    & .venv\Scripts\Activate.ps1
} else {
    Write-Host "No .venv found -- using system Python" -ForegroundColor Yellow
}

Write-Host "Starting FastAPI backend..." -ForegroundColor Cyan
Write-Host "Swagger UI : http://localhost:8000/docs" -ForegroundColor Green
Write-Host "API base   : http://localhost:8000" -ForegroundColor Green

uvicorn api.main:app --reload --host 0.0.0.0 --port 8000
