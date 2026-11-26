import { spawn } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import assert from 'node:assert/strict';

const base = 'http://localhost:3141';
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.on('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const output = resolve('test-output');
await mkdir(output, { recursive: true });
const profilePath = resolve(output, `chrome-review-profile-${randomUUID()}`);
assert.equal(dirname(profilePath), output, 'Temporary Chrome profile must stay inside test-output.');
const browser = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`, `--user-data-dir=${profilePath}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 80; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); if (target) break; } catch {}
    await delay(250);
  }
  assert.ok(target, 'Headless Chrome did not start.');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    if (message.error) job.reject(new Error(message.error.message)); else job.resolve(message.result);
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })); });
  const evaluate = async expression => {
    const response = await rpc('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text + ': ' + response.exceptionDetails.exception?.description);
    return response.result.value;
  };
  async function waitFor(expression) {
    for (let i = 0; i < 100; i++) { try { if (await evaluate(expression)) return; } catch {} await delay(100); }
    const diagnostic = await evaluate(`({url:location.href, ready:document.readyState, title:document.title, text:document.body?.innerText.slice(0,250)})`);
    throw new Error(`Browser condition timed out: ${expression}; ${JSON.stringify(diagnostic)}`);
  }
  async function navigate(path) {
    await rpc('Page.navigate', { url: base + path });
    await waitFor(`location.pathname === ${JSON.stringify(path.split('#')[0])} && document.readyState === 'complete'`);
  }
  async function screenshot(name) {
    const result = await rpc('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(resolve(output, name), Buffer.from(result.data, 'base64'));
  }
  async function fill(selector, value) {
    await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) throw new Error('Missing field'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', {bubbles:true})); input.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  }
  async function login(role) {
    await evaluate(`(async () => { if (location.origin === ${JSON.stringify(base)}) { const csrf = await fetch('/api/auth/csrf').then(r => r.json()); await fetch('/api/auth/signout', { method: 'POST', headers: {'Content-Type':'application/x-www-form-urlencoded','X-Auth-Return-Redirect':'1'}, body: new URLSearchParams({csrfToken:csrf.csrfToken,callbackUrl:'/login'}) }); } })()`);
    await rpc('Page.navigate', { url: 'about:blank' });
    await waitFor(`location.href === 'about:blank' && document.readyState === 'complete'`);
    await rpc('Page.stopLoading');
    await rpc('Storage.clearDataForOrigin', { origin: base, storageTypes: 'all' });
    await rpc('Network.clearBrowserCookies');
    await rpc('Page.navigate', { url: base + '/login?review=' + Date.now() });
    await waitFor(`location.pathname === '/login' && document.readyState === 'complete'`);
    assert.equal(await evaluate(`document.body.innerText.includes('Sandbox Entrance')`), false);
    await fill('input[type=email]', `review-${role}-a@example.test`);
    await fill('input[type=password]', 'CalMed-Synthetic-2026!');
    await evaluate(`document.querySelector('form').requestSubmit()`);
    await waitFor(`location.pathname === '/${role}'`);
  }
  await rpc('Page.enable'); await rpc('Runtime.enable'); await rpc('Network.enable'); await rpc('Network.setCacheDisabled', { cacheDisabled: true });
  await rpc('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await navigate('/');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  assert.equal(await evaluate(`document.body.innerText.includes('₹49,989')`), true);
  await screenshot('home-desktop.png');
  await rpc('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await evaluate(`window.scrollTo(0,0)`); await delay(200);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await screenshot('home-mobile.png');
  await fill('input[name=name]', 'Synthetic browser enquiry');
  await fill('input[name=clinic]', 'Synthetic browser clinic');
  await fill('input[name=email]', `browser-${Date.now()}@example.test`);
  await evaluate(`document.querySelector('#pilot form').requestSubmit()`);
  await waitFor(`document.body.innerText.includes('Your request is saved.')`);
  await rpc('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await login('admin'); await waitFor(`document.body.innerText.includes('Registered patients')`);
  await screenshot('admin-overview.png');
  await navigate('/admin/settings');
  await waitFor(`document.querySelector('input[required]')?.value.length > 0`);
  await screenshot('admin-settings.png');
  await login('pharmacist');
  await waitFor(`document.body.innerText.includes('Synthetic batch')`);
  await screenshot('pharmacy-inventory.png');
  await login('receptionist');
  await waitFor(`document.body.innerText.includes('Patient record access')`);
  await screenshot('reception.png');
  await login('doctor');
  await navigate('/doctor/prescription/review-patient-a');
  await waitFor(`document.body.innerText.includes('TEST-ONLY-a')`);
  assert.equal(await evaluate(`document.body.innerText.includes('MH-12345') || document.body.innerText.includes('HealthCare Plus Clinic')`), false);
  await waitFor(`document.body.innerText.includes('Age not recorded')`);
  assert.equal(await evaluate(`document.body.innerText.includes('Age not recorded')`), true);
  await screenshot('doctor-prescription.png');
  await rpc('Network.clearBrowserCookies');
  await navigate('/patient'); await fill('#access-code', 'invalid-access-code');
  await evaluate(`document.querySelector('form').requestSubmit()`);
  await waitFor(`document.querySelector('[role=alert]') !== null`);
  assert.equal(await evaluate(`location.pathname`), '/patient');
  await screenshot('patient-access.png');
  console.log('PASS: desktop/mobile layout, pilot form submission, production login, role screens and patient error recovery. Screenshots saved in test-output/.');
} finally {
  if (socket) socket.close();
  if (process.platform === 'win32') await new Promise(resolve => { const stop = spawn('taskkill', ['/pid', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); stop.on('exit', resolve); stop.on('error', resolve); });
  else browser.kill('SIGTERM');
  assert.equal(dirname(profilePath), output);
  await rm(profilePath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
