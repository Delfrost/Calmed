"""Session-only acoustic role matching; never infer a role from the words spoken.

Uses sherpa-onnx with WeSpeaker ResNet34 LM (CC-BY-4.0), converted at
csukuangfj/speaker-embedding-models@7829dca2f727a909e19d85983779c16db91a8f98.
Cosine thresholds below are conservative heuristics, not calibrated probabilities
or a guarantee of accuracy on Hindi, overlapping voices, or a physical microphone.
"""
import math

import numpy as np

SAMPLE_RATE = 16_000
MIN_MATCH = 0.55
MIN_MARGIN = 0.12
MAX_SAMPLE_SIMILARITY = 0.40
ROLES = {"Doctor": 1, "Patient": 2}


def _unit(vector):
    vector = np.asarray(vector, dtype=np.float32)
    norm = float(np.linalg.norm(vector))
    if vector.ndim != 1 or not np.all(np.isfinite(vector)) or norm < 1e-8:
        raise ValueError("The voice model returned an unusable embedding.")
    return vector / norm


def _window(audio, span):
    try:
        start, end = float(span["start"]), float(span["end"])
    except (KeyError, TypeError, ValueError):
        raise ValueError("Voice timings must have numeric start and end values.") from None
    if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start or end > len(audio) / SAMPLE_RATE + 1 / SAMPLE_RATE:
        raise ValueError("Voice timings are outside the recording.")
    return audio[round(start * SAMPLE_RATE):round(end * SAMPLE_RATE)]


def _active_audio(audio, minimum_seconds):
    """Reject near-silence and badly clipped input; this is an activity gate, not VAD."""
    if len(audio) < SAMPLE_RATE * minimum_seconds:
        return None
    frames = audio[:len(audio) // 320 * 320].reshape(-1, 320)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    active = rms >= 0.003
    if int(active.sum()) * 0.02 < minimum_seconds or np.mean(np.abs(audio) >= 0.999) > 0.05:
        return None
    indices = np.flatnonzero(active)
    return audio[indices[0] * 320:(indices[-1] + 1) * 320]


class SpeakerIdentifier:
    def __init__(self, model_path):
        import sherpa_onnx

        config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=str(model_path), num_threads=2, provider="cpu", debug=False,
        )
        if not config.validate():
            raise ValueError("The local speaker model could not be loaded.")
        self.extractor = sherpa_onnx.SpeakerEmbeddingExtractor(config)

    def _embedding(self, audio):
        stream = self.extractor.create_stream()
        stream.accept_waveform(sample_rate=SAMPLE_RATE, waveform=np.ascontiguousarray(audio))
        stream.input_finished()
        if not self.extractor.is_ready(stream):
            raise ValueError("The voice sample is too short for the speaker model.")
        return _unit(self.extractor.compute(stream))

    def identify(self, pcm16, spans, samples):
        """Return role IDs per span, abstaining when enrollment or a match is weak.

        pcm16 is unmodified mono little-endian 16-bit PCM at 16 kHz, without a
        WAV header. Sample windows must be separate 3–15 second recordings of
        one person. No samples or embeddings survive this call.
        """
        if not isinstance(pcm16, (bytes, bytearray, memoryview)) or len(pcm16) % 2:
            raise ValueError("Expected complete mono PCM16 samples.")
        audio = np.frombuffer(pcm16, dtype="<i2").astype(np.float32) / 32768
        windows = [_window(audio, span) for span in spans]
        result = {"speakers": [-1] * len(spans), "warnings": [], "sample_similarity": None, "enrollment_valid": False}
        if not samples:
            result["warnings"].append("No voice samples were available. Confirm speaker roles manually.")
            return result
        if len(samples) != 2 or {sample.get("role") for sample in samples} != set(ROLES):
            raise ValueError("Provide one Doctor sample and one Patient sample.")
        references = {}
        for sample in samples:
            clip = _window(audio, sample)
            if not 3 * SAMPLE_RATE <= len(clip) <= 15 * SAMPLE_RATE:
                raise ValueError("Each voice sample must last three to fifteen seconds.")
            active = _active_audio(clip, 1.2)
            if active is None:
                result["warnings"].append(f"The {sample['role'].lower()} sample was too quiet, clipped, or had too little voice activity. Record both samples again.")
                return result
            references[ROLES[sample["role"]]] = self._embedding(active)
        similarity = float(np.dot(references[1], references[2]))
        result["sample_similarity"] = round(similarity, 4)
        if similarity >= MAX_SAMPLE_SIMILARITY:
            result["warnings"].append("The voice samples sound too similar to separate confidently. Use two different people, record clear samples, or confirm roles manually.")
            return result
        result["enrollment_valid"] = True
        for index, clip in enumerate(windows):
            active = _active_audio(clip, 0.8)
            if active is None:
                continue
            embedding = self._embedding(active)
            scores = sorted(((float(np.dot(embedding, ref)), role) for role, ref in references.items()), reverse=True)
            if scores[0][0] >= MIN_MATCH and scores[0][0] - scores[1][0] >= MIN_MARGIN:
                result["speakers"][index] = scores[0][1]
        if -1 in result["speakers"]:
            result["warnings"].append("Some passages could not be matched confidently to the voice samples. Confirm those speaker roles manually.")
        return result

    def track(self, pcm16, samples, start_at=0):
        """Locate enrolled-voice changes; silence only refines an acoustic cut."""
        duration = len(pcm16) / (SAMPLE_RATE * 2)
        if not samples or duration - start_at < 0.8:
            return []
        step, width = 0.5, min(2.5, duration - start_at)
        centers = np.arange(start_at + step / 2, duration, step)
        probes = []
        for center in centers:
            start = max(start_at, min(float(center) - width / 2, duration - width))
            probes.append({"start": start, "end": start + width})
        matches = self.identify(pcm16, probes, samples)
        if not matches["enrollment_valid"]:
            return []
        audio = np.frombuffer(pcm16, dtype="<i2").astype(np.float32) / 32768

        def refine(at):
            low, high = max(round(start_at * SAMPLE_RATE), round((at - 1.25) * SAMPLE_RATE)), min(len(audio), round((at + 1.25) * SAMPLE_RATE))
            positions = np.arange(low, max(low + 1, high - 640), 160)
            levels = np.array([np.sqrt(np.mean(audio[pos:pos + 640] ** 2)) for pos in positions])
            quiet = positions[levels <= max(0.003, float(levels.min()) * 1.5)]
            candidates = quiet if quiet.size else positions[levels == levels.min()]
            return float(candidates[np.argmin(np.abs(candidates / SAMPLE_RATE - at))]) / SAMPLE_RATE

        turns = []
        previous = None
        pending = None
        count = 0
        for index, speaker in enumerate(matches["speakers"]):
            if speaker < 1:
                continue
            if previous is None:
                turns.append({"start": float(start_at), "end": duration, "speaker": speaker})
                previous = speaker
            if speaker == previous:
                pending, count = None, 0
                continue
            if speaker != pending:
                pending, count, first = speaker, 1, index
            else:
                count += 1
            if count >= 2:
                boundary = refine(max(start_at, start_at + first * step))
                if boundary > turns[-1]["start"] + 0.08:
                    turns[-1]["end"] = boundary
                    turns.append({"start": boundary, "end": duration, "speaker": speaker})
                    previous = speaker
                pending, count = None, 0
        return turns


