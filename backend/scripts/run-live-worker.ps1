# Runs the TestSphere worker on THIS computer, connected to the LIVE site.
# The worker is the program that actually runs the tests. Keep this window open while you test.
# Stop it any time with Ctrl+C.
#
# Run from the backend folder:
#   powershell -ExecutionPolicy Bypass -File scripts\run-live-worker.ps1
# Add browser checks (needs Playwright installed, see PRODUCTION-ROLLOUT-CHECKLIST.md):
#   powershell -ExecutionPolicy Bypass -File scripts\run-live-worker.ps1 -Browser

param([switch]$Browser)

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
Set-Location $backend

$secretFile = Join-Path $env:USERPROFILE '.testsphere\live-secrets.txt'
if (-not (Test-Path $secretFile)) { throw "Secrets file not found: $secretFile" }
$tokenLine = Get-Content $secretFile | Where-Object { $_ -match '^\s*WORKER_SERVICE_TOKEN=' } | Select-Object -First 1
if (-not $tokenLine) { throw 'WORKER_SERVICE_TOKEN not found in the secrets file.' }
$token = ($tokenLine -replace '^\s*WORKER_SERVICE_TOKEN=', '').Trim()

$env:WORKER_SERVICE_TOKEN = $token
$env:WORKER_GATEWAY_URL = 'https://backend-nu-peach-99.vercel.app'
$env:WORKER_ID = "live-worker-$($env:COMPUTERNAME)"
$env:WORKER_POLL_MS = '3000'   # gentle on the free hosting plan
$types = 'API_TEST,LOAD_TEST,DATABASE_TEST'
if ($Browser) { $types += ',BROWSER_TEST' }
$env:WORKER_JOB_TYPES = $types

Write-Host "Live worker starting. Site: $($env:WORKER_GATEWAY_URL)"
Write-Host "Job types: $types"
Write-Host 'The token is not shown. Press Ctrl+C to stop.'
npm.cmd run start:worker
