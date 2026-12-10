import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Only run against the fictional Homeopathy environment.
const base = process.env.HOMEOPATHY_SMOKE_URL ?? 'http://127.0.0.1:3000';
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):(3000|3141)$/);
const patient = 'jeevandeep-demo-patient-1';
const api = '/api/homeopathy';
const jars = new Map();

async function verifySpeech(ticket, pcm, reference, finalization, options = {}) {
  const started = Date.now();
  const duration = pcm.length / 32000;
  const require = createRequire(import.meta.url);
  const Socket = require('next/dist/compiled/ws');
  let updates = [];
  let verifiedSpeakerRoles = false;
  let enrollmentSent = false;
  const liveRoles = new Set();
  const seconds = (value) => typeof value === 'number' ? value : value.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  await new Promise((resolve, reject) => {
    const ws = new Socket(`ws://127.0.0.1:8000/asr?ticket=${encodeURIComponent(ticket)}`, { origin: base });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Speech service timing check expired.')); }, Math.max(180000, duration * 6000 + 60000));
    ws.on('close', (code, reason) => { clearTimeout(timer); reject(new Error(`Speech closed before finalization (${code} ${reason}).`)); });
    ws.on('error', reject);
    ws.on('message', async (raw) => {
      const message = JSON.parse(raw);
      if (message.type === 'error' || (options.live && message.type === 'voice_setup' && !message.separable)) {
        clearTimeout(timer);
        reject(new Error(message.error ?? `Voice enrollment failed: ${JSON.stringify(message.warnings)}`));
        ws.close();
        return;
      }
      if (Array.isArray(message.lines)) { updates = message.lines; verifiedSpeakerRoles = message.verified_speaker_roles === true; }
      if (options.live && message.status === 'active_transcription' && message.verified_speaker_roles) {
        for (const line of message.lines ?? []) {
          if (line.speaker > 0 && seconds(line.start) >= finalization.calibrationSeconds) liveRoles.add(line.speaker);
        }
      }
      if (message.type === 'config') {
        for (let i = 0; i < pcm.length && ws.readyState === Socket.OPEN; i += 16000) {
          ws.send(pcm.subarray(i, i + 16000));
          const sampleEnd = Math.max(...(finalization?.voiceSamples ?? []).map((sample) => sample.end));
          if (options.live && !enrollmentSent && i + 16000 >= sampleEnd * 32000) {
            ws.send(JSON.stringify({ type: 'enroll', voiceSamples: finalization.voiceSamples, calibrationSeconds: sampleEnd }));
            enrollmentSent = true;
          }
          await new Promise((next) => setTimeout(next, 500));
        }
        if (ws.readyState === Socket.OPEN) {
          if (finalization) ws.send(JSON.stringify({ type: 'finalize', ...finalization }));
          ws.send(Buffer.alloc(0));
        }
      } else if (message.type === 'ready_to_stop') {
        clearTimeout(timer);
        resolve();
        ws.close();
      }
    });
  });
  await mkdir('test-output/speech-evaluation', { recursive: true });
  await writeFile(`test-output/speech-evaluation/runtime-${duration}s.json`, JSON.stringify({
    duration, elapsedSeconds: (Date.now() - started) / 1000, verifiedSpeakerRoles, lines: updates,
  }, null, 2));
  if (options.live) assert.deepEqual([...liveRoles].sort(), [1, 2], 'Both enrolled roles must appear in the live consultation stream.');
  const spoken = updates.filter((line) => line.text && line.speaker > 0 && line.start != null && line.end != null)
    .map((line) => ({ ...line, start: seconds(line.start), end: seconds(line.end) }));
  const ids = [...new Set(spoken.map((line) => line.speaker))];
  assert.equal(ids.length, 2, 'The two reference voices should get distinct acoustic tracks.');
  const words = spoken.map((line) => line.text).join(' ');
  for (const pattern of options.patterns ?? [/microphone|normally/i, /\b(aap|thakaan|hafte|hafton|subah)\b|[\u0900-\u097F]/i]) assert.match(words, pattern);
  let total = 0;
  let assigned = 0;
  let agreement = 0;
  for (let frame = 0; frame < Math.floor(duration * 10); frame++) {
    const t = (frame + 0.5) / 10;
    const expected = reference.find((line) => line.start <= t && t < line.end);
    if (!expected) continue;
    total++;
    const actual = spoken.filter((line) => line.start <= t && t < line.end);
    if (actual.length !== 1) continue;
    assigned++;
    if (actual[0].speaker === (verifiedSpeakerRoles ? expected.speaker : ids[expected.speaker - 1])) agreement++;
  }
  const coverage = assigned / total;
  const precision = (verifiedSpeakerRoles ? agreement : Math.max(agreement, assigned - agreement)) / Math.max(assigned, 1);
  console.log(`Synthetic diarization: ${(coverage * 100).toFixed(1)}% speech coverage, ${(precision * 100).toFixed(1)}% correct speaker among assigned frames.`);
  assert.ok(coverage >= 0.65, 'Too much reference speech was left without a speaker.');
  assert.ok(precision >= 0.8, 'Too much assigned speech went to the wrong speaker.');
  assert.ok(spoken.every((line) => line.start >= 0 && line.end >= line.start && line.end <= duration + 0.5), 'Timestamp falls outside the source recording.');
  return { verifiedSpeakerRoles, elapsedSeconds: (Date.now() - started) / 1000, transcript: updates.filter((line) => line.text?.trim() && line.speaker !== -2)
    .map((line, index) => ({ id: index + 1, speaker: line.speaker, start: seconds(line.start), end: seconds(line.end), text: line.text,
      ...(line.requiresReview === true ? { requiresReview: true } : {}) })) };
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

async function login(role, email, password = 'calmed-homeopathy-demo', expectedRole = role.toUpperCase()) {
  const response = await request('/api/auth/csrf', { role });
  const { csrfToken } = await response.json();
  await request('/api/auth/callback/credentials', {
    role, method: 'POST', status: 302,
    body: new URLSearchParams({ csrfToken, email, password, callbackUrl: base + '/login' }),
  });
  const session = await (await request('/api/auth/session', { role })).json();
  assert.equal(session.user.role, expectedRole);
}

const loginPage = await (await request('/login')).text();
assert.match(loginPage, /Jeevandeep Foundation/);
for (const label of ['Lead Cardiologist', 'Front Desk Lead', 'Head Pharmacist', 'Clinic Director', 'Head Ward Nurse']) {
  assert.ok(loginPage.includes(label), `Standard Calmed module missing: ${label}`);
}
await request(api, { status: 404 });
await login('doctor', 'homeopathy@example.test');
await login('receptionist', 'jeevandeep-reception@example.test');
await login('pharmacist', 'jeevandeep-pharmacy@example.test');
await request(api, { role: 'receptionist', status: 404 });
await request(api, { role: 'pharmacist', status: 404 });
await request('/homeopathy', { role: 'doctor' });
const together = await (await request('/homeopathy?desk=together', { role: 'doctor' })).text();
assert.match(together, /Patient check-in/);
assert.match(together, /Choose a patient/);
await request('/homeopathy', { role: 'pharmacist' });
await request('/homeopathy', { role: 'receptionist' });
const legacy = await request('/doctor/ipd/ot', { role: 'doctor', status: 307 });
assert.match(legacy.headers.get('location'), /\/homeopathy$/);
await request('/api/ipd/surgery', { role: 'doctor', status: 403 });
const examples = await Promise.all([1, 2, 3].map(async (number) => {
  const response = await request(`${api}?action=example&patient=jeevandeep-demo-patient-${number}`, { role: 'doctor' });
  return Buffer.from(await response.arrayBuffer());
}));
assert.ok(examples.every((clip, index) => examples.every((other, otherIndex) => index === otherIndex || !clip.equals(other))));
await request(`${api}?action=example&patient=foreign-patient`, { role: 'doctor', status: 404 });
await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 403, headers: { Origin: 'http://example.test' } });
await request(`${api}?patient=foreign-patient`, { role: 'doctor', method: 'POST', status: 404 });
const created = await (await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 201 })).json();
const session = `${api}?id=${created.id}`;
const audio = `${session}&action=audio`;
try {
  const fixture = await readFile(new URL('../fixtures/homeopathy-rehearsal.wav', import.meta.url));
  const records = JSON.parse(await readFile(new URL('../src/lib/homeopathy-rehearsal.json', import.meta.url), 'utf8'));
  const transcript = records.map(({ id, speaker, start, end, text }) => ({ id, speaker, start, end, text }));
  const emptyProbe = await (await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 201 })).json();
  const emptyUrl = `${api}?id=${emptyProbe.id}`;
  try {
    await request(`${emptyUrl}&action=audio`, { role: 'doctor', method: 'PUT', body: fixture });
    await request(`${emptyUrl}&action=transcript`, { role: 'doctor', method: 'POST', body: { transcript: [] } });
    const recovered = await (await request(`${emptyUrl}&action=transcript`, { role: 'doctor', method: 'POST', body: { transcript } })).json();
    assert.deepEqual(recovered.transcript, transcript);
    assert.deepEqual(Buffer.from(await (await request(`${emptyUrl}&action=audio`, { role: 'doctor' })).arrayBuffer()), fixture);
    await request(`${emptyUrl}&action=transcript`, { role: 'doctor', method: 'POST', body: { transcript: [] }, status: 409 });
  } finally { await request(emptyUrl, { role: 'doctor', method: 'DELETE' }); }
  if (process.env.HOMEOPATHY_SMOKE_SPEECH === 'true') {
    const setupProbe = await (await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 201 })).json();
    const setupUrl = `${api}?id=${setupProbe.id}`;
    try {
      const consultation = fixture.subarray(44, 44 + 32000 * 21);
      const pcm = Buffer.concat([fixture.subarray(44, 44 + 32000 * 4), fixture.subarray(44 + 32000 * 12, 44 + 32000 * 17), Buffer.alloc(32000 * 6), consultation]);
      const reference = records.filter((line) => line.start < 21)
        .map((line) => ({ ...line, start: line.start + 15, end: Math.min(line.end, 21) + 15 }));
      const { ticket } = await (await request(`${setupUrl}&action=ticket`, { role: 'doctor', method: 'POST' })).json();
      const samples = [{ role: 'Doctor', start: 0, end: 4 }, { role: 'Patient', start: 4, end: 9 }];
      const { transcript: recognized, verifiedSpeakerRoles } = await verifySpeech(ticket, pcm, reference, { voiceSamples: samples, calibrationSeconds: 15 });
      assert.equal(verifiedSpeakerRoles, true, 'Final roles must come from the acoustic enrollment check.');
      assert.ok(recognized.every((line) => line.start >= 15), 'Voice setup must never become final transcript text.');
      const header = Buffer.from(fixture.subarray(0, 44));
      header.writeUInt32LE(pcm.length + 36, 4);
      header.writeUInt32LE(pcm.length, 40);
      await request(`${setupUrl}&action=audio&calibrationSeconds=15`, { role: 'doctor', method: 'PUT', body: Buffer.concat([header, pcm]) });
      const saved = await (await request(`${setupUrl}&action=transcript`, { role: 'doctor', method: 'POST', body: {
        transcript: recognized, calibrationSeconds: 15, verifiedSpeakerRoles, voiceSamples: samples,
      } })).json();
      for (const role of ['Doctor', 'Patient']) assert.ok(saved.review.some((line) => line.speaker === role), `${role} identity was lost after voice setup.`);
      assert.ok(saved.transcript.length && saved.transcript.every((line) => line.start >= 0 && line.end <= 21.5));
      const audio = Buffer.from(await (await request(`${setupUrl}&action=audio`, { role: 'doctor' })).arrayBuffer());
      assert.deepEqual(audio.subarray(44), consultation);
      await mkdir('test-output/speech-evaluation', { recursive: true });
      await writeFile('test-output/speech-evaluation/runtime-finalized.json', JSON.stringify({ schema: 1, profiles: {
        websocket: { records: [{ id: 'runtime-first-21', kind: 'synthetic-live-path', duration: 21,
          text: saved.transcript.map((line) => line.text).join(' '), verifiedSpeakerRoles,
          timing_kind: 'audio-region', word_timestamps_available: false, audio_preserved: true,
          segments: saved.transcript.map((line, i) => ({ ...line, role: saved.review[i].speaker })),
        }] },
      } }, null, 2));
      await writeFile('test-output/speech-evaluation/runtime-references.json', JSON.stringify({
        'runtime-first-21': { text: records.filter((line) => line.start < 21).map((line) => line.text).join(' '),
          segments: records.filter((line) => line.start < 21).map((line) => ({ ...line, end: Math.min(21, line.end), role: line.speaker === 1 ? 'Doctor' : 'Patient' })) },
      }, null, 2));
      console.log('Real speech setup retained both speaker identities in a separate consultation and excluded setup audio.');
    } finally { await request(setupUrl, { role: 'doctor', method: 'DELETE' }); }
    if (process.env.HOMEOPATHY_SMOKE_EXTENDED === 'true') {
      const extended = [];
      const extendedReferences = {};
      for (const name of ['homeopathy-kabir', 'homeopathy-maya']) {
        const wav = await readFile(new URL(`../fixtures/${name}.wav`, import.meta.url));
        const source = wav.subarray(44);
        const reference = JSON.parse(await readFile(new URL(`../src/lib/${name}.json`, import.meta.url), 'utf8'));
        const parts = [];
        const samples = [];
        let prefix = 0;
        for (const [role, id] of [['Doctor', 1], ['Patient', 2]]) {
          const passage = reference.find((line) => line.speaker === id);
          const start = Math.round(passage.start * 16000) * 2;
          const stop = Math.round(Math.min(passage.end, passage.start + (id === 1 ? 4 : 5)) * 16000) * 2;
          const clip = source.subarray(start, stop);
          samples.push({ role, start: prefix, end: prefix + clip.length / 32000 });
          prefix += clip.length / 32000;
          parts.push(clip);
        }
        parts.push(Buffer.alloc(32000 * 6), source);
        prefix += 6;
        const pcm = Buffer.concat(parts);
        const probe = await (await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 201 })).json();
        const url = `${api}?id=${probe.id}`;
        try {
          const { ticket } = await (await request(`${url}&action=ticket`, { role: 'doctor', method: 'POST' })).json();
          const expected = reference.map((line) => ({ ...line, start: line.start + prefix, end: line.end + prefix }));
          const result = await verifySpeech(ticket, pcm, expected, { voiceSamples: samples, calibrationSeconds: prefix }, {
            live: true, patterns: [/\b(lunch|Friday|tired|meetings|focus|work)\b/i, /[\u0900-\u097F]/],
          });
          assert.equal(result.verifiedSpeakerRoles, true);
          assert.ok(result.transcript.every((line) => line.start >= prefix), 'Voice samples leaked into the final transcript.');
          const header = Buffer.from(wav.subarray(0, 44));
          header.writeUInt32LE(pcm.length + 36, 4);
          header.writeUInt32LE(pcm.length, 40);
          await request(`${url}&action=audio&calibrationSeconds=${prefix}`, { role: 'doctor', method: 'PUT', body: Buffer.concat([header, pcm]) });
          const saved = await (await request(`${url}&action=transcript`, { role: 'doctor', method: 'POST', body: {
            transcript: result.transcript, voiceSamples: samples, calibrationSeconds: prefix, verifiedSpeakerRoles: true,
          } })).json();
          const playback = Buffer.from(await (await request(`${url}&action=audio`, { role: 'doctor' })).arrayBuffer());
          assert.deepEqual(playback.subarray(44), source);
          extended.push({ id: name, kind: 'synthetic-live-path', duration: source.length / 32000,
            elapsed_seconds: result.elapsedSeconds, text: saved.transcript.map((line) => line.text).join(' '),
            timing_kind: 'audio-region', word_timestamps_available: false, audio_preserved: true,
            segments: saved.transcript.map((line, index) => ({ ...line, role: saved.review[index].speaker })),
          });
          extendedReferences[name] = { text: reference.map((line) => line.text).join(' '),
            segments: reference.map((line) => ({ ...line, role: line.speaker === 1 ? 'Doctor' : 'Patient' })) };
          await writeFile('test-output/speech-evaluation/runtime-extended.json', JSON.stringify({ schema: 1, profiles: { websocket: { records: extended } } }, null, 2));
          await writeFile('test-output/speech-evaluation/runtime-extended-references.json', JSON.stringify(extendedReferences, null, 2));
          console.log(`${name}: full live enrolled-voice consultation and byte-identical saved playback passed.`);
        } finally { await request(url, { role: 'doctor', method: 'DELETE' }); }
      }
    }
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
  assert.equal(saved.review[0].speaker, 'Unconfirmed');
  assert.equal(saved.review[0].section, null);
  assert.equal(saved.review[2].speaker, 'Unconfirmed');
  const calibrationProbe = await (await request(`${api}?patient=${patient}`, { role: 'doctor', method: 'POST', status: 201 })).json();
  const calibrationUrl = `${api}?id=${calibrationProbe.id}`;
  try {
    await request(`${calibrationUrl}&action=audio&calibrationSeconds=11.228`, { role: 'doctor', method: 'PUT', body: fixture });
    const trimmed = Buffer.from(await (await request(`${calibrationUrl}&action=audio`, { role: 'doctor' })).arrayBuffer());
    const skip = Math.round(11.228 * 16000) * 2;
    assert.equal(trimmed.length, fixture.length - skip);
    assert.deepEqual(trimmed.subarray(44), fixture.subarray(44 + skip));
    const onlyConsultation = await (await request(`${calibrationUrl}&action=transcript`, {
      role: 'doctor', method: 'POST', body: { transcript: transcript.map((line) => line.id === 3 ? { ...line, requiresReview: true } : line), calibrationSeconds: 11.228,
        voiceSamples: [{ role: 'Doctor', start: 0, end: 4 }, { role: 'Patient', start: 4, end: 8 }] },
    })).json();
    assert.equal(onlyConsultation.transcript[0].start, 0);
    assert.equal(onlyConsultation.transcript[0].text, transcript[2].text);
    assert.ok(!onlyConsultation.transcript.some((line) => line.text === transcript[0].text));
    assert.equal(onlyConsultation.review[0].textConfirmed, false);
    const confirmedRoles = onlyConsultation.review.map((line, index) => ({ ...line, speaker: onlyConsultation.transcript[index].speaker === 1 ? 'Doctor' : 'Patient' }));
    await request(calibrationUrl, { role: 'doctor', method: 'PATCH', status: 400,
      body: { review: confirmedRoles, approve: true, revision: onlyConsultation.revision } });
    await request(calibrationUrl, { role: 'doctor', method: 'PATCH', body: {
      review: confirmedRoles.map((line) => ({ ...line, textConfirmed: true })), approve: true, revision: onlyConsultation.revision,
    } });
    console.log('Voice setup was removed from both saved audio and transcript with consultation timestamps reset.');
  } finally { await request(calibrationUrl, { role: 'doctor', method: 'DELETE' }); }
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

