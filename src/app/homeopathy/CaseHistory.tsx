'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Mic } from 'lucide-react';
import { demoExampleFor } from '@/lib/homeopathy-example';
import { consultationOnly, labelSpeakerTrack, maxAudioBytes, quotedText, roles, sampleRate, sections, type ReviewLine, type SavedSession, type Segment, type VoiceSample } from '@/lib/homeopathy-transcript';
import { openMicrophone, replay, speechSocket, wav } from './recording';
import { useCompleteRecording } from './playback';
import { FinishVisit, MedicineInstructions, type DemoPatient, type Medicine, type Visit } from './ClinicDesk';

type Mode = 'idle' | 'checking' | 'recording' | 'paused' | 'processing';
type Capture = Awaited<ReturnType<typeof openMicrophone>>;
type Speech = Awaited<ReturnType<typeof speechSocket>>;
const panel = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';
const control = 'min-h-11 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 disabled:opacity-50';
const primary = 'min-h-11 rounded-md bg-teal-700 px-4 py-2.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-50';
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

export default function CaseHistory({ patients, initialPatient, visits, medicines }: {
  patients: DemoPatient[]; initialPatient?: string; visits: Visit[]; medicines: Medicine[];
}) {
  const [patient, setPatient] = useState(initialPatient ?? patients[0]?.id ?? '');
  const [history, setHistory] = useState<SavedSession[]>([]);
  const [selected, setSelected] = useState<SavedSession | null>(null);
  const [review, setReview] = useState<ReviewLine[]>([]);
  const [live, setLive] = useState<Segment[]>([]);
  const [liveRolesVerified, setLiveRolesVerified] = useState(false);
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
  const [skipVoiceSamples, setSkipVoiceSamples] = useState(false);
  const [consultationStarted, setConsultationStarted] = useState(false);
  const [calibrationSeconds, setCalibrationSeconds] = useState(0);
  const calibrationOffset = useRef(0);
  const started = useRef(false);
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
  const verifiedSpeakerRoles = useRef(false);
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
  const demoExample = demoExampleFor(patient);
  const consultation = consultationOnly(live, voiceSamples, calibrationSeconds, liveRolesVerified);
  const lines: Segment[] = example ? demoExample?.transcript ?? [] : selected?.transcript ?? (consultationStarted ? consultation.transcript : []);
  const soundSource = example ? `${endpoint}?action=example&patient=${encodeURIComponent(patient)}` : localAudio ??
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
    setLiveRolesVerified(false);
    setProvisional('');
    setDuration(0);
    setExample(false);
    setVoiceSample(null);
    setVoiceSamples([]);
    setSkipVoiceSamples(false);
    setConsultationStarted(false);
    setCalibrationSeconds(0);
    calibrationOffset.current = 0;
    started.current = false;
    latestVoiceSamples.current = [];
    verifiedSpeakerRoles.current = false;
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

  const updateLive = (segments: Segment[], buffer: string, verified = false) => { verifiedSpeakerRoles.current = verified; setLiveRolesVerified(verified); setLive(segments); setProvisional(buffer); };
  const serviceInterrupted = () => setError('Speech service disconnected. Calmed is keeping the audio. Finish and retry transcription.');
  async function connect(id: string) {
    const { ticket } = await api<{ ticket: string }>(sessionUrl(id, 'ticket'), 'POST');
    return speechSocket(ticket, updateLive, serviceInterrupted, (message) => setError((current) => current ? `${current} ${message}` : message));
  }
  async function refresh() {
    setHistory(await api<SavedSession[]>(`${endpoint}?patient=${encodeURIComponent(patient)}`));
  }
  async function persistTranscript(id: string, transcript: Segment[]) {
    pendingTranscript.current = transcript;
    const saved = await api<SavedSession>(sessionUrl(id, 'transcript'), 'POST', {
      transcript, voiceSamples: latestVoiceSamples.current,
      calibrationSeconds: calibrationOffset.current,
      verifiedSpeakerRoles: verifiedSpeakerRoles.current,
    }).catch(async (error) => {
      const current = await api<SavedSession>(sessionUrl(id)).catch(() => null);
      if (current?.transcript?.length) return current;
      throw error;
    });
    select(saved, true);
    await refresh();
    setNotice(transcript.length ? 'Recording saved. Listen and confirm who spoke before approving.' : 'Recording saved. No speech was recognized.');
  }

  async function markVoice(role: VoiceSample['role']) {
    if (voiceSample) {
      await capture.current?.flush('pause');
      setMode('paused');
    }
    const at = size.current / (sampleRate * 2);
    if (!voiceSample) {
      setVoiceSample({ role, start: at });
      setError('');
      setNotice(`Only the ${role.toLowerCase()} should speak now for six to ten seconds. Say “I’m doing the microphone check. Can you hear me clearly? This is how I normally speak in a conversation.” Then save the sample.`);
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
    if (samples.length === 2 && socket.current) {
      setNotice('Checking whether the two voices can be distinguished…');
      const result = await socket.current.enroll(samples, at);
      if (!result.separable) {
        setError(result.warnings.join(' '));
        setNotice('Samples captured. Record clearer samples from two people, or review speaker roles manually.');
        return;
      }
    }
    setNotice(`${role} voice registered for this session. ${voiceSamples.length ? 'Press Begin consultation when ready.' : 'Next, register the patient.'}`);
  }

  async function beginConsultation() {
    await capture.current?.flush('pause');
    // End the recognizer's setup utterance before the first consultation words.
    // These silent frames are discarded with the calibration audio.
    const boundary = new ArrayBuffer(sampleRate * 2 * 6);
    clips.current.push(boundary);
    size.current += boundary.byteLength;
    for (let offset = 0; offset < boundary.byteLength; offset += 16000) socket.current?.send(boundary.slice(offset, offset + 16000));
    const offset = size.current / (sampleRate * 2);
    calibrationOffset.current = offset;
    setCalibrationSeconds(offset);
    setConsultationStarted(true);
    started.current = true;
    setProvisional('');
    capture.current?.resume();
    setMode('recording');
    setNotice('Consultation recording started. The voice setup stays outside the saved recording and case history.');
  }

  async function finish(id: string) {
    if (!active.current) return;
    active.current = false;
    setMode('processing');
    try {
      await capture.current?.flush('finish');
      stopMic();
      if (!started.current) {
        await api(sessionUrl(id), 'DELETE');
        select(null);
        setNotice('Voice setup ended. No consultation was saved.');
        return;
      }
      if (size.current <= calibrationOffset.current * sampleRate * 2) throw new Error('No consultation captured. Begin the consultation before finishing.');
      const recording = wav(clips.current, size.current);
      pending.current = { id, audio: recording };
      clearAudio();
      const skip = Math.round(calibrationOffset.current * sampleRate) * 2;
      const consultationAudio = recording.slice(44 + skip);
      objectUrl.current = URL.createObjectURL(wav([await consultationAudio.arrayBuffer()], consultationAudio.size));
      setLocalAudio(objectUrl.current);
      // Keep the capture recoverable even if recognition fails while draining.
      const final = socket.current?.finish(latestVoiceSamples.current, calibrationOffset.current);
      void final?.catch(() => {});
      await api(sessionUrl(id, 'audio') + `&calibrationSeconds=${calibrationOffset.current}`, 'PUT', recording);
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
        setMode('paused');
        setNotice('Register both voices, then begin the consultation.');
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
          calibrationOffset.current = 0;
          latestVoiceSamples.current = [];
        } else {
          await api(sessionUrl(id, 'audio') + `&calibrationSeconds=${calibrationOffset.current}`, 'PUT', recording);
          setSelected((current) => current && { ...current, hasAudio: true });
        }
        if (pendingTranscript.current?.length) { await persistTranscript(id, pendingTranscript.current); return; }
        socket.current = await connect(id);
        await replay(recording, socket.current.send);
        await persistTranscript(id, await socket.current.finish(latestVoiceSamples.current, calibrationOffset.current));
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
    setReview((current) => current.map((entry) => entry.id === id ? { ...entry, ...edit,
      ...('correction' in edit && entry.textConfirmed !== undefined ? { textConfirmed: false } : {}) } : entry));
  }

  function renderPassages(items: Segment[], render: (line: Segment) => ReactNode) {
    return items.map((line) => <li key={line.id}>{render(line)}</li>);
  }

  const labels = [...new Set(lines.map((line) => line.speaker))].filter((speaker) => speaker > 0);
  const reviewable = !!selected?.transcript?.length && !selected.approvedAt && !example && unlocked;
  const needsTranscription = !!selected?.hasAudio && !selected.transcript?.length;
  const changingPatient = !unlocked || !!localAudio || unsavedReview;
  const visit = visits.find(({ patientId }) => patientId === patient);
  const needsVoiceReview = review.some((entry) => entry.section !== null && entry.speaker === 'Unconfirmed');
  const wordingChecks = new Set(lines.filter((line) => line.requiresReview).map((line) => line.id));
  const needsWordingReview = review.some((entry) => entry.section !== null && wordingChecks.has(entry.id) && entry.textConfirmed !== true);
  const visibleReview = !example && !selected?.transcript && consultationStarted ? consultation.review : review;
  const byId = new Map(visibleReview.map((entry) => [entry.id, entry]));

  return (
    <div className="space-y-4 pb-10">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 sm:text-3xl">Consultation</h1>
        <p className="mt-1 text-slate-700">Choose a patient, record the visit, then review who said what.</p>
      </div>
      <section className={panel} aria-label="Patient and consultation">
        <h2 className="mb-3 text-lg font-bold">1. Choose a patient</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm font-semibold">Demo patient
            <select className={control} value={patient} disabled={changingPatient} onChange={(event) => {
              setPatient(event.target.value); setHistory([]); select(null);
            }}>
              {!patients.length && <option value="">Run the demo seed to add patients</option>}
              {patients.map((entry) => <option key={entry.id} value={entry.id}>{entry.firstName} {entry.lastName}{visits.some(({ patientId }) => patientId === entry.id) ? ' · Waiting' : ''}</option>)}
            </select>
          </label>
          {!example && demoExample && <button className={control} disabled={changingPatient} onClick={() => {
            select(null); setExample(true); setReview(demoExample.review); setError(''); setNotice('');
          }}>Open prerecorded example</button>}
          {!example && selected?.transcript && <button className={control} disabled={changingPatient} onClick={() => select(null)}>New recording</button>}
          {example && <button className={control} onClick={() => select(null)}>Close example</button>}
        </div>
        {(history.length > 0 || selected) && (
          <details className="mt-4">
            <summary className="cursor-pointer font-medium">Previous sessions</summary>
            <ul className="mt-2 flex flex-wrap gap-2">
              {history.map((entry) => <li key={entry.id}>
                <button className={control} disabled={changingPatient} onClick={() => void run(async () => {
                  select(await api<SavedSession>(sessionUrl(entry.id)));
                })}>{new Date(entry.createdAt).toLocaleString()} · {entry.approvedAt ? 'Approved' : 'Draft'}</button>
              </li>)}
            </ul>
            {!example && selected && <button className={control + ' mt-2'} disabled={!unlocked} onClick={reset}>Delete demo session</button>}
          </details>
        )}
      </section>
      {!example && !selected?.transcript?.length && <section className={panel} aria-label="Microphone controls">
        <h2 className="mb-3 text-lg font-bold">2. Record the visit</h2>
        <div className="flex flex-wrap items-center gap-2">
          {unlocked && !localAudio && !needsTranscription &&
            <button className={primary} disabled={changingPatient || !patient} onClick={start}><Mic size={17} className="mr-1 inline" aria-hidden /> Start recording</button>}
          {mode === 'recording' && consultationStarted && <button className={control} disabled={busy || !!voiceSample} onClick={() => void run(async () => {
            await capture.current?.flush('pause'); setMode('paused');
          })}>Pause</button>}
          {mode === 'paused' && consultationStarted && <button className={control} onClick={() => { capture.current?.resume(); setMode('recording'); }}>Resume</button>}
          {(mode === 'recording' || mode === 'paused') && consultationStarted && selected && (
            <button className={primary} disabled={busy || !!voiceSample} onClick={() => void run(() => finish(selected.id))}>Finish</button>
          )}
          {(mode === 'recording' || mode === 'paused') && !consultationStarted && selected &&
            <button className={control} disabled={busy} onClick={() => void run(() => finish(selected.id))}>Cancel voice setup</button>}
          {unlocked && selected && (localAudio || needsTranscription) &&
            <button className={primary} onClick={retry}>Retry transcription</button>}
          <span role="status" className="text-sm font-medium text-slate-700">{mode === 'processing' ? 'Processing recording…' : mode === 'checking' ? 'Checking input' : !consultationStarted && (mode === 'recording' || mode === 'paused') ? 'Voice setup' : mode === 'recording' ? 'Recording consultation' : mode === 'paused' && consultationStarted ? 'Paused' : busy ? 'Working…' : ''}</span>
          {consultationStarted && <span className="font-mono text-sm">{clock(Math.max(0, duration - calibrationSeconds))}</span>}
        </div>
        <p className="mt-2 text-sm text-slate-600">Speak naturally in Hindi, English, or both. The live text is a draft; finishing checks the complete recording and speaker samples.</p>
        <details className="mt-3" open={mode === 'checking' || !!microphonePreview || undefined}>
          <summary className="cursor-pointer py-2 text-sm font-semibold text-teal-800">Microphone settings</summary>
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
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-700">
            <label className="flex items-center gap-2">Input level <meter value={Math.min(level, 1)} max={1} /></label>
            {inputName && <span>{inputName}</span>}
            {level >= 0.97 && <span className="text-amber-800">Input clipping</span>}
          </div>
          {microphonePreview && <div className="mt-3">
            <p className="text-sm font-semibold">Microphone check playback</p>
            <audio className="mt-1 w-full" src={microphonePreview} controls aria-label="Microphone check playback" />
          </div>}
        </details>
        {(mode === 'recording' || mode === 'paused') && !consultationStarted && <div className="mt-3 space-y-2 rounded-lg bg-teal-50 p-3 text-teal-950">
          <p className="font-semibold">{voiceSample ? `Only the ${voiceSample.role.toLowerCase()} should speak now` : voiceSamples.length === 2 ? 'Both voice samples are ready' : skipVoiceSamples ? 'Ready to begin with manual speaker review' : voiceSamples.length ? 'Now sample the patient’s voice' : 'Help Calmed tell the two voices apart'}</p>
          <p className="text-sm">Use two different people. Each speaks alone for six to ten seconds (three seconds minimum). These samples help identify voices for this visit and are removed from the saved consultation.</p>
          <div className="flex flex-wrap gap-2">
            {voiceSample ? <>
              <button className={control} disabled={busy} onClick={() => void run(() => markVoice(voiceSample.role))}>Save {voiceSample.role.toLowerCase()} sample</button>
              <button className={control} disabled={busy} onClick={() => void run(async () => {
                await capture.current?.flush('pause'); setMode('paused'); setVoiceSample(null); setNotice('Voice sample cancelled.');
              })}>Cancel sample</button>
            </> : <>
              {!skipVoiceSamples && voiceSamples.length < 2 && <button className={control} disabled={busy} onClick={() => void run(async () => {
                capture.current?.resume(); setMode('recording'); await markVoice(voiceSamples.length ? 'Patient' : 'Doctor');
              })}>{voiceSamples.length ? 'Sample patient voice' : 'Sample doctor voice'}</button>}
              {(voiceSamples.length === 2 || skipVoiceSamples) && <button className={primary} disabled={busy} onClick={() => void run(beginConsultation)}>Begin consultation</button>}
              {voiceSamples.length > 0 && selected && <button className={control} disabled={busy} onClick={() => void run(async () => {
                await finish(selected.id); afterOperation.current = start;
              })}>Record samples again</button>}
              {voiceSamples.length < 2 && !skipVoiceSamples && <button className={control} disabled={busy} onClick={() => {
                latestVoiceSamples.current = []; setVoiceSamples([]); setSkipVoiceSamples(true);
              }}>Skip voice samples</button>}
            </>}
          </div>
        </div>}
      </section>}
      {example && <div className="rounded-lg border border-teal-100 bg-teal-50 p-4">
        <h2 className="font-semibold">{demoExample?.title}</h2>
        <p className="mt-1 text-sm text-slate-700">Prerecorded example. The written sample uses देवनागरी for Hindi. Live recordings use Roman letters for Hindi.</p>
      </div>}
      {notice && <p role="status" className="rounded-md bg-teal-50 p-3 text-sm text-teal-900">{notice}</p>}
      {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {(soundSource || lines.length > 0 || provisional) && (
        <section className={panel} aria-label="Transcript">
          <h2 className="text-lg font-bold">{example ? 'Example transcript' : selected?.transcript ? '3. Review the transcript' : 'Live transcript'}</h2>
          {playback.url && <>
            <button className={control + ' mt-2'} onClick={() => playFrom(0)}>Play full recording</button>
            <audio className="my-3 w-full" key={playback.url} ref={audio} src={playback.url} controls preload="auto" aria-label="Consultation recording"
              onError={() => setPlaybackError('The audio player could not open this recording. Reopen the session to try again.')} />
          </>}
          {soundSource && !playback.url && !playback.error && <p role="status" className="my-3 text-sm">Loading full recording…</p>}
          {(playback.error || playbackError) && <p role="alert" className="my-3 text-sm text-red-800">{playback.error || playbackError}</p>}
          {reviewable && <div className="my-3 rounded-lg bg-teal-50 p-3">
            <h3 className="font-semibold">Confirm who spoke</h3>
            <p className="my-1 text-sm text-slate-700">{labels.length < 2
              ? 'Calmed could not separate two voices here. Edit individual lines if both people spoke.'
              : needsVoiceReview ? 'Voice samples did not provide a confident match for every passage. Listen and choose the roles.'
                : 'Listen to each voice and check the suggested roles.'}</p>
            <div className="flex flex-wrap gap-3">
            {labels.map((speaker) => {
              const values = lines.filter((line) => line.speaker === speaker).map((line) => byId.get(line.id)?.speaker);
              const value = values.every((entry) => entry === values[0]) ? values[0] : '';
              const sample = lines.find((line) => line.speaker === speaker && line.end - line.start >= 1) ?? lines.find((line) => line.speaker === speaker);
              return <div key={speaker} className="flex flex-wrap items-end gap-2">
                <button className={control} value={sample?.start ?? 0} disabled={!playback.url}
                  onClick={(event) => playFrom(Number(event.currentTarget.value))}>Hear speaker {speaker}</button>
                {labels.length > 1 && <label className="grid gap-1 text-sm">Speaker {speaker}
                  <select className={control} value={value} onChange={(event) => {
                    const role = event.target.value as ReviewLine['speaker'];
                    setReview((current) => labelSpeakerTrack(current, lines, speaker, role));
                  }}>
                    <option disabled value="">Mixed</option>
                    {roles.map((role) => <option key={role}>{role}</option>)}
                  </select>
                </label>}
              </div>;
            })}
            </div>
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
                {line.requiresReview && entry && <label className="flex items-center gap-2 text-sm font-medium text-amber-900">
                  <input type="checkbox" checked={entry.textConfirmed === true} disabled={!reviewable}
                    onChange={(event) => changeLine(line.id, { textConfirmed: event.target.checked })} />
                  I checked this wording against the recording
                </label>}
                {entry?.correction && !reviewable && <p className="text-sm text-teal-900">Reviewed wording · {entry.correction}</p>}
                {entry && reviewable && <details open={entry.section === null || !!entry.correction || undefined}>
                  <summary className="cursor-pointer py-1 text-sm font-semibold text-teal-800">{entry.section === null ? 'Excluded · review or restore' : 'Edit this line'}</summary>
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
          {provisional && consultationStarted && <p className="mt-3 text-sm italic text-slate-500">Listening… {provisional}</p>}
        </section>
      )}
      {review.length > 0 && <section className={panel} aria-label="Case history">
        <h2 className="text-lg font-bold">{selected?.approvedAt ? 'Approved case history' : 'Case history draft'}</h2>
        {selected?.transcript && !selected.approvedAt && !example && <div className="my-3 flex flex-wrap gap-2">
          <button className={control} disabled={!reviewable} onClick={draft}>Organize with AI</button>
          <button className={control} disabled={!reviewable} onClick={() => save(false)}>Save review</button>
          <button className={primary} disabled={!reviewable || needsVoiceReview || needsWordingReview} onClick={() => save(true)}>Approve case history</button>
        </div>}
        {reviewable && needsVoiceReview && <p className="mt-2 text-sm text-slate-700">Confirm the speaker on each included line before approving.</p>}
        {reviewable && needsWordingReview && <p className="mt-2 text-sm text-amber-900">Replay and check the highlighted wording before approving.</p>}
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
      {!example && unlocked && patient && !localAudio && <details className={panel}>
        <summary className="cursor-pointer py-1 text-lg font-bold">Medicine instructions <span className="text-sm font-normal text-slate-600">optional</span></summary>
        <MedicineInstructions key={patient} patientId={patient} medicines={medicines} />
      </details>}
      {!example && unlocked && !localAudio && visit && <FinishVisit visit={visit} />}
    </div>
  );
}
