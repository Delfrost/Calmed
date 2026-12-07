import { maxAudioBytes, sampleRate, snapshot, type Segment } from '@/lib/homeopathy-transcript';

export type SpeechUpdate = (segments: Segment[], provisional: string) => void;

export async function speechSocket(ticket: string, update: SpeechUpdate, interrupted: () => void) {
  const ws = new WebSocket(`ws://127.0.0.1:8000/asr?ticket=${encodeURIComponent(ticket)}`);
  let ready = false;
  let finished = false;
  let lines: Segment[] = [];
  let resolveFinal: ((lines: Segment[]) => void) | undefined;
  let rejectFinal: ((reason: Error) => void) | undefined;
  const error = new Error('Speech service disconnected. Retry transcription from the saved audio.');
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { ws.close(); reject(new Error('Speech service did not respond. Start it locally and try again.')); }, 8000);
    function failed() {
      clearTimeout(timeout);
      reject(error);
      rejectFinal?.(error);
      if (ready && !finished) interrupted();
    }
    ws.onclose = failed;
    ws.onmessage = ({ data }) => {
      try {
        const message = JSON.parse(data);
        if (message.type === 'config' && message.useAudioWorklet) {
          clearTimeout(timeout);
          ready = true;
          resolve();
        } else if (message.status === 'error' || message.type === 'error') {
          ws.close();
        } else if (message.type === 'ready_to_stop') {
          finished = true;
          resolveFinal?.(lines);
        } else if (Array.isArray(message.lines)) {
          lines = snapshot(message.lines);
          update(lines, [message.buffer_diarization, message.buffer_transcription].filter(Boolean).join(' '));
        }
      } catch { ws.close(); }
    };
  });
  return {
    send(chunk: ArrayBuffer) {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 524_288) { ws.close(); return; }
      ws.send(chunk);
    },
    finish() {
      return new Promise<Segment[]>((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) { reject(error); return; }
        const timeout = setTimeout(() => { ws.close(); reject(error); }, 180_000);
        resolveFinal = (value) => { clearTimeout(timeout); resolve(value); };
        rejectFinal = (reason) => { clearTimeout(timeout); reject(reason); };
        ws.send(new ArrayBuffer(0));
      });
    },
    close() { finished = true; ws.close(); },
  };
}

export async function openMicrophone(deviceId: string, gain: number, onLevel: (value: number) => void, onChunk: (chunk: ArrayBuffer) => void, onEnded: () => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: { ideal: 1 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: false,
      autoGainControl: false,
      noiseSuppression: true,
    },
  });
  let context: AudioContext | undefined;
  try {
    try { context = new AudioContext({ sampleRate }); }
    catch { context = new AudioContext(); }
    const graph = context;
    await graph.audioWorklet.addModule('/homeopathy-audio.js');
    await graph.resume();
    const node = new AudioWorkletNode(graph, 'calmed-capture', {
      channelCount: 1, channelCountMode: 'explicit', processorOptions: { gain },
    });
    const input = graph.createMediaStreamSource(stream);
    const highPass = graph.createBiquadFilter();
    highPass.type = 'highpass';
    highPass.frequency.value = 65;
    highPass.Q.value = Math.SQRT1_2;
    input.connect(highPass).connect(node).connect(graph.destination);
    const acknowledgements = new Map<string, () => void>();
    node.port.onmessage = ({ data }) => {
      if (typeof data === 'number') onLevel(data);
      else if (data instanceof ArrayBuffer) onChunk(data);
      else acknowledgements.get(data)?.();
    };
    const track = stream.getAudioTracks()[0];
    track.onended = onEnded;
    if (track.readyState === 'ended') throw new DOMException('Microphone disconnected during setup.', 'NotFoundError');
    return {
      label: track.label,
      resume: () => node.port.postMessage('resume'),
      flush: (command: 'pause' | 'finish') => new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timeout); acknowledgements.delete(command); resolve(); };
        const timeout = setTimeout(done, 750);
        acknowledgements.set(command, done);
        node.port.postMessage(command);
      }),
      close() {
        stream.getTracks().forEach((track) => track.stop());
        node.port.close();
        input.disconnect();
        highPass.disconnect();
        node.disconnect();
        void graph.close();
      },
    };
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    if (context) void context.close();
    throw error;
  }
}

export function wav(chunks: ArrayBuffer[], size: number) {
  const header = new DataView(new ArrayBuffer(44));
  for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  }
  header.setUint32(4, size + 36, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, size, true);
  return new Blob([header.buffer, ...chunks], { type: 'audio/wav' });
}

export async function replay(blob: Blob, send: (chunk: ArrayBuffer) => void) {
  if (blob.size <= 44 || blob.size > maxAudioBytes + 44) throw new Error('No usable recording to replay.');
  const bytes = await blob.slice(44).arrayBuffer();
  for (let offset = 0; offset < bytes.byteLength; offset += 16_000) {
    send(bytes.slice(offset, offset + 16_000));
    // Replay at capture speed so a CPU recognizer does not flood its queue.
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
