$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$node = 'C:\Users\hraak\AppData\Local\ms-playwright-go\1.57.0\node.exe'
& $node --env-file-if-exists=.env live-server.js
