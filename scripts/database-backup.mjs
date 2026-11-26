import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

const destination = process.argv[2];
if (!destination || !process.env.DATABASE_URL) throw new Error('Usage: node --env-file=.env.local scripts/database-backup.mjs backups/clinic.dump [--verify]. PostgreSQL client tools must be installed; PG_BIN can specify their directory.');
const url = new URL(process.env.DATABASE_URL);
if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Use a direct PostgreSQL database URL.');
const env = { ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)), PGSSLMODE: url.searchParams.get('sslmode') || 'prefer' };
const executable = name => process.env.PG_BIN ? join(process.env.PG_BIN, `${name}${process.platform === 'win32' ? '.exe' : ''}`) : name;
const spawnOptions = { env, windowsHide: true };
async function command(name, args, extraEnv = {}) {
  const child = spawn(executable(name), args, { ...spawnOptions, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let errors = '', output = '';
  child.stderr.on('data', chunk => { errors += chunk; }); child.stdout.on('data', chunk => { output += chunk; });
  await new Promise((resolve, reject) => { child.on('error', () => reject(new Error(`Unable to run ${name}. Install matching PostgreSQL client tools or set PG_BIN.`))); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${name} failed: ${errors.slice(0, 1000)}`))); });
  return output;
}
const finalPath = resolve(destination), temporaryPath = `${finalPath}.${randomUUID()}.partial`;
await mkdir(dirname(finalPath), { recursive: true });
// Never overwrite an existing archive: keep independent recovery points.
try { await stat(finalPath); throw new Error('Backup destination already exists. Choose a new filename.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
try {
  const dump = spawn(executable('pg_dump'), ['--format=custom', '--no-owner', '--no-acl'], { ...spawnOptions, stdio: ['ignore', 'pipe', 'pipe'] });
  let errorText = '';
  dump.stderr.on('data', chunk => { errorText += chunk; });
  const completed = new Promise((resolve, reject) => { dump.on('error', () => reject(new Error('pg_dump is unavailable. Install PostgreSQL client tools or set PG_BIN.'))); dump.on('exit', code => code === 0 ? resolve() : reject(new Error(`pg_dump failed: ${errorText.slice(0, 1000)}`))); });
  await Promise.all([pipeline(dump.stdout, createWriteStream(temporaryPath, { flags: 'wx', mode: 0o600 })), completed]);
  await rename(temporaryPath, finalPath);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(finalPath)) hash.update(chunk);
  const manifest = { format: 'calmed-postgres-backup', createdAt: new Date().toISOString(), sha256: hash.digest('hex'), bytes: (await stat(finalPath)).size, restoreVerified: false };
  if (process.argv.includes('--verify')) {
    const temporaryDatabase = `calmed_restorecheck_${randomUUID().replaceAll('-', '')}`;
    let created = false;
    try {
      await command('createdb', ['--maintenance-db=postgres', temporaryDatabase]); created = true;
      await command('pg_restore', ['--exit-on-error', '--no-owner', '--no-acl', `--dbname=${temporaryDatabase}`, finalPath]);
      await command('psql', ['--no-psqlrc', '--set=ON_ERROR_STOP=1', `--dbname=${temporaryDatabase}`, '--command=SELECT count(*) FROM "Clinic"; SELECT count(*) FROM "Patient"; SELECT count(*) FROM "Invoice";']);
      manifest.restoreVerified = true;
    } finally {
      if (created) await command('dropdb', ['--maintenance-db=postgres', temporaryDatabase]);
    }
  }
  await writeFile(`${finalPath}.json`, JSON.stringify(manifest, null, 2), { flag: 'wx', mode: 0o600 });
  console.log(`Backup saved to ${finalPath}. Restore verification: ${manifest.restoreVerified ? 'passed in a temporary database' : 'not requested'}. Back up private report storage separately.`);
} finally { await rm(temporaryPath, { force: true }); }
