"""Audio-only final decoding with acoustic roles and draft consistency warnings."""
import math
import re
import unicodedata

import numpy as np

RATE = 16000


def critical_tokens(text):
    text = unicodedata.normalize("NFKC", text).casefold().replace("’", "'")
    negatives = re.findall(r"(?<!\w)(?:नहीं|नही|मत|nahin|nahi|not|no|never|without|don't|doesn't|didn't)(?!\w)", text)
    numbers = re.findall(r"\d+(?:[.,]\d+)*", text)
    return len(negatives), sorted(numbers)


def unexpected_script(text):
    return any(unicodedata.category(char).startswith("L") and
               not unicodedata.name(char, "").startswith(("LATIN", "DEVANAGARI")) for char in text)


def draft_wording(draft, line):
    words = []
    for source in draft:
        candidates = source.get("words") or [source]
        for word in candidates:
            if isinstance(word.get("text"), str) and min(line["end"], seconds(word["end"])) - max(line["start"], seconds(word["start"])) > 0:
                words.append(word["text"])
    return " ".join(words)


def validate_finalization(value, seconds):
    if not isinstance(value, dict) or value.get("type") != "finalize":
        raise ValueError("Invalid finalization request")
    offset = value.get("calibrationSeconds", 0)
    samples = value.get("voiceSamples", [])
    if (isinstance(offset, bool) or not isinstance(offset, (int, float)) or
            not math.isfinite(offset) or not 0 <= offset <= min(120, seconds) or
            not isinstance(samples, list) or len(samples) not in (0, 2)):
        raise ValueError("Invalid voice setup")
    previous_end = 0
    roles = set()
    for sample in samples:
        if not isinstance(sample, dict) or sample.get("role") not in ("Doctor", "Patient"):
            raise ValueError("Invalid sample role")
        start, end = sample.get("start"), sample.get("end")
        if (any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in (start, end)) or
                not previous_end <= start < end <= offset or not 3 <= end - start <= 15 or sample["role"] in roles):
            raise ValueError("Invalid sample window")
        previous_end = end
        roles.add(sample["role"])
    return {"voiceSamples": samples, "calibrationSeconds": offset}


def seconds(value):
    if isinstance(value, (int, float)):
        return float(value)
    return sum(float(part) * 60 ** index for index, part in enumerate(reversed(value.split(":"))))


def decode_final(model, pcm, setup, draft, identifier=None, language=None):
    audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    duration = len(audio) / RATE
    offset = setup["calibrationSeconds"]
    # Samples name voices acoustically; their words never enter final ASR.
    windows = [(offset, duration)]
    tracks = identifier.track(pcm, setup["voiceSamples"], start_at=offset) if identifier is not None else draft
    boundaries = []
    previous_speaker = None
    for line in tracks:
        if line.get("speaker", -1) > 0 and line["speaker"] != previous_speaker:
            boundaries.append(seconds(line["start"]))
            previous_speaker = line["speaker"]
    lines = []
    uncertain = False
    for begin, end in windows:
        if end <= begin:
            continue
        signal = audio[round(begin * RATE):round(end * RATE)]
        if not signal.size or np.sqrt(np.mean(signal ** 2)) < 0.0001:
            continue
        segments, _ = model.transcribe(
            signal, language=language, task="transcribe", beam_size=5,
            temperature=0, condition_on_previous_text=False, word_timestamps=True,
            vad_filter=True, hallucination_silence_threshold=1.0,
            **({"multilingual": True} if language is None else {}),
        )
        for segment in segments:
            uncertain |= segment.avg_logprob < -1
            if not segment.words:
                if segment.text.strip():
                    lines.append({"speaker": -1, "start": begin + segment.start,
                                  "end": min(end, begin + segment.end), "text": segment.text.strip()})
                    uncertain = True
                continue
            pending = []

            def flush():
                if not pending:
                    return
                lines.append({"speaker": -1, "start": pending[0][0], "end": pending[-1][1],
                              "text": "".join(word[2] for word in pending).strip()})
                pending.clear()

            for word in segment.words or []:
                start, stop = begin + word.start, min(end, begin + word.end)
                if not word.word.strip() or start < begin or stop < start or start >= end:
                    continue
                if pending and any(pending[-1][0] < boundary <= start for boundary in boundaries):
                    flush()
                pending.append((start, stop, word.word))
                if word.word.rstrip().endswith((".", "?", "!", "।")) or stop - pending[0][0] >= 3.5:
                    flush()
            flush()
    return label_final(lines, pcm, setup, draft, identifier, uncertain=uncertain, voice_tracks=tracks)


