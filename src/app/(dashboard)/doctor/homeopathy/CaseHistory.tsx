'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Mic } from 'lucide-react';
import { demoExample } from '@/lib/homeopathy-example';
import { defaultReview, maxAudioBytes, quotedText, roles, sampleRate, sections, type ReviewLine, type SavedSession, type Segment, type VoiceSample } from '@/lib/homeopathy-transcript';
import { openMicrophone, replay, speechSocket, wav } from './recording';
import { useCompleteRecording } from './playback';

type Patient = { id: string; firstName: string; lastName: string };
type Mode = 'idle' | 'checking' | 'recording' | 'paused' | 'processing';
type Capture = Awaited<ReturnType<typeof openMicrophone>>;
type Speech = Awaited<ReturnType<typeof speechSocket>>;
const panel = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';
const control = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 disabled:opacity-50';
const primary = 'rounded-md bg-teal-700 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50';
const endpoint = '/api/homeopathy';

function sessionUrl(id: string, action?: string) {
  return `${endpoint}?id=${encodeURIComponent(id)}${action ? `&action=${action}` : ''}`;
}

async function api<T>(url: string, method = 'GET', data?: unknown): Promise<T> {
  const init: RequestInit = { method, cache: 'no-store' };
  if (data instanceof Blob) { init.body = data; init.headers = { 'Content-Type': 'audio/wav' }; }
  else if (data !== undefined) { init.body = JSON.stringify(data); init.headers = { 'Content-Type': 'application/json' }; }
  const response = await fetch(url, init);
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.error ?? 'Calmed could not complete this step. Please retry.');
  }
  return response.json();
}

