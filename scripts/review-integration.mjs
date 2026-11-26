import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';

const prismaCli = resolve('node_modules/prisma/build/index.js');
const nextCli = resolve('node_modules/next/dist/bin/next');
const databaseName = `calmed-synthetic-${randomBytes(8).toString('hex')}`;
async function sparePorts() {
  const probes = [net.createServer(), net.createServer(), net.createServer()];
  try {
    return await Promise.all(probes.map(probe => new Promise((resolve, reject) => {
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => resolve(probe.address().port));
    })));
  } finally { await Promise.all(probes.map(probe => new Promise(resolve => probe.close(resolve)))); }
}
const [prismaPort, dbPort, shadowPort] = await sparePorts();
const testEnv = { ...process.env, DATABASE_URL: `postgresql://postgres:postgres@localhost:${dbPort}/template1?sslmode=disable&connection_limit=1&connect_timeout=10&pgbouncer=true&statement_cache_size=0`, CALMED_SYNTHETIC_DB_PORT: String(dbPort), AUTH_URL: 'http://localhost:3141', NEXTAUTH_URL: 'http://localhost:3141', AUTH_TRUST_HOST: 'true', SALES_ADMIN_EMAIL: 'review-admin-a@example.test' };
testEnv.AUTH_SECRET = randomBytes(48).toString('base64url');
testEnv.ENABLE_CLINICAL_AI = 'false';
testEnv.PRIVATE_REPORT_HOSTS = '';
const devEnv = { ...testEnv, NODE_OPTIONS: '--experimental-sqlite' };
let database, server;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function portInUse(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => { socket.end(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}
function run(file, args, env = testEnv, background = false) {
  const child = spawn(process.execPath, [file, ...args], { env, windowsHide: true, stdio: background ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  if (background) { child.stdout.on('data', chunk => process.stdout.write(chunk)); child.stderr.on('data', chunk => { const message = chunk.toString(); if (/ERROR|Error:/.test(message)) process.stderr.write(message); }); return child; }
  return new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${file} failed (${code})`))); });
}
async function waitPort(port, child) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`Server exited before port ${port} was ready.`);
    if (await portInUse(port)) return;
    await delay(500);
  }
  throw new Error(`Timed out waiting for local port ${port}.`);
}
async function stop(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') await new Promise(resolve => { const command = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); command.on('exit', resolve); command.on('error', resolve); });
  else child.kill('SIGTERM');
}
try {
  for (const port of [prismaPort, dbPort, shadowPort, 3141]) {
    if (await portInUse(port)) throw new Error(`Test port ${port} is already in use. Refusing to reuse an existing service.`);
  }
  database = run(prismaCli, ['dev', '--name', databaseName, '--port', String(prismaPort), '--db-port', String(dbPort), '--shadow-db-port', String(shadowPort)], devEnv, true);
  let databaseOutput = '';
  database.stdout.on('data', chunk => { databaseOutput += chunk.toString(); });
  await waitPort(dbPort, database);
  for (let attempt = 0; attempt < 20 && !databaseOutput.includes(`@localhost:${dbPort}/template1`); attempt++) await delay(250);
  if (!databaseOutput.includes(`@localhost:${dbPort}/template1`)) throw new Error('The test database did not confirm ownership of its port.');
  console.log('Isolated database ready.');
  await run(prismaCli, ['migrate', 'deploy']);
  await run(resolve('node_modules/tsx/dist/cli.mjs'), ['tests/seed-fixture.ts']);
  await run(resolve('node_modules/tsx/dist/cli.mjs'), ['scripts/bootstrap-admin.ts'], { ...testEnv, CLINIC_ID: 'review-clinic-a', ADMIN_EMAIL: 'bootstrap-review@example.test', ADMIN_PASSWORD: 'Synthetic-Bootstrap-2026!' });
  server = run(nextCli, ['start', '--hostname', '127.0.0.1', '--port', '3141'], { ...testEnv, NODE_ENV: 'production' }, true);
  await waitPort(3141, server); console.log('Production review server ready.');
  await run(resolve('tests/api-smoke.mjs'), []);
  if (process.env.RUN_BROWSER_SMOKE === 'true') await run(resolve('tests/browser-smoke.mjs'), []);
} finally {
  await stop(server);
  if (database) {
    await stop(database);
    await run(prismaCli, ['dev', 'rm', databaseName], devEnv);
  }
}
