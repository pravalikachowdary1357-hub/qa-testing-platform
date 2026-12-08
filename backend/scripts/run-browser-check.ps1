# Browser check (LOCAL ONLY, throw-away database testsphere_verify).
# Starts the API, the worker and the website, then waits so the pages can be checked.
# Press Enter in this window when finished: everything is stopped.
#
# Run from the backend folder:
#   powershell -ExecutionPolicy Bypass -File scripts\run-browser-check.ps1

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path (Split-Path -Parent $backend) 'frontend'
Set-Location $backend

# --- database: your .env URL, pointed at the throw-away verify database -------------------------
$line = (Get-Content .env | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1)
if (-not $line) { throw 'DATABASE_URL not found in backend\.env' }
$url = ($line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
$verifyUrl = ($url -replace '/[^/?]+(\?.*)?$', '/testsphere_verify$1')
if ($verifyUrl -notmatch '@(localhost|127\.0\.0\.1)[:/]') { throw 'Database is not local. Stopping for safety.' }
if ($verifyUrl -notmatch '/testsphere_verify') { throw 'Not the verify database. Stopping for safety.' }
if (-not (Test-Path (Join-Path $frontend 'package.json'))) { throw "Frontend folder not found: $frontend" }
$env:DATABASE_URL = $verifyUrl

# --- settings (local only) -------------------------------------------------------------------------
$env:WORKER_SERVICE_TOKEN = 'testsphere-local-worker-token-0123456789abcdef'
$env:ALLOW_PRIVATE_TEST_TARGETS = 'true'
$env:DB_TEST_VERIFYLOCAL_URL = $verifyUrl
$env:WORKFLOW2_ENABLED = 'true'   # Workflow 2 API routes are closed (404) unless this is set
$env:TESTSPHERE_VAULT_KEYS = 'local1:AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA='   # throw-away LOCAL test key only
$env:WORKER_GATEWAY_URL = 'http://127.0.0.1:3000'
Remove-Item Env:PORT -ErrorAction SilentlyContinue

foreach ($port in 3000, 5173) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}
Start-Sleep -Seconds 2

$logDir = Join-Path $backend 'verify-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$apiProc = $null; $workerProc = $null; $webProc = $null

function Stop-Tree($p) {
  if ($p -and -not $p.HasExited) { & taskkill /PID $p.Id /T /F | Out-Null }
}
function Wait-Url($u, $tries) {
  for ($i = 0; $i -lt $tries; $i++) {
    Start-Sleep -Seconds 2
    try { $r = Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { return $true } } catch { }
  }
  return $false
}

try {
  Write-Host '1/3  Building and starting the API (about 60 seconds)...'
  # No watch mode: OneDrive file-change events made the watcher crash and stop the API.
  $ErrorActionPreference = 'Continue'
  & cmd.exe /c "npm run build:nomigrate > ""$(Join-Path $logDir 'b-build.log')"" 2>&1"
  $buildCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($buildCode -ne 0) { throw "The build failed. See $logDir\b-build.log" }
  $mainJs = @('dist/src/main.js', 'dist/main.js') | Where-Object { Test-Path (Join-Path $backend $_) } | Select-Object -First 1
  if (-not $mainJs) { throw 'Built API file not found in dist.' }
  $apiProc = Start-Process -FilePath 'node.exe' -ArgumentList $mainJs -WorkingDirectory $backend `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'b-api.log') -RedirectStandardError (Join-Path $logDir 'b-api.err.log')
  if (-not (Wait-Url 'http://127.0.0.1:3000/' 90)) { throw "The API did not start. See $logDir\b-api.log" }
  Write-Host '     API is up.'

  Write-Host '2/3  Starting the worker...'
  $workerProc = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'start:worker' -WorkingDirectory $backend `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'b-worker.log') -RedirectStandardError (Join-Path $logDir 'b-worker.err.log')
  Start-Sleep -Seconds 6
  if ($workerProc.HasExited) { throw "The worker stopped at start. See $logDir\b-worker.log" }
  Write-Host '     Worker is running.'

  Write-Host '3/3  Starting the website...'
  $env:VITE_API_BASE_URL = '/api'
  $env:VITE_WORKFLOW2_ENABLED = 'true'   # Workflow 2 pages are off unless this is set
  $webProc = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'dev', '--', '--config', 'vite.verify.config.ts', '--host', '127.0.0.1', '--port', '5173', '--strictPort' `
    -WorkingDirectory $frontend -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'b-web.log') -RedirectStandardError (Join-Path $logDir 'b-web.err.log')
  if (-not (Wait-Url 'http://127.0.0.1:5173/' 45)) { throw "The website did not start. See $logDir\b-web.log" }
  Write-Host '     Website is up.'

  Write-Host ''
  Write-Host '=============================================================='
  Write-Host ' READY.  Website: http://localhost:5173'
  Write-Host ' Test login: qa.manager@testsphere.local  /  ChangeMe123!'
  Write-Host ' Tell Claude "ready" now. Do NOT close this window.'
  Write-Host ' When Claude says the check is finished, press Enter here.'
  Write-Host '=============================================================='
  [void](Read-Host)
}
finally {
  Write-Host 'Stopping the website, worker and API...'
  Stop-Tree $webProc
  Stop-Tree $workerProc
  Stop-Tree $apiProc
  foreach ($port in 3000, 5173) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
      ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  }
}
