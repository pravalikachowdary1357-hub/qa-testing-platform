# STEP 2 of the Workflow 2 rollout: add the new tables/columns to the LIVE Neon database.
# Safe by design:
#   * It first only LOOKS: it shows which database it will use (password hidden) and which migrations are pending.
#   * It changes nothing until you type APPLY.
#   * The migrations only ADD things (tables, columns, a job type). Nothing is removed.
#   * Your backup branch in Neon is the way back.
#
# Run from the backend folder:
#   powershell -ExecutionPolicy Bypass -File scripts\apply-live-migrations.ps1

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
Set-Location $backend

$file = Join-Path $backend '.env.live'


function Get-EnvValue($name) {
  if (-not (Test-Path $file)) { return $null }
  $line = Get-Content $file | Where-Object { $_ -match "^\s*$name\s*=" } | Select-Object -First 1
  if (-not $line) { return $null }
  return (($line -replace "^\s*$name\s*=\s*", '').Trim().Trim('"').Trim("'"))
}

# Migrations need the direct (non-pooled) connection. Look through the likely settings; report each one
# (never its value), and use the first that is a real database address.
$pattern = '^postgres(ql)?://[^@]+@([^/:?]+)(:\d+)?/([^?]+)'
$url = $null
foreach ($name in @('DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL', 'POSTGRES_URL')) {
  $v = Get-EnvValue $name
  if (-not $v) { Write-Host "  $name : empty or missing in .env.live"; continue }
  if ($v -notmatch $pattern) { Write-Host "  $name : present but not a database address"; continue }
  Write-Host "  $name : usable"
  if (-not $url) { $url = $v }
}
if (-not $url) {
  Write-Host ''
  Write-Host 'No usable database address in .env.live (Vercel leaves protected values empty in downloaded files).' -ForegroundColor Yellow
  Write-Host 'Get it from Neon: open the LIVE project, click Connect, switch OFF "Connection pooling", copy the address that starts with postgresql://'
  $secure = Read-Host 'Paste it here (it will not be shown, and is not saved anywhere)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $url = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  $url = $url.Trim().Trim('"').Trim("'")
  if ($url -notmatch $pattern) { throw 'That is not a database address (it should start with postgresql://). Stopping.' }
}
$null = $url -match $pattern
$dbHost = $Matches[2]; $dbName = $Matches[4]
if ($dbHost -match '^(localhost|127\.0\.0\.1)$') { throw 'This is a local database, not the live one. Stopping.' }

Write-Host ''
Write-Host 'LIVE database that will be used:' -ForegroundColor Yellow
Write-Host "   host:     $dbHost"
Write-Host "   database: $dbName"
Write-Host '   (password hidden)'
Write-Host ''
Write-Host 'Compare the host with your Neon project (Connect button). Do not continue if it is not the one you expect.'
Write-Host ''

$env:DATABASE_URL = $url

function Run-Prisma($args2) {
  $ErrorActionPreference = 'Continue'   # Prisma prints progress on stderr; that is not an error
  & npx.cmd prisma @args2 2>&1 | ForEach-Object { "$_" } | Out-Host
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  return $code
}

Write-Host '--- Looking only (nothing is changed yet) ---' -ForegroundColor Cyan
$statusCode = Run-Prisma @('migrate', 'status')
Write-Host ''
if ($statusCode -eq 0) {
  Write-Host 'The live database is already up to date. Nothing to apply.' -ForegroundColor Green
  exit 0
}
Write-Host 'Pending migrations are listed above (or a problem is shown).'
Write-Host 'If you see "P3005" or "database schema is not empty", or anything other than a list of pending migrations, type anything else to cancel and send me this window.'
Write-Host ''
$answer = Read-Host 'Type APPLY (capital letters) to add the pending migrations to the LIVE database, anything else cancels'
if ($answer -cne 'APPLY') { Write-Host 'Cancelled. Nothing was changed.'; exit 0 }

Write-Host ''
Write-Host '--- Applying ---' -ForegroundColor Cyan
$deployCode = Run-Prisma @('migrate', 'deploy')
if ($deployCode -ne 0) { Write-Host 'migrate deploy reported a problem. Send me this window.' -ForegroundColor Red; exit 1 }
Write-Host ''
Write-Host '--- Checking afterwards ---' -ForegroundColor Cyan
$after = Run-Prisma @('migrate', 'status')
if ($after -eq 0) { Write-Host 'Done. The live database is up to date.' -ForegroundColor Green } else { Write-Host 'Something is still pending. Send me this window.' -ForegroundColor Red }
