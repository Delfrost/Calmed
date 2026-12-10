param([switch]$Restart)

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
$env:HF_HUB_OFFLINE = '0'
$env:HF_HUB_DISABLE_TELEMETRY = '1'
$env:HOMEOPATHY_SPEAKER_MODEL = Join-Path (Get-Location) 'test-output/models/wespeaker_en_voxceleb_resnet34_LM.onnx'

New-Item -ItemType Directory -Force test-output/models | Out-Null
if (!(Test-Path -LiteralPath $env:HOMEOPATHY_SPEAKER_MODEL)) {
    Invoke-WebRequest -Uri 'https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/7829dca2f727a909e19d85983779c16db91a8f98/wespeaker_en_voxceleb_resnet34_LM.onnx' -OutFile $env:HOMEOPATHY_SPEAKER_MODEL
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $env:HOMEOPATHY_SPEAKER_MODEL).Hash -ne 'CE2C5DB3FB2C438F1D58DE35577C951BC27EA0D41EF74968DE4A480A1A59E39B') {
    throw 'The speaker model checksum is incorrect. Remove that model file and rerun setup.'
}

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

# Warm the pinned live model before switching the service to offline mode.
$warmSpeechCode = @'
from huggingface_hub import snapshot_download
from huggingface_hub.errors import LocalEntryNotFoundError
import json
paths = {}
for name, repo, revision in [
    ("live", "MSpider3/whisper-hindi2hinglish-swift-ct2", "484362f23d657c07c2762ce1c52d7b4a7ab49d25"),
    ("recovery", "mydubber-org/whisper-large-v3-turbo-ct2-int8", "f255422cd82f7154f27691cfb8de76bdefab2ea5"),
]:
    options = dict(repo_id=repo, revision=revision, allow_patterns=["*.json", "*.txt", "model.bin"])
    try:
        paths[name] = snapshot_download(**options, local_files_only=True)
    except LocalEntryNotFoundError:
        paths[name] = snapshot_download(**options)
print(json.dumps(paths))
'@
$warmedSpeech = Run-Checked { & '.venv-homeopathy/Scripts/python.exe' -c $warmSpeechCode }
$env:HOMEOPATHY_RECOVERY_MODEL = ($warmedSpeech | ConvertFrom-Json).recovery
$env:HF_HUB_OFFLINE = '1'

if ($Restart) {
    foreach ($port in @(3000, 8000)) {
        $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
        if (!$listener) { continue }
        $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
        if ($port -eq 3000) {
            $login = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/login' -UseBasicParsing
            if ($processInfo.CommandLine -notmatch 'next' -or $login.Content -notmatch 'Jeevandeep Foundation') {
                throw 'Port 3000 belongs to another app. Close that app before restarting the demo.'
            }
        } elseif ($processInfo.CommandLine -notmatch 'homeopathy-speech.py') {
            throw 'Port 8000 belongs to another app. Close that app before restarting the demo.'
        }
        Stop-Process -Id $listener.OwningProcess
    }
}

$modelDirectoryName = 'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25'
$env:HOMEOPATHY_FINAL_MODEL = Join-Path (Get-Location) "test-output/models/$modelDirectoryName"
if (!(Test-Path -LiteralPath (Join-Path $env:HOMEOPATHY_FINAL_MODEL 'decoder.int8.onnx'))) {
    $archiveFile = Join-Path (Get-Location) 'test-output/models/sherpa-qwen3-asr-int8.tar.bz2'
    if (!(Test-Path -LiteralPath $archiveFile)) {
        Invoke-WebRequest -Uri "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$modelDirectoryName.tar.bz2" -OutFile $archiveFile
    }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archiveFile).Hash -ne '393F8A14E2F5FB96746AAAB342997A40641001FBD5BF9592A080A8329178EE96') {
        throw 'The Qwen model archive checksum is incorrect. Remove that archive and rerun setup.'
    }
    Run-Checked { tar -xjf $archiveFile -C test-output/models "$modelDirectoryName/conv_frontend.onnx" "$modelDirectoryName/encoder.int8.onnx" "$modelDirectoryName/decoder.int8.onnx" "$modelDirectoryName/tokenizer" }
}
foreach ($entry in @(
    @('conv_frontend.onnx', 'D22DC4423E0940E49884E903D2EA2F7E5567C14FC1AED97E4E26D6B8F208EF9E'),
    @('encoder.int8.onnx', '60748D3E6744A57C9C91E1B17424A6C2990567E8ADCEB0783940C03ED98FA9D9'),
    @('decoder.int8.onnx', '4F6885BE5959AE26AF3089D38EE7972C5FAFBEEB1CF8D5E76EAB6D8B61CA5771')
)) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $env:HOMEOPATHY_FINAL_MODEL $entry[0])).Hash -ne $entry[1]) {
        throw "The Qwen model file $($entry[0]) failed its checksum."
    }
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
    Start-Process '.venv-homeopathy/Scripts/python.exe' -ArgumentList @('scripts/homeopathy-speech.py', '--pcm-input', '--asr-coalesce-min-s', '2') -WindowStyle Hidden -RedirectStandardOutput 'test-output/demo-speech.log' -RedirectStandardError 'test-output/demo-speech-errors.log'
}
for ($attempt = 0; $attempt -lt 120; $attempt++) {
    if ((Port-Open 3000) -and (Port-Open 8000)) {
        Write-Output 'Demo ready at http://127.0.0.1:3000/login'
        exit 0
    }
    Start-Sleep -Seconds 1
}
throw 'A demo service did not start. Read test-output/demo-web-errors.log and demo-speech-errors.log.'
