"""Serve the pinned WhisperLiveKit app behind local, one-use Calmed tickets."""
import hashlib
import hmac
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

secret = os.environ.get("HOMEOPATHY_SPEECH_SECRET", "").encode()
if len(secret) < 32:
    raise SystemExit("Set HOMEOPATHY_SPEECH_SECRET to the same random secret as Calmed.")

origins = {b"http://localhost:3000", b"http://127.0.0.1:3000"}
used = {}
HINGLISH_MODEL = "MSpider3/whisper-hindi2hinglish-swift-ct2"
HINGLISH_REVISION = "484362f23d657c07c2762ce1c52d7b4a7ab49d25"
upstream_segment_dict = Segment.to_dict


def diarized_segment_dict(segment):
    data = upstream_segment_dict(segment)
    # WhisperLiveKit 0.2.28 reports unassigned speech as speaker 1. Keep
    # the acoustic uncertainty so it cannot inherit that speaker's role.
    data["speaker"] = int(segment.speaker)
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


def protect(app):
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

            async def bounded_receive():
                nonlocal received
                event = await receive()
                received += len(event.get("bytes") or b"")
                if received > 19_200_000 or event.get("text") is not None:
                    return {"type": "websocket.disconnect", "code": 1009}
                return event

            await app(scope, bounded_receive, send)
        else:
            await app(scope, receive, send)
    return guarded


if __name__ == "__main__":
    config = parse_args()
    config.api_token = secret.decode()
    config.max_concurrent_sessions = 1
    if not config.pcm_input:
        raise SystemExit("Start the speech service with --pcm-input.")
    if config.diarization:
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
    app = create_app(config)
    upstream_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application):
        async with upstream_lifespan(application):
            if config.backend == "faster-whisper" and config.backend_policy == "localagreement":
                options = application.state.transcription_engine.asr.transcribe_kargs
                # Skip silence beside suspected hallucinations while retaining
                # the original word timestamps for playback and role matching.
                options["hallucination_silence_threshold"] = 1.0
                if profile == "whisper":
                    options["multilingual"] = True
            yield

    app.router.lifespan_context = lifespan
    uvicorn.run(
        protect(app), host="127.0.0.1", port=8000, access_log=False,
        proxy_headers=False, ws_max_size=65536, ws_ping_interval=45,
        ws_ping_timeout=120, log_level="warning",
    )