function clock(sec: number) {
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

function passageTime(sec: number) {
  const centiseconds = Math.round(sec * 100);
  return `${clock(Math.floor(centiseconds / 100))}.${String(centiseconds % 100).padStart(2, '0')}`;
}

export default function CaseHistory({ patients, initialPatient }: { patients: Patient[]; initialPatient?: string }) {
  const [patient, setPatient] = useState(initialPatient ?? patients[0]?.id ?? '');
  const [history, setHistory] = useState<SavedSession[]>([]);
  const [selected, setSelected] = useState<SavedSession | null>(null);
  const [review, setReview] = useState<ReviewLine[]>([]);
  const [live, setLive] = useState<Segment[]>([]);
  const [provisional, setProvisional] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState('');
  const [inputGain, setInputGain] = useState(1);
  const [inputName, setInputName] = useState('');
  const [level, setLevel] = useState(0);
  const [duration, setDuration] = useState(0);
  const [mode, setMode] = useState<Mode>('idle');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [example, setExample] = useState(false);
  const [localAudio, setLocalAudio] = useState<string>();
  const [microphonePreview, setMicrophonePreview] = useState<string>();
  const [voiceSample, setVoiceSample] = useState<Omit<VoiceSample, 'end'> | null>(null);
  const [voiceSamples, setVoiceSamples] = useState<VoiceSample[]>([]);
  const [playbackError, setPlaybackError] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const capture = useRef<Capture | null>(null);
  const socket = useRef<Speech | null>(null);
  const clips = useRef<ArrayBuffer[]>([]);
  const size = useRef(0);
  const pending = useRef<{ id: string; audio: Blob } | null>(null);
  const pendingTranscript = useRef<Segment[] | null>(null);
  const objectUrl = useRef<string | undefined>(undefined);
  const microphonePreviewUrl = useRef<string | undefined>(undefined);
  const microphoneCheckTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestVoiceSamples = useRef<VoiceSample[]>([]);
  const active = useRef(false);
  const mounted = useRef(false);
  const operation = useRef(false);
  const afterOperation = useRef<(() => void) | null>(null);

  function refreshInputs() {
    const media = navigator.mediaDevices;
    if (!media) return;
    void media.enumerateDevices().then((entries) => {
      if (mounted.current) setDevices(entries.filter((entry) => entry.kind === 'audioinput'));
    }).catch(() => {});
  }

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    refreshInputs();
    media.addEventListener('devicechange', refreshInputs);
    return () => media.removeEventListener('devicechange', refreshInputs);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      capture.current?.close();
      socket.current?.close();
      clearTimeout(microphoneCheckTimer.current);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      if (microphonePreviewUrl.current) URL.revokeObjectURL(microphonePreviewUrl.current);
    };
  }, []);

  useEffect(() => {
    let ignore = false;
    api<SavedSession[]>(`${endpoint}?patient=${encodeURIComponent(patient)}`)
      .then((items) => { if (!ignore) setHistory(items); })
      .catch((problem: Error) => { if (!ignore) setError(problem.message); });
    return () => { ignore = true; };
  }, [patient]);

  const unlocked = mode === 'idle' && !busy;
  const missingDevice = !!device && (devices.length === 0 || devices.some((entry) => !!entry.label)) &&
    !devices.some((entry) => entry.deviceId === device);
  const unsavedReview = !example && !!selected?.review && JSON.stringify(review) !== JSON.stringify(selected.review);
  const warnOnExit = !!localAudio || mode === 'recording' || mode === 'paused' || unsavedReview;
  useEffect(() => {
    if (!warnOnExit) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [warnOnExit]);
  const lines = example ? demoExample.transcript : selected?.transcript ?? live;
  const soundSource = example ? `${endpoint}?action=example` : localAudio ??
    (selected?.hasAudio ? sessionUrl(selected.id, 'audio') : undefined);
  const playback = useCompleteRecording(soundSource);
  const clearAudio = () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = undefined;
    setLocalAudio(undefined);
  };

  function select(session: SavedSession | null, hasAudio = session?.hasAudio ?? false) {
    setSelected(session && { ...session, hasAudio });
    setReview(session?.review ?? []);
    setLive([]);
    setProvisional('');
    setDuration(0);
    setExample(false);
    setVoiceSample(null);
    setVoiceSamples([]);
    latestVoiceSamples.current = [];
    setPlaybackError('');
    clearAudio();
    pending.current = null;
    pendingTranscript.current = null;
  }

  async function run(task: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await task(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : 'An unexpected error occurred.'); }
    finally {
      operation.current = false;
      setBusy(false);
      const next = afterOperation.current;
      afterOperation.current = null;
      next?.();
    }
  }

  function stopMic() {
    capture.current?.close();
    capture.current = null;
    setLevel(0);
  }

  function playFrom(seconds: number) {
    const player = audio.current;
    if (!player) return;
    setPlaybackError('');
    if (player.readyState >= HTMLMediaElement.HAVE_METADATA) player.currentTime = seconds;
    else player.addEventListener('loadedmetadata', () => { player.currentTime = seconds; }, { once: true });
    void player.play().catch(() => setPlaybackError('Playback could not start. Try the play button again.'));
  }

  async function getMic(onChunk: (chunk: ArrayBuffer) => void, onEnded: () => void, monitor: (peak: number) => void = setLevel) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires the local Calmed URL.');
    try {
      const mic = await openMicrophone(device, inputGain, monitor, onChunk, onEnded);
      if (!mounted.current) { mic.close(); throw new Error('The recording screen closed.'); }
      capture.current = mic;
      setInputName(mic.label);
      refreshInputs();
      return mic;
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === 'NotAllowedError') {
        throw new Error('Microphone access was denied. Allow it in the browser and try again.');
      }
      if (problem instanceof DOMException && ['NotFoundError', 'OverconstrainedError', 'NotReadableError'].includes(problem.name)) {
        throw new Error('The selected microphone is unavailable. Reconnect it or choose another microphone, then try again.');
      }
      throw problem;
    }
  }

  function testMic() {
    void run(async () => {
      if (microphonePreviewUrl.current) URL.revokeObjectURL(microphonePreviewUrl.current);
      microphonePreviewUrl.current = undefined;
      setMicrophonePreview(undefined);
      const sample: ArrayBuffer[] = [];
      let byteLength = 0;
      let loudest = 0;
      const mic = await getMic((chunk) => { sample.push(chunk); byteLength += chunk.byteLength; }, () => {
        clearTimeout(microphoneCheckTimer.current);
        stopMic();
        setMode('idle');
        setError('Microphone disconnected. Select an input and try again.');
      }, (peak) => { loudest = Math.max(loudest, peak); setLevel(peak); });
      mic.resume();
      setMode('checking');
      setNotice('Speak from both seats for eight seconds, then listen to the sample.');
      microphoneCheckTimer.current = setTimeout(() => {
        void run(async () => {
          if (capture.current !== mic) return;
          await mic.flush('finish');
          stopMic();
          setMode('idle');
          if (!byteLength) throw new Error('The microphone did not capture audio. Select an input and try again.');
          microphonePreviewUrl.current = URL.createObjectURL(wav(sample, byteLength));
          setMicrophonePreview(microphonePreviewUrl.current);
          setNotice(loudest >= 0.98 ? 'The sample clipped. Lower the input boost or Windows microphone level, then check again.' :
            loudest < 0.06 ? 'The sample is very quiet. Move the microphone closer or try a small input boost.' :
              'Listen to the sample. Both voices should be clear at a similar volume.');
        });
      }, 8000);
    });
  }

  const updateLive = (segments: Segment[], buffer: string) => { setLive(segments); setProvisional(buffer); };
  const serviceInterrupted = () => setError('Speech service disconnected. Calmed is keeping the audio. Finish and retry transcription.');
  async function connect(id: string) {
    const { ticket } = await api<{ ticket: string }>(sessionUrl(id, 'ticket'), 'POST');
    return speechSocket(ticket, updateLive, serviceInterrupted);
  }
  async function refresh() {
    setHistory(await api<SavedSession[]>(`${endpoint}?patient=${encodeURIComponent(patient)}`));
  }
  async function persistTranscript(id: string, transcript: Segment[]) {
    pendingTranscript.current = transcript;
    const saved = await api<SavedSession>(sessionUrl(id, 'transcript'), 'POST', {
      transcript, voiceSamples: latestVoiceSamples.current,
    }).catch(async (error) => {
      const current = await api<SavedSession>(sessionUrl(id)).catch(() => null);
      if (current?.transcript) return current;
      throw error;
    });
    select(saved, true);
    await refresh();
    setNotice(transcript.length ? 'Recording saved. Confirm speakers and review the case history.' : 'Recording saved. No speech was recognized.');
  }

  function markVoice(role: VoiceSample['role']) {
    const at = size.current / (sampleRate * 2);
    if (!voiceSample) {
      setVoiceSample({ role, start: at });
      setError('');
      setNotice(`Only the ${role.toLowerCase()} should speak now. Say “I’m doing the microphone check. Can you hear me clearly?” Then save the sample.`);
      return;
    }
    if (at - voiceSample.start < 3 || at - voiceSample.start > 15) {
      setVoiceSample(null);
      setError('Use three to fifteen seconds of speech from one person and try the sample again.');
      return;
    }
    const samples = [...voiceSamples, { ...voiceSample, end: at }];
    latestVoiceSamples.current = samples;
    setVoiceSamples(samples);
    setVoiceSample(null);
    setError('');
    setNotice(`${role} voice sample marked. ${voiceSamples.length ? 'Start the consultation.' : 'Mark the other voice, then start the consultation.'}`);
  }

  async function finish(id: string) {
    if (!active.current) return;
    active.current = false;
    setMode('processing');
    try {
      await capture.current?.flush('finish');
      stopMic();
      if (!size.current) throw new Error('No audio captured. Check the microphone and start again.');
      const recording = wav(clips.current, size.current);
      pending.current = { id, audio: recording };
      clearAudio();
      objectUrl.current = URL.createObjectURL(recording);
      setLocalAudio(objectUrl.current);
      // Keep the capture recoverable even if recognition fails while draining.
      const final = socket.current?.finish();
      void final?.catch(() => {});
      await api(sessionUrl(id, 'audio'), 'PUT', recording);
      setSelected((current) => current && { ...current, hasAudio: true });
      if (!final) throw new Error('Recording saved. Retry transcription when the local service is available.');
      await persistTranscript(id, await final);
    } finally {
      socket.current?.close();
      socket.current = null;
      stopMic();
      clips.current = [];
      setMode('idle');
      setProvisional('');
    }
  }

  function start() {
    void run(async () => {
      if (pending.current) throw new Error('Retry or delete the current recording before starting a new one.');
      select(null);
      size.current = 0;
      clips.current = [];
      let created: SavedSession | null = null;
      try {
        const mic = await getMic((chunk) => {
          const remaining = maxAudioBytes - size.current;
          if (!remaining) return;
          const part = chunk.byteLength > remaining ? chunk.slice(0, remaining) : chunk;
          clips.current.push(part);
          size.current += part.byteLength;
          setDuration(size.current / (sampleRate * 2));
          socket.current?.send(part);
          if (size.current === maxAudioBytes && created) {
            const id = created.id;
            void run(() => finish(id));
          }
        }, () => {
          if (created && active.current) {
            const id = created.id;
            const interrupted = () => void run(async () => {
              await finish(id);
              setNotice('Microphone disconnected. Review the audio captured so far.');
            });
            if (operation.current) afterOperation.current = interrupted;
            else interrupted();
          } else if (!active.current) {
            stopMic();
          }
        });
        created = await api<SavedSession>(`${endpoint}?patient=${encodeURIComponent(patient)}`, 'POST');
        setSelected({ ...created, hasAudio: false });
        socket.current = await connect(created.id);
        if (!mounted.current || capture.current !== mic) throw new Error('The microphone is no longer available.');
        active.current = true;
        mic.resume();
        setMode('recording');
      } catch (problem) {
        stopMic();
        socket.current?.close();
        socket.current = null;
        if (created) {
          await api(sessionUrl(created.id), 'DELETE').catch(() => {});
          select(null);
        }
        throw problem;
      }
    });
  }

  function retry() {
    if (!selected) return;
    const id = selected.id;
    void run(async () => {
      setMode('processing');
      setLive([]);
      try {
        let recording = pending.current?.audio;
        if (!recording) {
          const response = await fetch(sessionUrl(id, 'audio'), { cache: 'no-store' });
          if (!response.ok) throw new Error('No saved audio is available for retry.');
          recording = await response.blob();
        } else {
          await api(sessionUrl(id, 'audio'), 'PUT', recording);
          setSelected((current) => current && { ...current, hasAudio: true });
        }
        if (pendingTranscript.current) { await persistTranscript(id, pendingTranscript.current); return; }
        socket.current = await connect(id);
        await replay(recording, socket.current.send);
        await persistTranscript(id, await socket.current.finish());
      } finally {
        socket.current?.close();
        socket.current = null;
        setMode('idle');
        setProvisional('');
      }
    });
  }

  function save(approve: boolean) {
    if (!selected) return;
    void run(async () => {
      const saved = await api<SavedSession>(sessionUrl(selected.id), 'PATCH', { review, approve, revision: selected.revision });
      select(saved, true);
      await refresh();
      setNotice(approve ? 'Case history approved.' : 'Review saved.');
    });
  }

  function draft() {
    if (!selected) return;
    void run(async () => {
      const result = await api<{ review: ReviewLine[] }>(sessionUrl(selected.id, 'draft'), 'POST', { review });
      setReview(result.review);
      setNotice('AI draft ready. Check all passages and exclusions before approving.');
    });
  }

  function reset() {
    if (!selected || !window.confirm('Delete this demo case history and its recording?')) return;
    void run(async () => {
      await api(sessionUrl(selected.id), 'DELETE');
      select(null);
      await refresh();
      setNotice('Demo session deleted.');
    });
  }

  function changeLine(id: number, edit: Partial<ReviewLine>) {
    setReview((current) => current.map((entry) => entry.id === id ? { ...entry, ...edit } : entry));
  }

  function renderPassages(items: Segment[], render: (line: Segment) => ReactNode) {
    return items.map((line) => <li key={line.id}>{render(line)}</li>);
  }

  const labels = [...new Set(lines.map((line) => line.speaker))].filter((speaker) => speaker > 0);
  const reviewable = !!selected?.transcript?.length && !selected.approvedAt && !example && unlocked;
  const changingPatient = !unlocked || !!localAudio || unsavedReview;
  const visibleReview = !example && !selected?.transcript && voiceSamples.length ? defaultReview(live, voiceSamples) : review;
  const byId = new Map(visibleReview.map((entry) => [entry.id, entry]));

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-12">
      <div>
        <p className="text-sm font-semibold text-teal-700">Jeevandeep Foundation · Demo</p>
        <h1 className="text-2xl font-bold text-slate-900">Homeopathy case history</h1>
        <p className="mt-1 text-sm text-slate-600">Use a fictional consultation with two consenting participants.</p>
      </div>
      <section className={panel} aria-label="Patient and consultation">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm font-semibold">Demo patient
            <select className={control} value={patient} disabled={changingPatient} onChange={(event) => {
              setPatient(event.target.value); setHistory([]); select(null);
            }}>
              {!patients.length && <option value="">Run the demo seed to add patients</option>}
              {patients.map((entry) => <option key={entry.id} value={entry.id}>{entry.firstName} {entry.lastName}</option>)}
            </select>
          </label>
          <button className={control} disabled={changingPatient} onClick={() => {
            select(null); setExample(true); setReview(demoExample.review); setError(''); setNotice('');
          }}>Open prerecorded example</button>
          {!example && selected && <button className={control} disabled={!unlocked} onClick={reset}>Delete demo session</button>}
          {example && <button className={control} onClick={() => select(null)}>Close example</button>}
        </div>
        {history.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer font-medium">Previous sessions</summary>
            <ul className="mt-2 flex flex-wrap gap-2">
              {history.map((entry) => <li key={entry.id}>
                <button className={control} disabled={changingPatient} onClick={() => void run(async () => {
                  select(await api<SavedSession>(sessionUrl(entry.id)));
                })}>{new Date(entry.createdAt).toLocaleString()} · {entry.approvedAt ? 'Approved' : 'Draft'}</button>
              </li>)}
            </ul>
          </details>
        )}
      </section>
      {!example ? <section className={panel} aria-label="Microphone controls">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm font-semibold">Microphone
            <select className={control} value={device} disabled={!unlocked} onChange={(event) => setDevice(event.target.value)}>
              <option value="">System default</option>
              {missingDevice && <option value={device}>Selected microphone disconnected</option>}
              {devices.filter(({ deviceId }) => deviceId && !['default', 'communications'].includes(deviceId)).map((entry, i) =>
                <option key={entry.deviceId} value={entry.deviceId}>{entry.label || `Input ${i + 1}`}</option>
              )}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">Input boost
            <select className={control} value={inputGain} disabled={!unlocked} onChange={(event) => setInputGain(Number(event.target.value))}>
              <option value={1}>Off</option>
              <option value={2}>+6 dB</option>
              <option value={4}>+12 dB</option>
            </select>
          </label>
          {mode === 'checking' ? <button className={control} onClick={() => {
            clearTimeout(microphoneCheckTimer.current); stopMic(); setMode('idle'); setNotice('Microphone check cancelled.');
          }}>Cancel check</button> :
            <button className={control} disabled={!unlocked} onClick={testMic}>Check microphone</button>}
          <button className={primary} disabled={changingPatient || !patient || selected?.transcript === null && !!selected.hasAudio} onClick={start}>Start recording</button>
          {mode === 'recording' && <button className={control} disabled={busy || !!voiceSample} onClick={() => void run(async () => {
            await capture.current?.flush('pause'); setMode('paused');
          })}>Pause</button>}
          {mode === 'paused' && <button className={control} onClick={() => { capture.current?.resume(); setMode('recording'); }}>Resume</button>}
          {(mode === 'recording' || mode === 'paused') && selected && (
            <button className={primary} disabled={busy || !!voiceSample} onClick={() => void run(() => finish(selected.id))}>Finish</button>
          )}
          {unlocked && selected && (localAudio || selected.hasAudio && !selected.transcript) &&
            <button className={primary} onClick={retry}>Retry transcription</button>}
        </div>
        {microphonePreview && <div className="mt-3">
          <p className="text-sm font-semibold">Microphone check playback</p>
          <audio className="mt-1 w-full" src={microphonePreview} controls aria-label="Microphone check playback" />
        </div>}
        {mode === 'recording' && voiceSamples.length < 2 && <div className="mt-3 space-y-2 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">
          <p>Before the consultation, optionally sample each voice so Calmed can suggest Doctor and Patient labels.</p>
          <div className="flex flex-wrap gap-2">
            {voiceSample ? <>
              <button className={control} onClick={() => markVoice(voiceSample.role)}>Save {voiceSample.role.toLowerCase()} sample</button>
              <button className={control} onClick={() => { setVoiceSample(null); setNotice('Voice sample cancelled.'); }}>Cancel sample</button>
            </> : <>
              {!voiceSamples.some((sample) => sample.role === 'Doctor') && (
                <button className={control} onClick={() => markVoice('Doctor')}>Sample doctor voice</button>
              )}
              {!voiceSamples.some((sample) => sample.role === 'Patient') && (
                <button className={control} onClick={() => markVoice('Patient')}>Sample patient voice</button>
              )}
            </>}
          </div>
        </div>}
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-700">
          <Mic size={16} aria-hidden />
          <label className="flex items-center gap-2">Input level <meter value={Math.min(level, 1)} max={1} /></label>
          {inputName && <span>{inputName}</span>}
          {level >= 0.97 && <span className="text-amber-800">Input clipping</span>}
          <span className="font-mono">{clock(duration)}</span>
          <span role="status">{mode === 'processing' ? 'Processing recording…' : mode === 'checking' ? 'Checking input' : mode === 'recording' ? 'Recording' : mode === 'paused' ? 'Paused' : busy ? 'Working…' : 'Ready'}</span>
        </div>
      </section> : <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Prerecorded example · fictional Hindi and English dialogue with two synthetic voices</p>}
      {notice && <p role="status" className="rounded-md bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
      {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {(soundSource || lines.length > 0 || provisional) && (
        <section className={panel} aria-label="Transcript">
          <h2 className="text-lg font-bold">Transcript</h2>
          {playback.url && <>
            <button className={control + ' mt-2'} onClick={() => playFrom(0)}>Play full recording</button>
            <audio className="my-3 w-full" key={playback.url} ref={audio} src={playback.url} controls preload="auto" aria-label="Consultation recording"
              onError={() => setPlaybackError('The audio player could not open this recording. Reopen the session to try again.')} />
          </>}
          {soundSource && !playback.url && !playback.error && <p role="status" className="my-3 text-sm">Loading full recording…</p>}
          {(playback.error || playbackError) && <p role="alert" className="my-3 text-sm text-red-800">{playback.error || playbackError}</p>}
          {reviewable && labels.length > 0 && <div className="my-3 flex flex-wrap gap-3">
            {labels.map((speaker) => {
              const values = lines.filter((line) => line.speaker === speaker).map((line) => byId.get(line.id)?.speaker);
              const value = values.every((entry) => entry === values[0]) ? values[0] : '';
              return <label className="flex items-center gap-2 text-sm" key={speaker}>Speaker {speaker}
                <select className={control} value={value} onChange={(event) => {
                  const assigned = event.target.value as ReviewLine['speaker'];
                  const ids = new Set(lines.filter((line) => line.speaker === speaker).map((line) => line.id));
                  setReview((current) => current.map((entry) => ids.has(entry.id) ? { ...entry, speaker: assigned } : entry));
                }}>
                  <option disabled value="">Mixed</option>
                  {roles.map((role) => <option key={role}>{role}</option>)}
                </select>
              </label>;
            })}
          </div>}
          <ol className="max-h-[40rem] divide-y divide-slate-200 overflow-auto">
            {renderPassages(lines, (line) => {
              const entry = byId.get(line.id);
              return <div className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <button className={control} disabled={!playback.url} aria-label={`Play at ${passageTime(line.start)}`} onClick={() => playFrom(line.start)}>{passageTime(line.start)}–{passageTime(line.end)}</button>
                  <span className="font-medium text-slate-700">{entry?.speaker && entry.speaker !== 'Unconfirmed' ? entry.speaker : line.speaker > 0 ? `Speaker ${line.speaker}` : 'Unclear speaker'}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm text-slate-900">{line.text}</p>
                {entry?.correction && !reviewable && <p className="text-sm text-teal-900">Reviewed wording · {entry.correction}</p>}
                {entry && reviewable && <details open={entry.section === null || !!entry.correction || undefined}>
                  <summary className="cursor-pointer text-sm font-semibold text-teal-800">{entry.section === null ? 'Excluded · review or restore' : 'Review this passage'}</summary>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <label className="grid gap-1 text-xs">Speaker
                      <select className={control} value={entry.speaker} onChange={(event) => changeLine(line.id, { speaker: event.target.value as ReviewLine['speaker'] })}>
                        {roles.map((role) => <option key={role}>{role}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs">Case history section
                      <select className={control} value={entry.section ?? ''} onChange={(event) => changeLine(line.id, { section: event.target.value === '' ? null : Number(event.target.value) })}>
                        <option value="">Excluded</option>
                        {sections.map((section, i) => <option key={section} value={i}>{section}</option>)}
                      </select>
                    </label>
                    <label className="grid min-w-48 flex-1 gap-1 text-xs">Corrected wording
                      <input className={control} value={entry.correction ?? ''} placeholder="Keep original wording" maxLength={4000}
                        onChange={(event) => changeLine(line.id, { correction: event.target.value || null })} />
                    </label>
                  </div>
                </details>}
              </div>;
            })}
          </ol>
          {provisional && <p className="mt-3 text-sm italic text-slate-500">Listening… {provisional}</p>}
        </section>
      )}
      {review.length > 0 && <section className={panel} aria-label="Case history">
        <h2 className="text-lg font-bold">{selected?.approvedAt ? 'Approved case history' : 'Case history draft'}</h2>
        {selected?.transcript && !selected.approvedAt && !example && <div className="my-3 flex flex-wrap gap-2">
          <button className={control} disabled={!reviewable} onClick={draft}>Organize with AI</button>
          <button className={control} disabled={!reviewable} onClick={() => save(false)}>Save review</button>
          <button className={primary} disabled={!reviewable} onClick={() => save(true)}>Approve case history</button>
        </div>}
        {sections.map((section, i) => {
          const kept = lines.filter((line) => byId.get(line.id)?.section === i);
          return kept.length > 0 && <div className="mt-4" key={section}>
            <h3 className="font-semibold">{section}</h3>
            <ol className="mt-1 space-y-2 text-sm">
              {renderPassages(kept, (line) => <p className="whitespace-pre-wrap"><span className="font-medium">{byId.get(line.id)?.speaker}:</span> {quotedText(line, byId.get(line.id))}</p>)}
            </ol>
          </div>;
        })}
        {review.some((entry) => entry.section === null) && <details className="mt-4">
          <summary className="cursor-pointer font-semibold">Excluded passages ({review.filter((entry) => entry.section === null).length})</summary>
          <ol className="mt-2 space-y-2 text-sm">{renderPassages(lines.filter((line) => byId.get(line.id)?.section === null), (line) =>
            <div className="flex flex-wrap items-center gap-2">
              <span>{clock(line.start)} · {quotedText(line, byId.get(line.id))}</span>
              {reviewable && <button className={control} onClick={() => changeLine(line.id, { section: sections.length - 1 })}>Restore</button>}
            </div>
          )}</ol>
        </details>}
      </section>}
    </div>
  );
}
