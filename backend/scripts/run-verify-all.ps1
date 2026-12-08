# One-command Phase 0/1 verification (LOCAL ONLY, throw-away database testsphere_verify).
# Starts the API and the worker in the background, runs scripts\verify-phase01.cjs,
# saves the result to verify-result.txt, then stops the API and the worker.
#
# Run from the backend folder:
#   powershell -ExecutionPolicy Bypass -File scripts\run-verify-all.ps1

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
Set-Location $backend

# --- database: your .env URL, pointed at the throw-away verify database -------------------------
$line = (Get-Content .env | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1)
if (-not $line) { throw 'DATABASE_URL not found in backend\.env' }
$url = ($line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
$verifyUrl = ($url -replace '/[^/?]+(\?.*)?$', '/testsphere_verify$1')
if ($verifyUrl -notmatch '@(localhost|127\.0\.0\.1)[:/]') { throw 'Database is not local. Stopping for safety.' }
if ($verifyUrl -notmatch '/testsphere_verify') { throw 'Not the verify database. Stopping for safety.' }
$env:DATABASE_URL = $verifyUrl
# Bring the throw-away verify database up to date (adds any new migration). Only ever the verify database: the checks above stop otherwise.
Write-Host 'Updating the verify database...'
$ErrorActionPreference = 'Continue'   # Prisma prints progress on stderr; that is not an error
& npx.cmd prisma migrate deploy 2>&1 | ForEach-Object { "$_" } | Out-Host
$migrateExit = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($migrateExit -ne 0) { throw 'Could not update the verify database (prisma migrate deploy failed).' }

# --- settings (local verification only; never use ALLOW_PRIVATE_TEST_TARGETS in production) -----
$env:WORKER_SERVICE_TOKEN = 'testsphere-local-worker-token-0123456789abcdef'
$env:ALLOW_PRIVATE_TEST_TARGETS = 'true'
$env:DB_TEST_VERIFYLOCAL_URL = $verifyUrl   # lets the DATABASE test checks reach the throw-away verify database
$env:AUTO_DEFECTS_FROM_EXECUTIONS = 'true'   # automatic Defect Reports from failed runs: ON for this check only (default is off)
$env:WORKER_JOB_TYPES = 'API_TEST,LOAD_TEST,DATABASE_TEST,BROWSER_TEST'   # browser checks ON for this worker (needs Playwright)
$env:WORKFLOW2_ENABLED = 'true'   # Workflow 2 API routes are closed (404) unless this is set
$env:TESTSPHERE_VAULT_KEYS = 'local1:AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA='   # throw-away LOCAL test key only
$env:WORKER_GATEWAY_URL = 'http://127.0.0.1:3000'
$env:VERIFY_ADMIN_EMAIL = 'qa.manager@testsphere.local'
$env:VERIFY_PASSWORD = 'ChangeMe123!'
Remove-Item Env:PORT -ErrorAction SilentlyContinue

# --- free port 3000 if an old API is still there --------------------------------------------------
Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2

$logDir = Join-Path $backend 'verify-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$apiProc = $null
$workerProc = $null

function Stop-Tree($p) {
  if ($p -and -not $p.HasExited) { & taskkill /PID $p.Id /T /F | Out-Null }
}

try {
  Write-Host '1/4  Starting the API (takes about 40 seconds)...'
  $apiProc = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'start:dev' -WorkingDirectory $backend `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'api.log') -RedirectStandardError (Join-Path $logDir 'api.err.log')

  $ready = $false
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    try {
      $r = Invoke-WebRequest 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 3
      if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch { }
    if ($apiProc.HasExited) { break }
  }
  if (-not $ready) { throw "The API did not start. See $logDir\api.log and api.err.log" }
  Write-Host '     API is up.'

  Write-Host '2/4  Starting the worker...'
  $workerProc = Start-Process -FilePath 'npm.cmd' -ArgumentList 'run', 'start:worker' -WorkingDirectory $backend `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'worker.log') -RedirectStandardError (Join-Path $logDir 'worker.err.log')
  Start-Sleep -Seconds 6
  if ($workerProc.HasExited) { throw "The worker stopped at start. See $logDir\worker.log and worker.err.log" }
  Write-Host '     Worker is running.'

  Write-Host '3/4  Running the verification (about 3 minutes)...'
  Write-Host ''
  $resultFile = Join-Path $backend 'verify-result.txt'
  $ErrorActionPreference = 'Continue'
  & node scripts/verify-phase01.cjs 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $resultFile
  Write-Host ''
  Write-Host ''
  & node scripts/workflow2-progress.cjs $resultFile 2>&1 | ForEach-Object { "$_" }
  Write-Host "4/4  Done. The result is also saved in: $resultFile"
}
finally {
  Write-Host 'Stopping the API and the worker...'
  Stop-Tree $workerProc
  Stop-Tree $apiProc
  Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}