def decode_passage_final(recognizer, pcm, setup, draft, identifier=None, recovery=None):
    audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
    tracks = identifier.track(pcm, setup["voiceSamples"], start_at=setup["calibrationSeconds"]) if identifier is not None else []
    lines, warnings = recognizer.transcribe_regions(audio, setup["calibrationSeconds"], tracks)
    if recovery is not None:
        from homeopathy_recognizer import recover_scripts

        warnings.extend(recover_scripts(lines, audio, recovery))
    return label_final(lines, pcm, setup, draft, identifier, warnings=warnings, voice_tracks=tracks)


def label_final(lines, pcm, setup, draft, identifier, warnings=None, uncertain=False, voice_tracks=None):
    warnings = list(warnings or [])
    tracks = draft if voice_tracks is None else voice_tracks
    verified_roles = False
    if setup["voiceSamples"]:
        if identifier is None:
            warnings.append("Voice matching is unavailable. Confirm Doctor and Patient manually before approval.")
        else:
            result = identifier.identify(pcm, lines, setup["voiceSamples"])
            verified_roles = result["enrollment_valid"]
            warnings.extend(result["warnings"])
            for line, speaker in zip(lines, result["speakers"], strict=True):
                line["speaker"] = speaker
    else:
        # Without enrollment, only retain well-covered streaming acoustic tracks.
        for line in lines:
            coverage = {}
            for source in tracks:
                track = source.get("speaker", -1)
                if track > 0:
                    overlap = max(0, min(line["end"], seconds(source["end"])) - max(line["start"], seconds(source["start"])))
                    coverage[track] = coverage.get(track, 0) + overlap
            ranked = sorted(coverage.items(), key=lambda item: item[1], reverse=True)
            if ranked and ranked[0][1] >= 0.7 * max(0.1, line["end"] - line["start"]):
                if len(ranked) == 1 or ranked[0][1] > 2 * ranked[1][1]:
                    line["speaker"] = ranked[0][0]
    mixed = False
    for line in lines:
        # Acoustic cuts have subsecond uncertainty; don't reject an entire
        # passage for a brief padded edge belonging to its neighbour.
        minimum_overlap = max(0.25, (line["end"] - line["start"]) * 0.1)
        active_tracks = {source.get("speaker") for source in tracks if source.get("speaker", -1) > 0 and
                  min(line["end"], seconds(source["end"])) - max(line["start"], seconds(source["start"])) >= minimum_overlap}
        if len(active_tracks) > 1 or (voice_tracks is not None and line["speaker"] > 0 and line["speaker"] not in active_tracks):
            line["speaker"] = -1
            mixed = True
    if mixed:
        warnings.append("Some passages have conflicting, unclear or overlapping voice tracks. Replay them and confirm speakers manually.")
    wording_review = False
    for line in lines:
        source = draft_wording(draft, line)
        if unexpected_script(line["text"]) or (source and critical_tokens(source) != critical_tokens(line["text"])):
            line["requiresReview"] = True
            wording_review = True
    if wording_review:
        warnings.append("Check the highlighted wording against the audio. Recognition differed on a number or negation, or used an unexpected script.")
    if uncertain:
        warnings.append("Some words are uncertain. Replay the recording and check wording, numbers and negations before approval.")
    if not lines:
        warnings.append("No speech was recognized. Replay the saved audio and retry transcription.")
    return {"lines": lines, "warnings": warnings, "verified_speaker_roles": verified_roles}
