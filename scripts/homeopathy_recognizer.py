"""Local Qwen ASR on bounded acoustic passages, with honest passage timing."""
from pathlib import Path

from homeopathy_final import RATE, seconds


class ScriptRecovery:
    """Load the cached alternate recognizer only when a passage needs recovery."""
    def __init__(self, model_path):
        self.model_path = str(model_path)
        self.model = None

    def __call__(self, audio):
        if self.model is None:
            from faster_whisper import WhisperModel

            self.model = WhisperModel(self.model_path, device="cpu", compute_type="int8", cpu_threads=4)
        probabilities = self.model.detect_language(audio=audio)[2]
        language = max((probability, language) for language, probability in probabilities if language in {"hi", "en"})[1]
        segments, _ = self.model.transcribe(audio, language=language, beam_size=5, temperature=0,
                                           condition_on_previous_text=False, word_timestamps=False, vad_filter=False)
        return "".join(segment.text for segment in segments).strip()


def recover_scripts(lines, audio, recovery):
    """Retry unsupported-script passages from audio, without accepting short fragments."""
    from homeopathy_final import unexpected_script

    attempted = False
    for line in lines:
        if recovery is None or not unexpected_script(line["text"]) or line["end"] - line["start"] < 0.8:
            continue
        attempted = True
        line["requiresReview"] = True
        try:
            text = recovery(audio[round(line["start"] * RATE):round(line["end"] * RATE)])
        except Exception:
            # Optional recovery must not discard the primary transcript or captured audio.
            continue
        if isinstance(text, str) and text.strip() and not unexpected_script(text):
            line["recoveryOriginal"] = line["text"]
            line["text"] = text.strip()
    return ["Some highlighted wording needed another recognition pass. Replay it and confirm every word before approval."] if attempted else []


def split_regions(regions, cuts, protected_cuts=()):
    """Split audio regions at calibration and acoustic speaker-turn boundaries."""
    result = []
    for region in regions:
        points = [region["start"]]
        for cut in sorted({cut for cut in cuts if region["start"] < cut < region["end"]}):
            # Keep short replies in context instead of decoding phoneme fragments.
            # Calibration remains a hard boundary even for a very short region.
            if cut in protected_cuts or cut - points[-1] >= 0.8 * RATE:
                points.append(cut)
        if len(points) > 1 and points[-1] not in protected_cuts and region["end"] - points[-1] < 0.8 * RATE:
            points.pop()
        points.append(region["end"])
        result.extend({"start": start, "end": end} for start, end in zip(points, points[1:]) if end > start)
    return result


class QwenRecognizer:
    def __init__(self, model_directory):
        import sherpa_onnx

        root = Path(model_directory)
        self.recognizer = sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
            conv_frontend=str(root / "conv_frontend.onnx"), encoder=str(root / "encoder.int8.onnx"),
            decoder=str(root / "decoder.int8.onnx"), tokenizer=str(root / "tokenizer"),
            num_threads=4, provider="cpu", max_total_len=2048, max_new_tokens=1024,
            temperature=1e-6, seed=42, hotwords="",
        )

    def transcribe_regions(self, audio, calibration_seconds, draft):
        from faster_whisper.vad import get_speech_timestamps, VadOptions

        offset = round(calibration_seconds * RATE)
        regions = get_speech_timestamps(audio[offset:], VadOptions(min_silence_duration_ms=400, speech_pad_ms=200,
                                                         min_speech_duration_ms=100, max_speech_duration_s=25))
        regions = [{"start": region["start"] + offset, "end": region["end"] + offset} for region in regions]
        cuts = [round(calibration_seconds * RATE)]
        previous = None
        for line in draft:
            speaker = line.get("speaker", -1)
            if speaker > 0 and previous is not None and speaker != previous:
                cuts.append(round(seconds(line["start"]) * RATE))
            if speaker > 0:
                previous = speaker
        regions = split_regions(regions, cuts, protected_cuts=[round(calibration_seconds * RATE)])
        lines, warnings = [], []
        for region in regions:
            start, end = region["start"], region["end"]
            stream = self.recognizer.create_stream()
            # Only captured audio enters ASR; no draft words or reference text.
            stream.accept_waveform(RATE, audio[start:end])
            self.recognizer.decode_stream(stream)
            text = stream.result.text.strip()
            if text:
                lines.append({"speaker": -1, "start": start / RATE, "end": end / RATE, "text": text})
                if len(text.split()) > max(20, (end - start) / RATE * 12):
                    warnings.append("A passage contains unusually dense recognized text. Replay it and check every word before approval.")
        return lines, list(dict.fromkeys(warnings))
