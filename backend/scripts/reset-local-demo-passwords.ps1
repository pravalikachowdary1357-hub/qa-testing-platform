# LOCAL ONLY: makes the local demo accounts use the same password as the login page's
# "Demo Credentials" buttons (ChangeMe123!). Run from the backend folder:
#   powershell -ExecutionPolicy Bypass -File scripts\reset-local-demo-passwords.ps1
$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
Set-Location $backend
$line = (Get-Content .env | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1)
if (-not $line) { throw 'DATABASE_URL not found in backend\.env' }
$url = ($line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
$verifyUrl = ($url -replace '/[^/?]+(\?.*)?$', '/testsphere_verify$1')
if ($verifyUrl -notmatch '@(localhost|127\.0\.0\.1)[:/]') { throw 'Database is not local. Stopping for safety.' }
$env:DATABASE_URL = $verifyUrl
& node scripts/reset-local-demo-passwords.cjs
