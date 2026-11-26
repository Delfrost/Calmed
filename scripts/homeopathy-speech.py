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

import uvicorn
from whisperlivekit import parse_args
from whisperlivekit.basic_server import create_app

secret = os.environ.get("HOMEOPATHY_SPEECH_SECRET", "").encode()
if len(secret) < 32:
    raise SystemExit("Set HOMEOPATHY_SPEECH_SECRET to the same random secret as Calmed.")

origins = {b"http://localhost:3000", b"http://127.0.0.1:3000"}
used = {}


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
    app = create_app(config)
    upstream_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application):
        async with upstream_lifespan(application):
            if config.backend == "faster-whisper":
                # The pinned LocalAgreement adapter forwards these options to
                # faster-whisper. Detect language within the recording too.
                application.state.transcription_engine.asr.transcribe_kargs["multilingual"] = True
            yield

    app.router.lifespan_context = lifespan
    uvicorn.run(
        protect(app), host="127.0.0.1", port=8000, access_log=False,
        proxy_headers=False, ws_max_size=65536, ws_ping_interval=45,
        ws_ping_timeout=120, log_level="warning",
    )
