"""Synthesize the fictional example only. Requires edge-tts and FFmpeg."""
import asyncio
import io
import json
from pathlib import Path
import subprocess
import wave

import edge_tts


SCRIPT = [
    (1, None, "एक मिनट, let me check the microphone."),
    (1, 0, "What brought you in today? आप जैसे normally बोलते हैं, वैसे ही बताइए।"),
    (2, 0, "पिछले तीन हफ़्तों से सुबह बहुत थकान रहती है। I don't feel dizzy, but it takes me a while to get going."),
    (1, 1, "क्या आपका daily routine बदला है?"),
    (2, 1, "काम से देर से घर आता हूँ, और lunch अक्सर desk पर ही करता हूँ।"),
    (1, 2, "What goes through your mind when work piles up?"),
    (2, 2, "मुझे डर लगता है कि मैं सबको निराश कर रहा हूँ। Sunday night को यह feeling ज़्यादा होती है।"),
    (1, 3, "और आपकी नींद कैसी रही है?"),
    (2, 3, "I woke up twice last night, एक बार दो बजे और फिर चार बजे।"),
]
VOICES = {1: "hi-IN-SwaraNeural", 2: "hi-IN-MadhurNeural"}
ROOT = Path(__file__).resolve().parent.parent


async def synthesize(voice, text):
    frames = bytearray()
    async for part in edge_tts.Communicate(text, voice).stream():
        if part["type"] == "audio":
            frames.extend(part["data"])
    return subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
         "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"],
        input=frames, capture_output=True, check=True,
    ).stdout


async def main():
    clips = await asyncio.gather(*(synthesize(VOICES[speaker], text) for speaker, _, text in SCRIPT))
    pcm = bytearray()
    rows = []
    for index, ((speaker, section, text), clip) in enumerate(zip(SCRIPT, clips, strict=True), 1):
        start = len(pcm) / 32000
        pcm.extend(clip)
        rows.append(dict(id=index, speaker=speaker, section=section, start=start, end=len(pcm) / 32000, text=text))
        # Short, natural turn gaps. The fixture can be segmented by voice even without a long pause.
        pcm.extend(b"\0" * (8000 if index % 3 else 1920))
    out = io.BytesIO()
    with wave.open(out, "wb") as file:
        file.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        file.writeframes(pcm)
    (ROOT / "fixtures/homeopathy-rehearsal.wav").write_bytes(out.getvalue())
    (ROOT / "src/lib/homeopathy-rehearsal.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    asyncio.run(main())
