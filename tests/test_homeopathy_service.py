"""Protocol regression checks without loading speech model weights."""
import asyncio
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
import types
import unittest
from unittest.mock import patch
from unittest.mock import Mock

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
# Native dependencies must survive patch.dict restoring sys.modules between tests.
import homeopathy_final  # noqa: F401
import uvicorn  # noqa: F401


def load_service():
    package = types.ModuleType("whisperlivekit")
    package.parse_args = lambda: None
    server = types.ModuleType("whisperlivekit.basic_server")
    server.create_app = lambda _: None
    timed = types.ModuleType("whisperlivekit.timed_objects")
    timed.Segment = type("Segment", (), {"to_dict": lambda self: {}})
    spec = importlib.util.spec_from_file_location("homeopathy_service_test", SCRIPTS / "homeopathy-speech.py")
    service = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {"whisperlivekit": package, "whisperlivekit.basic_server": server, "whisperlivekit.timed_objects": timed}), patch.dict(os.environ, {"HOMEOPATHY_SPEECH_SECRET": "protocol-test-only-" * 3}):
        spec.loader.exec_module(service)
    return service


class ServiceTests(unittest.IsolatedAsyncioTestCase):
    def test_live_model_matches_cpu_int8_benchmark_settings(self):
        service = load_service()
        backend = types.ModuleType("faster_whisper")
        backend.WhisperModel = Mock()
        paths = types.ModuleType("whisperlivekit.model_paths")
        paths.resolve_model_path = Mock(return_value=Path("resolved-model"))
        with patch.dict(sys.modules, {"faster_whisper": backend, "whisperlivekit.model_paths": paths}):
            service.load_cpu_model(None, model_dir="local-model", cache_dir="cache")
        paths.resolve_model_path.assert_called_once_with("local-model")
        backend.WhisperModel.assert_called_once_with("resolved-model", device="cpu", compute_type="int8", cpu_threads=4, download_root="cache")

    async def run_session(self, commands, finalize=None, enroll=None):
        service = load_service()
        expires, nonce = str(int(time.time()) + 20), "a" * 36
        signature = hmac.new(service.secret, f"{expires}.{nonce}".encode(), hashlib.sha256).hexdigest()
        scope = {"type": "websocket", "path": "/asr", "query_string": f"ticket={expires}.{nonce}.{signature}".encode(),
                 "headers": [(b"origin", b"http://127.0.0.1:3000")]}
        events = iter(commands)
        received, sent = [], []

        async def receive():
            return next(events)

        async def send(event):
            sent.append(event)

        async def app(_scope, receive, send):
            while True:
                event = await receive()
                received.append(event)
                if event["type"] == "websocket.disconnect":
                    return
                if not event.get("bytes"):
                    await send({"type": "websocket.send", "text": json.dumps({"type": "ready_to_stop"})})
                    return
        await service.protect(app, finalize, enroll)(scope, receive, send)
        return received, [json.loads(event["text"]) for event in sent if event.get("text")]

    async def test_audio_only_final_output_precedes_ready_and_preserves_bytes(self):
        pcm = b"\x01\x02" * 16000
        calls = []
        def finalize(audio, setup, draft):
            calls.append((audio, setup, draft))
            return {"lines": [{"text": "No pain.", "speaker": 1, "start": 0, "end": 1}], "warnings": ["Review words"], "verified_speaker_roles": True}
        _, sent = await self.run_session([
            {"type": "websocket.receive", "bytes": pcm},
            {"type": "websocket.receive", "text": json.dumps({"type": "finalize", "voiceSamples": [], "calibrationSeconds": 0})},
            {"type": "websocket.receive", "bytes": b""},
        ], finalize)
        self.assertEqual(calls[0][0], pcm)
        self.assertTrue(sent[0]["verified_speaker_roles"])
        self.assertEqual(sent[1]["type"], "quality_warning")
        self.assertEqual(sent[2]["type"], "ready_to_stop")

    async def test_invalid_text_and_partial_sample_protocol_are_rejected(self):
        for control in [{"type": "other"}, {"type": "finalize", "voiceSamples": [{"role": "Doctor", "start": 0, "end": 3}]}]:
            received, sent = await self.run_session([{ "type": "websocket.receive", "text": json.dumps(control) }])
            self.assertEqual(received[-1]["type"], "websocket.disconnect")
            self.assertEqual(sent, [])

    async def test_enrollment_checks_samples_without_finishing_the_stream(self):
        pcm = b"\x01\x02" * 16000 * 8
        samples = [{"role": "Doctor", "start": 0, "end": 4}, {"role": "Patient", "start": 4, "end": 8}]
        calls = []
        def enroll(audio, setup):
            calls.append((audio, setup))
            return {"warnings": ["Samples sound too similar"]}
        received, sent = await self.run_session([
            {"type": "websocket.receive", "bytes": pcm},
            {"type": "websocket.receive", "text": json.dumps({"type": "enroll", "voiceSamples": samples, "calibrationSeconds": 8})},
            {"type": "websocket.receive", "bytes": b""},
        ], enroll=enroll)
        self.assertEqual(calls[0][0], pcm)
        self.assertEqual(calls[0][1]["voiceSamples"], samples)
        self.assertEqual(sent[0], {"type": "voice_setup", "warnings": ["Samples sound too similar"], "separable": False})
        self.assertEqual(sent[-1]["type"], "ready_to_stop")
        self.assertEqual(len(received), 2)

    async def test_failed_quality_pass_does_not_signal_success(self):
        def finalize(*_args):
            raise RuntimeError("deliberate failure")
        with self.assertLogs(level="ERROR"):
            _, sent = await self.run_session([
                {"type": "websocket.receive", "bytes": b"\0\0" * 16000},
                {"type": "websocket.receive", "text": '{"type":"finalize"}'},
                {"type": "websocket.receive", "bytes": b""},
            ], finalize)
        self.assertEqual([message["type"] for message in sent], ["error"])


if __name__ == "__main__":
    unittest.main()
