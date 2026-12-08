# STEP 4 of the Workflow 2 rollout: create the two live secrets and store them in Vercel (production, backend project).
#   TESTSPHERE_VAULT_KEYS  - encrypts saved credentials (a NEW key, made here; never the local test key)
#   WORKER_SERVICE_TOKEN   - the password the worker uses to talk to the live API (a NEW random value)
# The values are made on this computer and sent straight to Vercel. They are NOT printed.
# A copy is saved in your user folder (outside OneDrive) because the worker needs the same token later:
#   C:\Users\<you>\.testsphere\live-secrets.txt
#
# Nothing here turns Workflow 2 on. That is Step 6.
# Run from the backend folder:
#   powershell -ExecutionPolicy Bypass -File scripts\set-live-secrets.ps1

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
Set-Location $backend

if (-not (Test-Path (Join-Path $backend '.vercel\project.json'))) { throw 'This folder is not linked to a Vercel project. Run: vercel link --yes --project testsphere-backend' }

Write-Host 'Checking Vercel...' -ForegroundColor Cyan
$ErrorActionPreference = 'Continue'   # Vercel prints its version on stderr; that is not an error
& vercel whoami 2>&1 | ForEach-Object { "$_" } | Out-Host
$ErrorActionPreference = 'Stop'
Write-Host ''
Write-Host 'This will add TWO production settings to the Vercel project linked to this folder (should be the live backend under qmics2).' -ForegroundColor Yellow
Write-Host 'It does NOT turn Workflow 2 on and does NOT redeploy anything.'
$ok = Read-Host 'Type YES (or yes) to continue, anything else cancels'
if ($ok -ne 'YES') { Write-Host 'Cancelled. Nothing was changed.'; exit 0 }

function New-RandomBytes($n) {
  $b = New-Object byte[] $n
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($b); $rng.Dispose()
  return $b
}

$vaultKey = 'live1:' + [Convert]::ToBase64String((New-RandomBytes 32))
$workerToken = ([BitConverter]::ToString((New-RandomBytes 32))).Replace('-', '').ToLower()   # 64 hex characters

# Save a private copy outside OneDrive first, so the values can never be lost after they are sent.
$dir = Join-Path $env:USERPROFILE '.testsphere'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$secretFile = Join-Path $dir 'live-secrets.txt'
if (Test-Path $secretFile) { throw "$secretFile already exists, so secrets were already made. Stopping so nothing is overwritten." }
Set-Content -Path $secretFile -Value @("TESTSPHERE_VAULT_KEYS=$vaultKey", "WORKER_SERVICE_TOKEN=$workerToken") -Encoding ASCII
Write-Host "Saved a private copy in $secretFile" -ForegroundColor Green

function Add-VercelEnv($name, $value) {
  $ErrorActionPreference = 'Continue'
  $value | & vercel env add $name production --sensitive 2>&1 | ForEach-Object { "$_" } | Out-Host
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($code -ne 0) { throw "Could not add $name to Vercel. Send me this window (it contains no secret values)." }
}

Add-VercelEnv 'TESTSPHERE_VAULT_KEYS' $vaultKey
Add-VercelEnv 'WORKER_SERVICE_TOKEN' $workerToken

Write-Host ''
Write-Host 'Done. Both settings are in Vercel (production). They take effect at the next deploy.' -ForegroundColor Green
Write-Host 'Keep the file above. Do not put it in OneDrive, email or chat.'
