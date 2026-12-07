import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Only run against the fictional Homeopathy environment.
const base = process.env.HOMEOPATHY_SMOKE_URL ?? 'http://127.0.0.1:3000';
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):(3000|3141)$/);
const patient = 'jeevandeep-demo-patient-1';
const api = '/api/homeopathy';
const jars = new Map();

async function verifySpeech(ticket, pcm, reference) {
  const require = createRequire(import.meta.url);
  const Socket = require('next/dist/compiled/ws');
  let updates = [];
  await new Promise((resolve, reject) => {
    const ws = new Socket(`ws://127.0.0.1:8000/asr?ticket=${encodeURIComponent(ticket)}`, { origin: base });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Speech service timing check expired.')); }, 180000);
    ws.on('close', (code, reason) => { clearTimeout(timer); reject(new Error(`Speech closed before finalization (${code} ${reason}).`)); });
    ws.on('error', reject);
    ws.on('message', async (raw) => {
      const message = JSON.parse(raw);
      if (Array.isArray(message.lines)) updates = message.lines;
      if (message.type === 'config') {
        for (let i = 0; i < pcm.length && ws.readyState === Socket.OPEN; i += 16000) {
          ws.send(pcm.subarray(i, i + 16000));
          await new Promise((next) => setTimeout(next, 500));
        }
        if (ws.readyState === Socket.OPEN) ws.send(Buffer.alloc(0));
      } else if (message.type === 'ready_to_stop') {
        clearTimeout(timer);
        resolve();
        ws.close();
      }
    });
  });
  const seconds = (value) => typeof value === 'number' ? value : value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  const spoken = updates.filter((line) => line.text && line.speaker > 0 && line.start && line.end)
    .map((line) => ({ ...line, start: seconds(line.start), end: seconds(line.end) }));
  const ids = [...new Set(spoken.map((line) => line.speaker))];
  assert.equal(ids.length, 2, 'The two reference voices should get distinct acoustic tracks.');
  const words = spoken.map((line) => line.text).join(' ');
  assert.match(words, /microphone|normally/i);
  assert.match(words, /\b(aap|thakaan|hafte|hafton|subah)\b|[\u0900-\u097F]/i);
  let total = 0;
  let assigned = 0;
  let agreement = 0;
  for (let frame = 0; frame < 210; frame++) {
    const t = (frame + 0.5) / 10;
    const expected = reference.find((line) => line.start <= t && t < line.end);
    if (!expected) continue;
    total++;
    const actual = spoken.filter((line) => line.start <= t && t < line.end);
    if (actual.length !== 1) continue;
    assigned++;
    if (actual[0].speaker === ids[expected.speaker - 1]) agreement++;
  }
  const coverage = assigned / total;
  const precision = Math.max(agreement, assigned - agreement) / Math.max(assigned, 1);
  console.log(`Synthetic diarization: ${(coverage * 100).toFixed(1)}% speech coverage, ${(precision * 100).toFixed(1)}% correct speaker among assigned frames.`);
  assert.ok(coverage >= 0.65, 'Too much reference speech was left without a speaker.');
  assert.ok(precision >= 0.8, 'Too much assigned speech went to the wrong speaker.');
  assert.ok(spoken.every((line) => line.start >= 0 && line.end >= line.start && line.end <= 21.5), 'Timestamp falls outside the source recording.');
}

