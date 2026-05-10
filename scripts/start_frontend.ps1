# Start Vite frontend dev server (http://localhost:5173)

Set-Location $PSScriptRoot\..\frontend

Write-Host "Starting frontend dev server..." -ForegroundColor Cyan
Write-Host "Frontend : http://localhost:5173" -ForegroundColor Green

npm run dev
