"""Serve the pinned WhisperLiveKit app behind local, one-use Calmed tickets."""
import asyncio
import hashlib
import hmac
import json
import logging
import os
import time
from contextlib import asynccontextmanager
from urllib.parse import parse_qs

# CTranslate2 auto-selects CUDA if it sees an NVIDIA GPU, even when the CUDA
# runtime DLLs are missing. CPU is the verified baseline for the Windows demo.
os.environ.setdefault("CUDA_VISIBLE_DEVICES", "-1")
# Keep the diarizer's thread pool from starving the recognizer on a laptop.
os.environ.setdefault("OMP_NUM_THREADS", "4")
os.environ.setdefault("MKL_NUM_THREADS", "4")

import uvicorn
from whisperlivekit import parse_args
from whisperlivekit.basic_server import create_app
from whisperlivekit.timed_objects import Segment
from homeopathy_final import decode_final, decode_passage_final, validate_finalization

secret = os.environ.get("HOMEOPATHY_SPEECH_SECRET", "").encode()
if len(secret) < 32:
    raise SystemExit("Set HOMEOPATHY_SPEECH_SECRET to the same random secret as Calmed.")

origins = {b"http://localhost:3000", b"http://127.0.0.1:3000"}
used = {}
HINGLISH_MODEL = "MSpider3/whisper-hindi2hinglish-swift-ct2"
HINGLISH_REVISION = "484362f23d657c07c2762ce1c52d7b4a7ab49d25"
upstream_segment_dict = Segment.to_dict


def load_cpu_model(self, model_size=None, cache_dir=None, model_dir=None):
    from faster_whisper import WhisperModel
    from whisperlivekit.model_paths import resolve_model_path

    source = str(resolve_model_path(model_dir)) if model_dir is not None else model_size
    if source is None:
        raise ValueError("A local speech model is required.")
    # Match the measured INT8 benchmark; upstream 'auto' uses slow CPU float32.
    return WhisperModel(source, device="cpu", compute_type="int8", cpu_threads=4,
                        download_root=cache_dir)


def diarized_segment_dict(segment):
    data = upstream_segment_dict(segment)
    # WhisperLiveKit 0.2.28 reports unassigned speech as speaker 1. Keep
    # the acoustic uncertainty so it cannot inherit that speaker's role.
    data["speaker"] = int(segment.speaker)
    data["words"] = [{"start": word.start, "end": word.end, "text": word.text}
                     for word in (segment.tokens or []) if isinstance(word.text, str)]
    return data


def authorized(scope):
    if dict(scope["headers"]).get(b"origin") not in origins:
        return False
    try:
        ticket = parse_qs(scope["query_string"].decode("ascii")).get("ticket", [""])[0]
        expires, nonce, signature = ticket.split(".")
        deadline = int(expires)
        now = time.time()
        if not now < deadline <= now + 30 or len(nonce) != 36 or len(signature) != 64:
            return False
        expected = hmac.new(secret, f"{expires}.{nonce}".encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, signature):
            return False
        for key in list(used):
            if used[key] <= now:
                del used[key]
        if nonce in used:
            return False
        used[nonce] = deadline
        return True
    except (ValueError, UnicodeError, TypeError):
        return False