const clinic = `${api}/clinic`;
const checkIn = { action: 'check-in', patientId: patient };
await request(clinic, { role: 'pharmacist', method: 'POST', body: checkIn, status: 403 });
const { id: visitId } = await (await request(clinic, { role: 'receptionist', method: 'POST', body: checkIn })).json();
await request(clinic, { role: 'receptionist', method: 'POST', body: checkIn, status: 409 });
const handoff = {
  action: 'prescribe', patientId: patient, notes: 'Fictional evaluation instructions.',
  items: [{ medicineId: 'jeevandeep-demo-pills-a', dose: 2, times: 2, days: 3, timing: 'At 9 AM and 6 PM' }],
};
await request(clinic, { role: 'receptionist', method: 'POST', body: handoff, status: 403 });
const { id: rxId } = await (await request(clinic, { role: 'doctor', method: 'POST', body: handoff })).json();
const pharmacy = await (await request('/homeopathy', { role: 'pharmacist' })).text();
assert.match(pharmacy, /2 pills.+2 times a day/);
assert.match(pharmacy, /At 9 AM and 6 PM/);
assert.match(pharmacy, /12<!-- --> pills|12 pills/);
assert.match(pharmacy, /Fictional evaluation instructions/);
await request(clinic, { role: 'doctor', method: 'POST', body: { action: 'dispense', id: rxId }, status: 403 });
await request(clinic, { role: 'pharmacist', method: 'POST', body: { action: 'dispense', id: rxId } });
await request(clinic, { role: 'pharmacist', method: 'POST', body: { action: 'dispense', id: rxId }, status: 409 });
await request(clinic, { role: 'doctor', method: 'POST', body: { action: 'finish-visit', id: visitId } });
const { id: presentationVisit } = await (await request(clinic, { role: 'doctor', method: 'POST', body: checkIn })).json();
await request(clinic, { role: 'doctor', method: 'POST', body: { action: 'finish-visit', id: presentationVisit } });
console.log('Homeopathy checked in a patient, sent the doctor’s instructions, dispensed once and completed the visit.');
for (const [role, email, password, path] of [
  ['DOCTOR', 'doctor@medflow.in', 'doctor123', '/doctor'],
  ['RECEPTIONIST', 'receptionist@medflow.in', 'reception123', '/receptionist'],
  ['PHARMACIST', 'pharmacist@medflow.in', 'pharma123', '/pharmacist'],
  ['ADMIN', 'admin@medflow.in', 'admin123', '/admin'],
  ['NURSE', 'nurse@medflow.in', 'nurse123', '/nurse'],
]) {
  const jar = `standard-${role}`;
  await login(jar, email, password, role);
  await request(path, { role: jar });
}
console.log('All five original Calmed module accounts signed in and opened their dashboards.');