class LiveVoiceLabels:
    """Cache short acoustic windows while preserving the live ASR's own words."""
    def __init__(self, identifier):
        self.identifier = identifier
        self.cache = {}
        self.valid = None

    def update(self, pcm16, lines, samples):
        duration = len(pcm16) / (SAMPLE_RATE * 2)
        words = [word for line in lines for word in (line.get("words") or []) if isinstance(word.get("text"), str)]
        pending = {}
        if self.valid is not False and duration >= 0.8:
            width = min(2.5, duration)
            for word in words:
                center = round(((word["start"] + word["end"]) / 2) * 2) / 2
                if center not in self.cache:
                    start = max(0, min(center - width / 2, duration - width))
                    pending[center] = {"start": start, "end": start + width}
        temporary = {}
        if pending:
            keys = list(pending)
            result = self.identifier.identify(pcm16, list(pending.values()), samples)
            self.valid = result["enrollment_valid"]
            for key, speaker in zip(keys, result["speakers"], strict=True):
                temporary[key] = speaker
                if key + 1.25 <= duration:
                    self.cache[key] = speaker
        output = []
        for line in lines:
            group = None
            if not line.get("words"):
                output.append({**line, "speaker": -2 if line.get("speaker") == -2 else -1})
                continue
            for word in line["words"]:
                if not isinstance(word.get("text"), str):
                    continue
                center = round(((word["start"] + word["end"]) / 2) * 2) / 2
                speaker = self.cache.get(center, temporary.get(center, -1)) if self.valid else -1
                if group is None or group["speaker"] != speaker:
                    group = {"speaker": speaker, "start": word["start"], "end": word["end"], "text": word["text"], "words": [word]}
                    output.append(group)
                else:
                    group["end"] = word["end"]
                    group["text"] += word["text"]
                    group["words"].append(word)
        return {"lines": output, "verified_speaker_roles": self.valid is True}