def protect(app, finalize=None, enroll=None, annotate=None):
    async def guarded(scope, receive, send):
        if scope["type"] == "http":
            await send({"type": "http.response.start", "status": 404, "headers": []})
            await send({"type": "http.response.body", "body": b""})
        elif scope["type"] == "websocket":
            if scope["path"] != "/asr" or not authorized(scope):
                await send({"type": "websocket.close", "code": 4403})
                return
            # Strip the browser ticket before forwarding to the recognizer.
            headers = [(name, value) for name, value in scope["headers"] if name != b"authorization"]
            headers.append((b"authorization", b"Bearer " + secret))
            scope = {**scope, "query_string": b"mode=full", "headers": headers}
            received = 0
            pcm = bytearray()
            finalization = None
            draft = []
            enrollment_requests = 0
            live_setup = None
            label_cache = {}
            voice_lock = asyncio.Lock()

            async def bounded_receive():
                nonlocal received, finalization, enrollment_requests, live_setup
                while True:
                    event = await receive()
                    if event.get("text") is not None:
                        try:
                            if finalization is not None or len(event["text"]) > 2048:
                                raise ValueError("Invalid finalization")
                            control = json.loads(event["text"])
                            if isinstance(control, dict) and control.get("type") == "enroll":
                                enrollment_requests += 1
                                if enrollment_requests > 4:
                                    raise ValueError("Too many enrollment requests")
                                setup = validate_finalization({**control, "type": "finalize"}, received / 32000)
                                async with voice_lock:
                                    result = await asyncio.to_thread(enroll, bytes(pcm), setup) if enroll else {"warnings": ["Acoustic voice checking is unavailable. Confirm roles manually."]}
                                    live_setup = setup
                                    label_cache.clear()
                                await send({"type": "websocket.send", "text": json.dumps({"type": "voice_setup", "warnings": result["warnings"], "separable": not result["warnings"]})})
                            else:
                                finalization = validate_finalization(control, received / 32000)
                        except (ValueError, TypeError):
                            return {"type": "websocket.disconnect", "code": 1009}
                        continue
                    chunk = event.get("bytes") or b""
                    received += len(chunk)
                    if received > 19_200_000 or len(chunk) % 2 or (finalization is not None and chunk):
                        return {"type": "websocket.disconnect", "code": 1009}
                    pcm.extend(chunk)
                    return event

            async def final_send(event):
                nonlocal draft
                if event["type"] == "websocket.send" and event.get("text"):
                    message = json.loads(event["text"])
                    if isinstance(message.get("lines"), list):
                        draft = message["lines"]
                        if annotate and live_setup:
                            async with voice_lock:
                                labeled = await asyncio.to_thread(annotate, bytes(pcm), live_setup, draft, label_cache)
                            event = {**event, "text": json.dumps({**message, **labeled})}
                    if message.get("type") == "ready_to_stop" and finalization is not None and finalize:
                        try:
                            result = await asyncio.to_thread(finalize, bytes(pcm), finalization, draft)
                            await send({"type": "websocket.send", "text": json.dumps({"lines": result["lines"], "verified_speaker_roles": result["verified_speaker_roles"], "buffer_transcription": "", "buffer_diarization": ""})})
                            for warning in result["warnings"]:
                                await send({"type": "websocket.send", "text": json.dumps({"type": "quality_warning", "message": warning})})
                        except Exception:
                            logging.exception("Final audio-only quality pass failed")
                            # Keep the draft and captured audio recoverable; do not label
                            # a failed quality pass as a successfully finalized transcript.
                            await send({"type": "websocket.send", "text": json.dumps({"type": "error", "error": "Final transcript check failed. Retry transcription from the saved recording."})})
                            return
                await send(event)

            await app(scope, bounded_receive, final_send)
        else:
            await app(scope, receive, send)
    return guarded