async function request(path, { role = 'public', method = 'GET', body, status = 200, headers = {} } = {}) {
  const jar = jars.get(role) ?? new Map();
  const binary = body instanceof Uint8Array;
  const form = body instanceof URLSearchParams;
  const response = await fetch(base + path, {
    method, redirect: 'manual',
    headers: {
      Cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; '),
      ...(method !== 'GET' ? { Origin: base } : {}),
      ...(body && !form ? { 'Content-Type': binary ? 'audio/wav' : 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined || binary || form ? body : JSON.stringify(body),
  });
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(';')[0];
    const equals = pair.indexOf('=');
    jar.set(pair.slice(0, equals), pair.slice(equals + 1));
  }
  jars.set(role, jar);
  assert.equal(response.status, status, `${method} ${path}${response.status === status ? '' : `: ${(await response.text()).slice(0, 200)}`}`);
  return response;
}

async function login(role, email) {
  const response = await request('/api/auth/csrf', { role });
  const { csrfToken } = await response.json();
  await request('/api/auth/callback/credentials', {
    role, method: 'POST', status: 302,
    body: new URLSearchParams({ csrfToken, email, password: 'calmed-homeopathy-demo', callbackUrl: base + '/login' }),
  });
  const session = await (await request('/api/auth/session', { role })).json();
  assert.equal(session.user.role, role.toUpperCase());
}

const loginPage = await (await request('/login')).text();
assert.match(loginPage, /Jeevandeep Foundation/);
await request(api, { status: 404 });
await login('doctor', 'homeopathy@example.test');
await login('receptionist', 'jeevandeep-reception@example.test');
await request(api, { role: 'receptionist', status: 404 });
await request('/doctor/homeopathy', { role: 'doctor' });
await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 403, headers: { Origin: 'http://example.test' } });
await request(`${api}?patient=foreign-patient`, { role: 'doctor', method: 'POST', status: 404 });
const created = await (await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 201 })).json();
const session = `${api}?id=${created.id}`;
const audio = `${session}&action=audio`;
try {
  const fixture = await readFile(new URL('../fixtures/homeopathy-rehearsal.wav', import.meta.url));
  const records = JSON.parse(await readFile(new URL('../src/lib/homeopathy-rehearsal.json', import.meta.url), 'utf8'));
  const transcript = records.map(({ id, speaker, start, end, text }) => ({ id, speaker, start, end, text }));
  if (process.env.HOMEOPATHY_SMOKE_SPEECH === 'true') {
    const { ticket } = await (await request(`${session}&action=ticket`, { role: 'doctor', method: 'POST' })).json();
    await verifySpeech(ticket, fixture.subarray(44, 44 + 32000 * 21), records);
  }
  await request(audio, { role: 'receptionist', status: 404 });
  await request(audio, { role: 'doctor', method: 'PUT', body: new Uint8Array([1, 2]), status: 400 });
  await request(audio, { role: 'doctor', method: 'PUT', body: fixture });
  const range = await request(audio, { role: 'doctor', headers: { Range: 'bytes=0-43' }, status: 206 });
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), fixture.subarray(0, 44));
  await request(`${session}&action=transcript`, {
    role: 'doctor', method: 'POST', status: 400, body: { transcript, voiceSamples: [{ role: 'Visitor', start: 0, end: 4 }] },
  });
  const saved = await (await request(`${session}&action=transcript`, {
    role: 'doctor', method: 'POST', body: { transcript, voiceSamples: [{ role: 'Doctor', start: 0, end: 4 }] },
  })).json();
  assert.equal(saved.review[0].speaker, 'Doctor');
  assert.equal(saved.review[0].section, null);
  assert.equal(saved.review[2].speaker, 'Unconfirmed');
  await request(session, { role: 'doctor', method: 'PATCH', status: 400, body: { review: saved.review, approve: true, revision: saved.revision } });
  const review = records.map(({ id, speaker, section }) => ({
    id, speaker: speaker === 1 ? 'Doctor' : 'Patient', correction: id === 2 ? 'Reviewed question.' : null, section,
  }));
  if (process.env.HOMEOPATHY_SMOKE_NOTES === 'true') {
    const draft = await (await request(`${session}&action=draft`, { role: 'doctor', method: 'POST', body: { review } })).json();
    assert.deepEqual(draft.review.map(({ id, correction }) => ({ id, correction })), review.map(({ id, correction }) => ({ id, correction })));
    console.log('Local note model returned valid passage selections and preserved corrections.');
  }
  await request(session, { role: 'doctor', method: 'PATCH', status: 409, body: { review, approve: true, revision: 0 } });
  const approved = await (await request(session, { role: 'doctor', method: 'PATCH', body: { review, approve: true, revision: saved.revision } })).json();
  assert.ok(approved.approvedAt);
  assert.deepEqual(approved.transcript, transcript);
  assert.deepEqual(approved.review, review);
} finally {
  await request(session, { role: 'doctor', method: 'DELETE' });
}
await request(audio, { role: 'doctor', status: 404 });
console.log('Homeopathy login, access, replay, transcript, approval and reset passed.');
