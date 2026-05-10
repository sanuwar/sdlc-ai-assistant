# Start Qdrant vector store
# Requires Docker Desktop to be running first

$container = "qdrant"

$exists = docker ps -a --format "{{.Names}}" | Where-Object { $_ -eq $container }

if ($exists) {
    Write-Host "Starting existing Qdrant container..." -ForegroundColor Cyan
    docker start $container
} else {
    Write-Host "Creating and starting new Qdrant container..." -ForegroundColor Cyan
    docker run -d --name $container `
        -p 6333:6333 `
        -p 6334:6334 `
        -v qdrant_storage:/qdrant/storage `
        qdrant/qdrant
}

Write-Host "Qdrant running at  : http://localhost:6333" -ForegroundColor Green
Write-Host "Qdrant dashboard   : http://localhost:6333/dashboard" -ForegroundColor Green
