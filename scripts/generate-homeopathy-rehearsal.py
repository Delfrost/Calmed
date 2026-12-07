"""Synthesize the fictional example only. Requires edge-tts and FFmpeg."""
import asyncio
import argparse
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
EXAMPLES = {
    "ira": ("homeopathy-rehearsal", SCRIPT, VOICES),
    "kabir": ("homeopathy-kabir", [
        (1, 0, "कबीर, पिछली मुलाक़ात के बाद आपको कैसा लगा?"),
        (2, 0, "अब मुझे सुबह सिर दर्द नहीं होता, but by evening I still feel tired."),
        (1, 1, "Has anything changed in your day since you last came in?"),
        (2, 1, "अब मैं काम के बीच थोड़ा टहलता हूँ। I also take a proper lunch break."),
        (1, 3, "और पिछले हफ़्ते आपकी नींद कैसी थी?"),
        (2, 3, "चार रात मैं आराम से सोया। On Friday I woke up once at five."),
    ], VOICES),
    "maya": ("homeopathy-maya", [
        (1, 0, "माया, आज आप किस बारे में बात करना चाहेंगी?"),
        (2, 0, "I get tense before meetings. पेट में हल्की बेचैनी होती है, लेकिन दर्द नहीं होता।"),
        (1, 2, "What do you notice when the meeting is over?"),
        (2, 2, "सब शांत होते ही मुझे राहत मिलती है। Then I can focus on my work again."),
        (1, 1, "घर पहुँचने पर क्या करना अच्छा लगता है?"),
        (2, 1, "मैं बहन को फ़ोन करती हूँ और थोड़ी देर बगीचे में बैठती हूँ। It helps me unwind."),
    ], {1: "hi-IN-MadhurNeural", 2: "hi-IN-SwaraNeural"}),
}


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


async def main(name):
    filename, script, voices = EXAMPLES[name]
    clips = await asyncio.gather(*(synthesize(voices[speaker], text) for speaker, _, text in script))
    pcm = bytearray()
    rows = []
    for index, ((speaker, section, text), clip) in enumerate(zip(script, clips, strict=True), 1):
        start = len(pcm) / 32000
        pcm.extend(clip)
        rows.append(dict(id=index, speaker=speaker, section=section, start=start, end=len(pcm) / 32000, text=text))
        # Short, natural turn gaps. The fixture can be segmented by voice even without a long pause.
        pcm.extend(b"\0" * (8000 if index % 3 else 1920))
    out = io.BytesIO()
    with wave.open(out, "wb") as file:
        file.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        file.writeframes(pcm)
    (ROOT / f"fixtures/{filename}.wav").write_bytes(out.getvalue())
    (ROOT / f"src/lib/{filename}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("patient", choices=EXAMPLES, nargs="?", default="ira")
    asyncio.run(main(parser.parse_args().patient))
