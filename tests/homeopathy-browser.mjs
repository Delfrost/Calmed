import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import net from 'node:net';
import { resolve } from 'node:path';

const base = 'http://127.0.0.1:3000';
const port = await new Promise((ready, reject) => {
  const probe = net.createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => ready(port)); });
});
const profile = resolve('test-output', `chrome-homeopathy-${randomUUID()}`);
await mkdir(profile, { recursive: true });
const fixture = resolve('fixtures/homeopathy-rehearsal.wav');
const browser = spawn(process.env.CHROME_BIN ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--autoplay-policy=no-user-gesture-required',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-audio-capture=${fixture}`, `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, 'about:blank',
], { windowsHide: true, stdio: 'ignore' });
const sleep = (ms) => new Promise((ready) => setTimeout(ready, ms));
let ws;
try {
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    target = await fetch(`http://127.0.0.1:${port}/json/list`).then((res) => res.json())
      .then((list) => list.find((page) => page.type === 'page')).catch(() => undefined);
    if (!target) await sleep(250);
  }
  assert.ok(target, 'Chrome did not start');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ready, reject) => { ws.onopen = ready; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const resolve = pending.get(message.id);
    if (resolve) { pending.delete(message.id); resolve(message); }
  };
  const rpc = (method, params) => new Promise((ready) => {
    pending.set(++id, ready);
    ws.send(JSON.stringify({ method, params, id }));
  });
  const evaluate = async (expression) => {
    const { result } = await rpc('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  async function until(expression, timeout = 20000) {
    for (const stop = Date.now() + timeout; Date.now() < stop;) {
      if (await evaluate(expression)) return;
      await sleep(100);
    }
    const page = await evaluate(`(() => {
      const audio = document.querySelector('audio');
      return { url: location.href, text: document.body?.innerText.slice(0, 800), audio: audio && {
        duration: audio.duration, currentTime: audio.currentTime, ready: audio.readyState,
        network: audio.networkState, error: audio.error?.message,
      } };
    })()`);
    throw new Error(`Browser condition timed out: ${expression} ${JSON.stringify(page)}`);
  }
  const click = (label) => evaluate(`[...document.querySelectorAll('button')].find(b => b.innerText.trim() === ${JSON.stringify(label)})?.click()`);
  await rpc('Page.navigate', { url: `${base}/login` });
  const card = `[...document.querySelectorAll('button')].find(b => b.innerText.includes('Jeevandeep Foundation'))`;
  await until(`Object.keys(${card} ?? {}).some(key => key.startsWith('__reactProps'))`);
  await evaluate(`${card}.click()`);
  await until(`location.pathname === '/doctor/homeopathy' && document.body.innerText.includes('Open prerecorded example')`);
  const asset = await evaluate(`(async () => {
    const response = await fetch('/api/homeopathy?action=example', { cache: 'no-store' });
    const bytes = await response.arrayBuffer();
    const view = new DataView(bytes);
    return { status: response.status, type: response.headers.get('content-type'), size: bytes.byteLength,
      range: response.headers.get('content-range'), url: response.url,
      tag: bytes.byteLength >= 8 ? view.getUint32(0) : null,
      declared: bytes.byteLength >= 8 ? view.getUint32(4, true) + 8 : null };
  })()`);
  assert.equal(asset.status, 200, JSON.stringify(asset));
  assert.equal(asset.tag, 0x52494646, JSON.stringify(asset));
  assert.equal(asset.declared, asset.size, JSON.stringify(asset));
  await click('Open prerecorded example');
  await until(`document.querySelector('audio')?.duration > 45`);
  await click('Play full recording');
  await until(`document.querySelector('audio').currentTime > 5`);
  await evaluate(`[...document.querySelectorAll('button[aria-label^="Play at"]')].at(-1).click()`);
  await until(`document.querySelector('audio').currentTime > 46`);
  await until(`document.querySelector('audio').ended`);
  await click('Close example');
  await click('Check microphone');
  await until(`document.querySelector('audio[aria-label="Microphone check playback"]')?.duration >= 7.5`);
  console.log('Chrome played the full example, sought past 46 seconds, and captured the microphone check preview.');
} finally {
  ws?.close();
  browser.kill();
}
