$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
    $nodePath = $nodeCmd.Source
} elseif (Test-Path "C:\Program Files\nodejs\node.exe") {
    $nodePath = "C:\Program Files\nodejs\node.exe"
} elseif (Test-Path "C:\Users\hraak\AppData\Local\ms-playwright-go\1.57.0\node.exe") {
    $nodePath = "C:\Users\hraak\AppData\Local\ms-playwright-go\1.57.0\node.exe"
} else {
    Write-Error "Node.js executable not found. Please install Node.js."
    exit 1
}

Write-Host "Starting College Event Organisation (Prelims) on http://127.0.0.1:4050 ..." -ForegroundColor Cyan
Start-Process "http://127.0.0.1:4050"
& $nodePath --env-file-if-exists=.env (Join-Path $PSScriptRoot "live-server.js")
