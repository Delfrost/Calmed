param([switch]$Verify, [ValidatePattern('^[a-zA-Z0-9_.-]+$')][string]$Container = 'jarvis-postgres', [ValidatePattern('^[a-zA-Z_][a-zA-Z0-9_]*$')][string]$Database = 'healthcare_saas')
$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$backupDirectory = [System.IO.Path]::GetFullPath((Join-Path $projectRoot 'backups'))
if (-not $backupDirectory.StartsWith($projectRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Backup directory must be inside this project.' }
New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
$suffix = [guid]::NewGuid().ToString('N')
$filename = 'calmed-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '-' + $suffix.Substring(0, 8) + '.dump'
$archivePath = Join-Path $backupDirectory $filename
$containerPath = '/tmp/' + $filename
$temporaryDatabase = 'calmed_restorecheck_' + $suffix
$countQuery = 'SELECT (SELECT count(*) FROM "Patient"), (SELECT count(*) FROM "Medicine"), (SELECT count(*) FROM "Invoice"), (SELECT count(*) FROM "User");'

function Invoke-CheckedDocker([string[]]$DockerArguments) {
  $result = & docker @DockerArguments
  if ($LASTEXITCODE -ne 0) { throw ('Docker backup operation failed: ' + $DockerArguments[0]) }
  return $result
}

$sourceCounts = (Invoke-CheckedDocker @('exec', $Container, 'psql', '-U', 'postgres', '-d', $Database, '-t', '-A', '-c', $countQuery)) -join ''
Invoke-CheckedDocker @('exec', $Container, 'pg_dump', '-U', 'postgres', '-d', $Database, '--format=custom', '--no-owner', '--no-acl', ('--file=' + $containerPath)) | Out-Null
Invoke-CheckedDocker @('cp', ($Container + ':' + $containerPath), $archivePath) | Out-Null
if (-not (Test-Path -LiteralPath $archivePath)) { throw 'Archive was not copied to the backup directory.' }
$verified = $false
if ($Verify) {
  $created = $false
  try {
    Invoke-CheckedDocker @('exec', $Container, 'createdb', '-U', 'postgres', $temporaryDatabase) | Out-Null
    $created = $true
    Invoke-CheckedDocker @('exec', $Container, 'pg_restore', '-U', 'postgres', '--exit-on-error', '--no-owner', '--no-acl', '-d', $temporaryDatabase, $containerPath) | Out-Null
    $restoredCounts = (Invoke-CheckedDocker @('exec', $Container, 'psql', '-U', 'postgres', '-d', $temporaryDatabase, '-t', '-A', '-c', $countQuery)) -join ''
    if ($sourceCounts.Trim() -cne $restoredCounts.Trim()) { throw 'Restore counts do not match the source. Keep the archive and investigate; a live write during backup may require a quiet-period retry.' }
    $verified = $true
  } finally {
    if ($created) { Invoke-CheckedDocker @('exec', $Container, 'dropdb', '-U', 'postgres', $temporaryDatabase) | Out-Null }
  }
}
$manifest = @{ format='calmed-postgres-backup'; container=$Container; database=$Database; createdAt=[DateTime]::UtcNow.ToString('o'); sha256=(Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant(); bytes=(Get-Item -LiteralPath $archivePath).Length; restoreVerified=$verified; counts=$sourceCounts.Trim(); note='Private database archive. Back up report-file storage separately.' }
$manifest | ConvertTo-Json | Set-Content -LiteralPath ($archivePath + '.json') -Encoding utf8
Write-Output ('Backup saved: ' + $archivePath)
Write-Output ('Restore verified: ' + $verified)