if __name__ == "__main__":
    config = parse_args()
    config.api_token = secret.decode()
    config.max_concurrent_sessions = 1
    if not config.pcm_input:
        raise SystemExit("Start the speech service with --pcm-input.")
    Segment.to_dict = diarized_segment_dict
    profile = os.environ.get("HOMEOPATHY_ASR_PROFILE", "hinglish")
    if profile not in {"hinglish", "whisper"}:
        raise SystemExit("Set HOMEOPATHY_ASR_PROFILE to hinglish or whisper.")
    if profile == "hinglish":
        from huggingface_hub import snapshot_download

        config.backend = "faster-whisper"
        config.backend_policy = "localagreement"
        config.model_path = snapshot_download(
            HINGLISH_MODEL, revision=HINGLISH_REVISION,
            allow_patterns=["*.json", "*.txt", "model.bin"],
        )
        # The model uses the English decoder token for mixed speech and writes
        # Hindi phonetically in Latin script. No mid-sentence language guesses.
        config.lan = "en"
    if config.backend == "faster-whisper" and config.backend_policy == "localagreement":
        from whisperlivekit.local_agreement.backends import FasterWhisperASR

        FasterWhisperASR.load_model = load_cpu_model
    app = create_app(config)
    upstream_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application):
        async with upstream_lifespan(application):
            from homeopathy_speakers import SpeakerIdentifier

            model_path = os.environ.get("HOMEOPATHY_SPEAKER_MODEL")
            application.state.voice_identifier = SpeakerIdentifier(model_path) if model_path else None
            final_model_path = os.environ.get("HOMEOPATHY_FINAL_MODEL")
            if final_model_path:
                from homeopathy_recognizer import QwenRecognizer
                application.state.final_recognizer = QwenRecognizer(final_model_path)
            else:
                application.state.final_recognizer = None
            recovery_model_path = os.environ.get("HOMEOPATHY_RECOVERY_MODEL")
            from homeopathy_recognizer import ScriptRecovery

            application.state.script_recovery = ScriptRecovery(recovery_model_path) if recovery_model_path else None
            if config.backend == "faster-whisper" and config.backend_policy == "localagreement":
                options = application.state.transcription_engine.asr.transcribe_kargs
                # Skip silence beside suspected hallucinations while retaining
                # the original word timestamps for playback and role matching.
                options["hallucination_silence_threshold"] = 1.0
                if profile == "whisper":
                    options["multilingual"] = True
                asr = application.state.transcription_engine.asr

                def stream_transcribe(audio, init_prompt=""):
                    started = time.perf_counter()
                    segments, _ = asr.model.transcribe(
                        audio, language=asr.original_language, temperature=0,
                        beam_size=5, word_timestamps=True, condition_on_previous_text=False,
                        **asr.transcribe_kargs,
                    )
                    result = list(segments)
                    elapsed = time.perf_counter() - started
                    if elapsed > 5:
                        logging.warning("Live speech decode: %.1fs elapsed for %.1fs audio", elapsed, len(audio) / 16000)
                    return result

                asr.transcribe = stream_transcribe
            yield

    app.router.lifespan_context = lifespan

    def finalize(pcm, setup, draft):
        started = time.perf_counter()
        logging.warning("Final speech check started: %.1fs audio", len(pcm) / 32000)
        if app.state.final_recognizer is not None:
            result = decode_passage_final(app.state.final_recognizer, pcm, setup, draft, app.state.voice_identifier,
                                          app.state.script_recovery)
        else:
            asr = app.state.transcription_engine.asr
            result = decode_final(asr.model, pcm, setup, draft, app.state.voice_identifier, asr.original_language)
        logging.warning("Final speech check completed: %.1fs elapsed", time.perf_counter() - started)
        return result

    def enroll(pcm, setup):
        identifier = app.state.voice_identifier
        if identifier is None:
            return {"warnings": ["Acoustic voice checking is unavailable. Confirm roles manually."]}
        return identifier.identify(pcm, [], setup["voiceSamples"])

    def annotate(pcm, setup, draft, cache):
        from homeopathy_speakers import LiveVoiceLabels

        identifier = app.state.voice_identifier
        if identifier is None:
            return {"lines": draft, "verified_speaker_roles": False}
        if "labeler" not in cache:
            cache["labeler"] = LiveVoiceLabels(identifier)
        return cache["labeler"].update(pcm, draft, setup["voiceSamples"])

    uvicorn.run(
        protect(app, finalize, enroll, annotate), host="127.0.0.1", port=8000, access_log=False,
        proxy_headers=False, ws_max_size=65536, ws_ping_interval=45,
        ws_ping_timeout=120, log_level="warning",
    )
