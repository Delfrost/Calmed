$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$env:DATABASE_URL = 'postgresql://postgres:calmed-test-only@127.0.0.1:55439/calmed_homeopathy_test'
$env:HOMEOPATHY_DEMO_ENABLED = 'true'
$env:HOMEOPATHY_SPEECH_SECRET = 'synthetic-check-token-used-only-by-local-test'
$env:AUTH_URL = 'http://127.0.0.1:3000'
$env:NEXTAUTH_URL = $env:AUTH_URL
$env:AUTH_TRUST_HOST = 'true'
$env:ENABLE_CLINICAL_AI = 'false'
$env:AUTH_SECRET = (node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('hex'))")
$env:HF_HUB_OFFLINE = '1'
$env:HF_HUB_DISABLE_TELEMETRY = '1'

function Run-Checked([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw 'Demo setup command failed. Check the output above.' }
}
function Port-Open([int]$Port) {
    $client = [Net.Sockets.TcpClient]::new()
    try { $client.Connect('127.0.0.1', $Port); return $true }
    catch { return $false }
    finally { $client.Dispose() }
}

Run-Checked { docker desktop start --detach }
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
}
$container = docker ps -a --filter 'name=^calmed-homeopathy-check$' --format '{{.Names}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker is not ready.' }
if ($container) { Run-Checked { docker start calmed-homeopathy-check } }
else {
    Run-Checked { docker run --rm -d --name calmed-homeopathy-check -p 127.0.0.1:55439:5432 -e POSTGRES_PASSWORD=calmed-test-only -e POSTGRES_DB=calmed_homeopathy_test postgres:16-alpine }
}
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    docker exec calmed-homeopathy-check pg_isready -U postgres -d calmed_homeopathy_test | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
}
Run-Checked { node node_modules/prisma/build/index.js migrate deploy }
Run-Checked { node node_modules/tsx/dist/cli.mjs scripts/seed-homeopathy.ts }

New-Item -ItemType Directory -Force test-output | Out-Null
if (!(Port-Open 3000)) {
    Run-Checked { npm run build }
    Start-Process (Get-Command node).Source -ArgumentList @('node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1') -WindowStyle Hidden -RedirectStandardOutput 'test-output/demo-web.log' -RedirectStandardError 'test-output/demo-web-errors.log'
}
if (!(Port-Open 8000)) {
    Start-Process '.venv-homeopathy/Scripts/python.exe' -ArgumentList @('scripts/homeopathy-speech.py', '--pcm-input', '--diarization', '--diarization-backend', 'sortformer', '--sortformer-max-speakers', '2', '--asr-coalesce-min-s', '1') -WindowStyle Hidden -RedirectStandardOutput 'test-output/demo-speech.log' -RedirectStandardError 'test-output/demo-speech-errors.log'
}
for ($attempt = 0; $attempt -lt 120; $attempt++) {
    if ((Port-Open 3000) -and (Port-Open 8000)) {
        Write-Output 'Demo ready at http://127.0.0.1:3000/login'
        exit 0
    }
    Start-Sleep -Seconds 1
}
throw 'A demo service did not start. Read test-output/demo-web-errors.log and demo-speech-errors.log.'
