import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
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
  const rpc = (method, params) => new Promise((ready, reject) => {
    const callId = ++id;
    const timer = setTimeout(() => { pending.delete(callId); reject(new Error(`Chrome did not respond to ${method}`)); }, 20000);
    pending.set(callId, (message) => { clearTimeout(timer); ready(message); });
    ws.send(JSON.stringify({ method, params, id: callId }));
  });
  const evaluate = async (expression) => {
    const { result, error } = await rpc('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (error) throw new Error(error.message);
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
  const click = async (label) => {
    const button = `[...document.querySelectorAll('button')].find(b => b.innerText.trim() === ${JSON.stringify(label)})`;
    await until(`!!${button} && !${button}.disabled`);
    await evaluate(`${button}.click()`);
  };
  async function pickPatient(id) {
    await evaluate(`(() => {
      const select = document.querySelector('option[value="jeevandeep-demo-patient-1"]').parentElement;
      select.value = ${JSON.stringify(id)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  }
  const simulatedUsb = `(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    const get = media.getUserMedia.bind(media);
    const enumerate = media.enumerateDevices.bind(media);
    window.usbPresent = false;
    window.requestedInput = '';
    media.enumerateDevices = async () => [
      ...await enumerate(),
      ...(window.usbPresent ? [{ kind: 'audioinput', deviceId: 'eval-usb', label: 'Simulated USB microphone' }] : []),
    ];
    media.getUserMedia = async (constraints) => {
      window.requestedInput = constraints.audio.deviceId?.exact ?? '';
      if (window.requestedInput !== 'eval-usb') return get(constraints);
      if (!window.usbPresent) throw new DOMException('Device unplugged', 'NotFoundError');
      const { deviceId, ...audio } = constraints.audio;
      const stream = await get({ audio });
      window.usbTrack = stream.getAudioTracks()[0];
      Object.defineProperty(window.usbTrack, 'label', { value: 'Simulated USB microphone' });
      return stream;
    };
    window.setUsbPresent = (present) => {
      window.usbPresent = present;
      if (!present && window.usbTrack?.readyState === 'live') {
        window.usbTrack.stop();
        window.usbTrack.dispatchEvent(new Event('ended'));
      }
      media.dispatchEvent(new Event('devicechange'));
    };
  })()`;
  await rpc('Page.navigate', { url: `${base}/login` });
  const card = `document.querySelector('button[aria-label="Open Homeopathy as Doctor"]')`;
  await until(`Object.keys(${card} ?? {}).some(key => key.startsWith('__reactProps'))`);
  await evaluate(`${card}.click()`);
  await until(`location.pathname === '/homeopathy' && document.body.innerText.includes('Open prerecorded example')`);
  await evaluate(`[...document.querySelectorAll('a')].find(a => a.innerText === 'Show Reception + Doctor').click()`);
  await until(`location.search.includes('desk=together') && document.body.innerText.includes('Patient check-in') && document.body.innerText.includes('Choose a patient')`);
  await evaluate(`[...document.querySelectorAll('a')].find(a => a.innerText === 'Doctor view').click()`);
  await until(`!location.search && document.body.innerText.includes('Open prerecorded example')`);
  assert.equal(await evaluate(`!!document.querySelector('a[href*="/ipd"], a[href*="/ot"], a[href*="/billing"]')`), false);
  await rpc('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await until('innerWidth === 390');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  if (process.env.HOMEOPATHY_SCREENSHOT === 'true') {
    const { result } = await rpc('Page.captureScreenshot', { format: 'png' });
    await writeFile(resolve('test-output', 'homeopathy-consultation.png'), Buffer.from(result.data, 'base64'));
  }
  await rpc('Emulation.clearDeviceMetricsOverride', {});
  await evaluate(simulatedUsb);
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
  for (const [id, title] of [[2, 'Kabir · Follow-up visit'], [3, 'Maya · Work and daily life']]) {
    await pickPatient(`jeevandeep-demo-patient-${id}`);
    await click('Open prerecorded example');
    await until(`document.body.innerText.includes(${JSON.stringify(title)}) && document.querySelector('audio')?.duration > 20`);
    await click('Close example');
  }
  await pickPatient('jeevandeep-demo-patient-1');
  console.log('Chrome passed the combined workspace, responsive layout and three distinct examples.');
  await evaluate(`[...document.querySelectorAll('summary')].find(s => s.innerText.trim() === 'Microphone settings').click()`);
  await click('Check microphone');
  await until(`document.querySelector('audio[aria-label="Microphone check playback"]')?.duration >= 7.5`);
  await evaluate('setUsbPresent(true)');
  await until(`!!document.querySelector('option[value="eval-usb"]')`);
  await evaluate(`(() => {
    const select = document.querySelector('option[value="eval-usb"]').parentElement;
    select.value = 'eval-usb'; select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await click('Check microphone');
  await until(`window.requestedInput === 'eval-usb' && document.body.innerText.includes('Simulated USB microphone')`);
  await until(`document.querySelector('audio[aria-label="Microphone check playback"]')?.duration >= 7.5`);
  assert.equal(await evaluate('window.usbTrack.readyState'), 'ended');
  if (process.env.HOMEOPATHY_BROWSER_RECORD === 'true') {
    await evaluate(`(() => {
      const NativeSocket = window.WebSocket;
      window.WebSocket = class extends NativeSocket {
        constructor(...args) { super(...args); window.lastSpeechSocket = this; }
      };
    })()`);
    await click('Start recording');
    await until(`document.body.innerText.includes('Cancel voice setup')`);
    await click('Cancel voice setup');
    await until(`document.body.innerText.includes('Voice setup ended. No consultation was saved.')`);
    assert.equal(await evaluate('window.usbTrack.readyState'), 'ended');
    // Discarding one registered sample must remain a valid no-enrollment session.
    await click('Start recording');
    await click('Sample doctor voice');
    await sleep(4100);
    await click('Save doctor sample');
    await click('Skip voice samples');
    await click('Begin consultation');
    await sleep(4000);
    await evaluate('window.lastSpeechSocket.close()');
    await until(`document.body.innerText.includes('Speech service disconnected')`);
    await click('Finish');
    await until(`document.body.innerText.includes('Retry transcription')`);
    await evaluate(`(async () => {
      const source = document.querySelector('audio[aria-label="Consultation recording"]').src;
      const bytes = await (await fetch(source)).arrayBuffer();
      window.recoverableAudioHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join(',');
    })()`);
    await click('Retry transcription');
    await until(`document.body.innerText.includes('Recording saved.')`, 240000);
    assert.equal(await evaluate(`(async () => {
      const source = document.querySelector('audio[aria-label="Consultation recording"]').src;
      const bytes = await (await fetch(source)).arrayBuffer();
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join(',') === window.recoverableAudioHash;
    })()`), true, 'Saved consultation WAV changed during recognition retry.');
    await evaluate('window.confirm = () => true');
    await evaluate(`[...document.querySelectorAll('summary')].find(s => s.innerText.trim() === 'Previous sessions').parentElement.open = true`);
    await click('Delete demo session');
    await until(`document.body.innerText.includes('Demo session deleted.')`);
    console.log('Chrome passed one sample then Skip, disconnect retry, and byte-identical saved playback.');
    await click('Start recording');
    await until(`document.body.innerText.includes('Sample doctor voice')`);
    await click('Sample doctor voice');
    await sleep(4100);
    await click('Save doctor sample');
    await until(`document.body.innerText.includes('Sample patient voice')`);
    await click('Sample patient voice');
    await sleep(4100);
    await click('Save patient sample');
    await click('Begin consultation');
    await until(`document.body.innerText.includes('Recording consultation')`);
    assert.equal(await evaluate(`document.querySelector('section[aria-label="Transcript"]')?.innerText.includes('Doctor voice sample') ?? false`), false);
    await click('Pause');
    await until(`document.body.innerText.includes('Resume')`);
    await click('Resume');
    await sleep(8500);
    await evaluate('setUsbPresent(false)');
    await until(`document.body.innerText.includes('Microphone disconnected. Review the audio captured so far.')`, 240000);
    await until(`document.querySelector('audio[aria-label="Consultation recording"]')?.duration >= 7.5`);
    // Delete the fixture session without stopping on the browser confirm dialog.
    await evaluate('window.confirm = () => true');
    await evaluate(`[...document.querySelectorAll('summary')].find(s => s.innerText.trim() === 'Previous sessions').parentElement.open = true`);
    await click('Delete demo session');
    await until(`document.body.innerText.includes('Demo session deleted.')`);
  } else {
    await evaluate('setUsbPresent(false)');
  }
  await until(`document.body.innerText.includes('Selected microphone disconnected')`);
  for (const [role, heading] of [['Pharmacy', 'Pharmacy'], ['Reception', 'Patient check-in']]) {
    await click('Switch role');
    const roleButton = `document.querySelector('button[aria-label="Open Homeopathy as ${role}"]')`;
    await until(`location.pathname === '/login' && Object.keys(${roleButton} ?? {}).some(key => key.startsWith('__reactProps'))`);
    await evaluate(`${roleButton}.click()`);
    await until(`location.pathname === '/homeopathy' && document.querySelector('h1')?.innerText === ${JSON.stringify(heading)}`);
  }
  console.log('Chrome passed playback, mic preview, and simulated USB selection, capture and disconnect.');
} finally {
  ws?.close();
  browser.kill();
}
