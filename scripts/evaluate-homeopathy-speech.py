"""Repeatable audio-only CPU ASR comparison; references are opened only by `score`.

infer --manifest audio.json --profile small --profile hinglish --profile turbo --output decoded.json
score --predictions decoded.json --references held-out.json --output scores.json

Manifest: [{"id":"clip", "audio":"relative.wav", "kind":"natural", "source":"URL"}].
References: {"clip":{"text":"...", "alternatives":["human Roman-script reference"],
"segments":[{"start":0,"end":2,"speaker":1,"role":"Doctor"}]}}.
Use --model-path to evaluate another cached CT2 snapshot with one profile. No downloads,
transcript hints, lexical hotwords, translation, or reference-driven language selection are used.
The optional Rumble format sends only its documented nonlexical model control tokens.
`infer` is batch ASR, not a measurement of live WebSocket latency or diarization. To score
streaming output, provide the same records/segments JSON schema under `profiles`.
"""

import argparse
from collections import Counter
import gc
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import re
import time
import unicodedata


PROFILES = {
    "small": ("Systran/faster-whisper-small", "536b0662742c02347bc0e980a01041f333bce120", None),
    "hinglish": ("MSpider3/whisper-hindi2hinglish-swift-ct2", "484362f23d657c07c2762ce1c52d7b4a7ab49d25", "en"),
    "turbo": ("mydubber-org/whisper-large-v3-turbo-ct2-int8", "f255422cd82f7154f27691cfb8de76bdefab2ea5", None),
}
QWEN_MODEL = "Qwen/Qwen3-ASR-0.6B-hf"
QWEN_REVISION = "7f1569a48a89f3e3f4dc3a5c9d28bddd903bc76c"
SHERPA_QWEN_MODEL = "sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25"
SHERPA_QWEN_ARCHIVE_SHA256 = "393f8a14e2f5fb96746aaab342997a40641001fbd5bf9592a080a8329178ee96"
NEGATIONS = {"no", "not", "never", "neither", "nor", "don't", "doesn't", "didn't", "without", "नहीं", "नही", "न", "मत", "नहीँ", "nahi", "nahin", "mat"}
PUNCTUATION = {".": ".", "।": ".", "?": "?", "!": "!", ",": ",", ";": ";", ":": ":"}


def digest(path):
    with open(path, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def hindi_english_language(probabilities):
    allowed = [(language, probability) for language, probability in probabilities if language in {"hi", "en"}]
    if len(allowed) != 2:
        raise ValueError("Language detector did not return both Hindi and English probabilities")
    return max(allowed, key=lambda pair: pair[1])[0]


def qwen_text(raw):
    """Strip only the leading protocol prefix; leave repeated recognition errors intact."""
    marker = re.match(r"^\s*language\s+([^<\n]+)<asr_text>", raw)
    return (marker.group(1).strip(), raw[marker.end():].strip()) if marker else (None, raw.strip())


def load_audio(path):
    import av
    import numpy as np
    # Installed PyAV's open() lacks faster-whisper's metadata_errors keyword.
    with av.open(str(path)) as container:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        frames = [out.to_ndarray().reshape(-1) for frame in container.decode(audio=0)
                  for out in resampler.resample(frame)]
        frames.extend(out.to_ndarray().reshape(-1) for out in resampler.resample(None))
    if not frames:
        raise ValueError(f"No audio frames in {path}")
    return np.concatenate(frames).astype(np.float32) / 32768.0


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path, data):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def normalize(text):
    """Keep Indic vowel marks, negations, digits, decimal points and contractions."""
    text = unicodedata.normalize("NFC", text).casefold().replace("’", "'")
    chars = []
    for index, char in enumerate(text):
        internal = 0 < index < len(text) - 1
        decimal = char == "." and internal and text[index - 1].isdigit() and text[index + 1].isdigit()
        apostrophe = char == "'" and internal and text[index - 1].isalpha() and text[index + 1].isalpha()
        chars.append(char if unicodedata.category(char)[0] in "LMN" or decimal or apostrophe else " ")
    return " ".join("".join(chars).split())


def alignment(reference, hypothesis):
    """Levenshtein alignment as (operation, reference index, hypothesis index)."""
    rows = [[0] * (len(hypothesis) + 1) for _ in range(len(reference) + 1)]
    rows[0] = list(range(len(hypothesis) + 1))
    for i in range(1, len(reference) + 1):
        rows[i][0] = i
        for j in range(1, len(hypothesis) + 1):
            rows[i][j] = min(rows[i - 1][j] + 1, rows[i][j - 1] + 1,
                             rows[i - 1][j - 1] + (reference[i - 1] != hypothesis[j - 1]))
    operations = []
    i, j = len(reference), len(hypothesis)
    while i or j:
        if i and j and rows[i][j] == rows[i - 1][j - 1] + (reference[i - 1] != hypothesis[j - 1]):
            operations.append(("equal" if reference[i - 1] == hypothesis[j - 1] else "substitute", i - 1, j - 1))
            i, j = i - 1, j - 1
        elif i and rows[i][j] == rows[i - 1][j] + 1:
            operations.append(("delete", i - 1, None))
            i -= 1
        else:
            operations.append(("insert", None, j - 1))
            j -= 1
    return list(reversed(operations))


def error_rate(reference, hypothesis):
    operations = alignment(reference, hypothesis)
    counts = Counter(op for op, _, _ in operations if op != "equal")
    edits = sum(counts.values())
    return {"rate": edits / len(reference) if reference else (0.0 if not hypothesis else None),
            "edits": edits, "reference_length": len(reference), **{k: counts[k] for k in ["substitute", "delete", "insert"]}}


def punctuation_events(text):
    events = Counter()
    for index, char in enumerate(text):
        if char not in PUNCTUATION:
            continue
        if char == "." and 0 < index < len(text) - 1 and text[index - 1].isdigit() and text[index + 1].isdigit():
            continue
        events[(len(normalize(text[:index]).split()) - 1, PUNCTUATION[char])] += 1
    return events


def text_score(reference, hypothesis):
    ref, hyp = normalize(reference).split(), normalize(hypothesis).split()
    pairs = alignment(ref, hyp)
    matched = {j: i for op, i, j in pairs if op == "equal"}
    expected = punctuation_events(reference)
    actual = Counter()
    for (j, punct), count in punctuation_events(hypothesis).items():
        actual[(matched.get(j, ("unmatched", j)), punct)] += count
    true_positive = sum((expected & actual).values())
    count_ref, count_hyp = sum(expected.values()), sum(actual.values())
    critical = []
    for op, i, j in pairs:
        before, after = ref[i] if i is not None else None, hyp[j] if j is not None else None
        if op != "equal" and any(w and (w in NEGATIONS or any(c.isdigit() for c in w)) for w in [before, after]):
            critical.append({"operation": op, "reference": before, "hypothesis": after})
    return {"wer": error_rate(ref, hyp), "cer": error_rate(list(normalize(reference)), list(normalize(hypothesis))),
            "punctuation": {"true_positive": true_positive, "reference": count_ref, "hypothesis": count_hyp,
                            "precision": true_positive / count_hyp if count_hyp else None,
                            "recall": true_positive / count_ref if count_ref else None,
                            "f1": 2 * true_positive / (count_ref + count_hyp) if count_ref + count_hyp else None},
            "negation_and_digit_errors": critical}


def timing_score(segments, duration):
    invalid = []
    invalid_words = []
    previous_start = -1
    for index, segment in enumerate(segments):
        start, end = segment.get("start"), segment.get("end")
        if not all(isinstance(t, (int, float)) and math.isfinite(t) for t in [start, end]):
            invalid.append(index)
            continue
        if start < 0 or end < start or end > duration + 0.5 or start < previous_start:
            invalid.append(index)
        previous_start = start
    words = [word for segment in segments for word in segment.get("words", [])]
    previous_start = -1
    for index, word in enumerate(words):
        start, end = word.get("start"), word.get("end")
        if not all(isinstance(t, (int, float)) and math.isfinite(t) for t in [start, end]):
            invalid_words.append(index)
            continue
        if start < 0 or end < start or end > duration + 0.5 or start < previous_start:
            invalid_words.append(index)
        previous_start = start
    return {"invalid_segment_indices": invalid, "segment_count": len(segments),
            "invalid_word_indices": invalid_words, "word_count": len(words), "valid": not invalid and not invalid_words}


def word_timing_score(reference, actual):
    """Score timing only where independent word timestamps exist; never infer them from text."""
    expected = reference.get("words", [])
    predicted = [word for segment in actual for word in segment.get("words", [])]
    if not expected:
        return {"available": False, "reason": "No independently annotated reference word timestamps"}
    ref_words = [normalize(w.get("word", w.get("text", ""))) for w in expected]
    hyp_words = [normalize(w.get("word", w.get("text", ""))) for w in predicted]
    errors = [(abs(expected[i]["start"] - predicted[j]["start"]), abs(expected[i]["end"] - predicted[j]["end"]))
              for operation, i, j in alignment(ref_words, hyp_words) if operation == "equal"]
    return {"available": True, "matched_words": len(errors), "reference_words": len(expected),
            "matched_word_coverage": len(errors) / len(expected),
            "start_mae_seconds": sum(e[0] for e in errors) / len(errors) if errors else None,
            "end_mae_seconds": sum(e[1] for e in errors) / len(errors) if errors else None}


def speaker_score(expected, actual, duration, step=0.1):
    """Separate acoustic coverage, optimal anonymous-ID accuracy, and fixed role accuracy.

    Unknown IDs/roles and overlaps are unassigned. Reference overlaps are excluded.
    Optimal permutation is for acoustic IDs only: it must never validate Doctor/Patient.
    """
    frames = []
    for n in range(math.ceil(duration / step)):
        t = (n + 0.5) * step
        refs = [s for s in expected if s["start"] <= t < s["end"]]
        if len(refs) != 1:
            continue
        predictions = [s for s in actual if s["start"] <= t < s["end"]]
        frames.append((refs[0], predictions[0] if len(predictions) == 1 else {}))
    assigned = [(r, p) for r, p in frames if p.get("speaker") not in [None, -2, -1, 0, "Unconfirmed"]]
    ref_ids = sorted({str(r["speaker"]) for r, _ in frames if "speaker" in r})
    hyp_ids = sorted({str(p["speaker"]) for _, p in assigned})
    best, mapping = 0, {}
    # shortcut: at most four reference voices; larger meetings need an assignment solver.
    if max(len(ref_ids), len(hyp_ids)) > 4:
        raise ValueError("Speaker scoring supports at most four voices")
    for permutation in itertools.permutations(ref_ids + [None] * max(0, len(hyp_ids) - len(ref_ids)), len(hyp_ids)):
        candidate = dict(zip(hyp_ids, permutation))
        correct = sum(candidate.get(str(p["speaker"])) == str(r.get("speaker")) for r, p in assigned)
        if correct > best:
            best, mapping = correct, candidate
    roles = [(r, p) for r, p in frames if r.get("role")]
    role_assigned = [(r, p) for r, p in roles if p.get("role") not in [None, "Unconfirmed"]]
    correct_roles = sum(r["role"] == p["role"] for r, p in role_assigned)
    return {"reference_frames": len(frames), "assigned_frames": len(assigned),
            "coverage": len(assigned) / len(frames) if frames else None,
            "speaker_accuracy_when_assigned": best / len(assigned) if assigned else None,
            "optimal_anonymous_mapping": mapping, "reference_speaker_count": len(ref_ids),
            "predicted_speaker_count": len(hyp_ids),
            "role_coverage": len(role_assigned) / len(roles) if roles else None,
            "role_accuracy_when_assigned": correct_roles / len(role_assigned) if role_assigned else None}


def infer(args):
    # No reference path exists in this command; enforce an audio-only manifest schema.
    manifest = read_json(args.manifest)
    allowed = {"id", "audio", "kind", "source", "license", "gender", "language", "speaker_id", "segment_id", "transformation"}
    ids = set()
    for item in manifest:
        if set(item) - allowed:
            raise ValueError(f"Unexpected manifest fields for {item.get('id')}; keep references in a separate file")
        if item["id"] in ids:
            raise ValueError("Duplicate clip id")
        ids.add(item["id"])
    os.environ.setdefault("CUDA_VISIBLE_DEVICES", "-1")
    if getattr(args, "model_format", "qwen") != "qwen" and args.profile != ["sherpa-qwen"]:
        raise ValueError("Model format controls require the native sherpa-qwen profile")
    if getattr(args, "passage_mode", False) and args.profile != ["sherpa-qwen"]:
        raise ValueError("--passage-mode requires only the sherpa-qwen profile")
    if getattr(args, "recovery_model", None) and (args.profile != ["sherpa-qwen"] or not args.passage_mode):
        raise ValueError("--recovery-model requires sherpa-qwen passage mode")
    if "sherpa-qwen" in args.profile:
        if args.profile != ["sherpa-qwen"] or args.language or args.restrict_language or args.multilingual:
            raise ValueError("Run sherpa-qwen separately with acoustic language detection; language policy flags do not apply")
        return infer_sherpa_qwen(args, manifest)
    if "qwen" in args.profile:
        if args.profile != ["qwen"] or args.restrict_language or args.multilingual:
            raise ValueError("Run Qwen separately; Whisper language policy flags do not apply")
        return infer_qwen(args, manifest)
    from faster_whisper import WhisperModel
    from huggingface_hub import snapshot_download
    import importlib.metadata

    result = {"schema": 1, "manifest_sha256": digest(args.manifest), "profiles": {},
              "faster_whisper_version": importlib.metadata.version("faster-whisper"),
              "mode": "audio-only batch ASR; references unavailable to infer command"}
    for profile in args.profile:
        repo, revision, language = PROFILES[profile]
        if args.language:
            language = args.language
        path = args.model_path or snapshot_download(repo, revision=revision, local_files_only=True,
                                                   allow_patterns=["*.json", "*.txt", "model.bin"])
        settings = {"language": language, "task": "transcribe", "beam_size": args.beam_size,
                    "temperature": 0, "word_timestamps": True, "vad_filter": True,
                    "condition_on_previous_text": False, "hallucination_silence_threshold": 1.0}
        if args.multilingual:
            settings["multilingual"] = True
        started = time.perf_counter()
        model = WhisperModel(str(path), device="cpu", compute_type="int8", cpu_threads=args.threads)
        output = {"repository": repo, "revision": revision if not args.model_path else None,
                  "model_path": str(path), "model_sha256": digest(Path(path) / "model.bin"),
                  "settings": settings, "device": "cpu", "compute_type": "int8", "cpu_threads": args.threads,
                  "language_policy": "audio-posterior-hi-en" if args.restrict_language else "fixed" if language else "unrestricted-auto",
                  "load_seconds": time.perf_counter() - started, "records": []}
        for item in manifest:
            audio_path = (Path(args.manifest).resolve().parent / item["audio"]).resolve()
            started = time.perf_counter()
            samples = load_audio(audio_path)
            decode_settings = dict(settings)
            language_probabilities = None
            if args.restrict_language:
                _, _, language_probabilities = model.detect_language(audio=samples)
                decode_settings["language"] = hindi_english_language(language_probabilities)
                decode_settings["multilingual"] = False
            decoded, info = model.transcribe(samples, **decode_settings)
            segments = [{"start": s.start, "end": s.end, "text": s.text,
                         "words": [{"start": w.start, "end": w.end, "word": w.word, "probability": w.probability} for w in s.words or []],
                         "avg_logprob": s.avg_logprob, "no_speech_prob": s.no_speech_prob} for s in decoded]
            elapsed = time.perf_counter() - started
            duration = len(samples) / 16000
            output["records"].append({**item, "audio_sha256": digest(audio_path), "duration": duration,
                                      "elapsed_seconds": elapsed, "real_time_factor": elapsed / duration if duration else None,
                                      "detected_language": info.language, "text": "".join(s["text"] for s in segments).strip(),
                                      "decode_settings": decode_settings, "language_probabilities": language_probabilities,
                                      "segments": segments})
            result["profiles"][profile] = output
            write_json(args.output, result)
            print(f"{profile}: {item['id']} {duration:.1f}s audio, {elapsed:.1f}s elapsed", flush=True)
        del model
        gc.collect()
    return result


def infer_qwen(args, manifest):
    """Native Transformers inference; no qwen-asr dependency, prompt, or parsed-output repair."""
    import torch
    import transformers
    from transformers import AutoModelForMultimodalLM, AutoProcessor
    from huggingface_hub import snapshot_download

    path = Path(args.model_path or snapshot_download(QWEN_MODEL, revision=QWEN_REVISION, local_files_only=True,
                                                    allow_patterns=["*.json", "*.safetensors", "*.jinja"]))
    torch.set_num_threads(args.threads)
    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(str(path), local_files_only=True)
    model = AutoModelForMultimodalLM.from_pretrained(str(path), local_files_only=True, dtype=torch.float32).to("cpu").eval()
    settings = {"language": args.language, "prompt": None, "do_sample": False, "max_new_tokens": args.max_new_tokens,
                "return_format": "raw", "skip_special_tokens": True}
    output = {"repository": QWEN_MODEL, "revision": QWEN_REVISION if path.name == QWEN_REVISION else None,
              "model_path": str(path), "model_sha256": {file.name: digest(file) for file in sorted(path.glob("*.safetensors"))},
              "settings": settings, "device": "cpu", "compute_type": "float32", "cpu_threads": args.threads,
              "load_seconds": time.perf_counter() - started, "records": []}
    result = {"schema": 1, "manifest_sha256": digest(args.manifest), "profiles": {"qwen": output},
              "transformers_version": transformers.__version__, "torch_version": torch.__version__,
              "mode": "audio-only batch ASR; references unavailable to infer command"}
    for item in manifest:
        audio_path = (Path(args.manifest).resolve().parent / item["audio"]).resolve()
        started = time.perf_counter()
        samples = load_audio(audio_path)
        inputs = processor.apply_transcription_request(audio=samples, language=args.language, prompt=None,
                                                       return_tensors="pt", audio_kwargs={"sampling_rate": 16000}).to("cpu", torch.float32)
        with torch.inference_mode():
            generated = model.generate(**inputs, do_sample=False, max_new_tokens=args.max_new_tokens)
        tokens = generated[0, inputs["input_ids"].shape[-1]:]
        raw = processor.decode(tokens, return_format="raw", skip_special_tokens=True)
        language, text = qwen_text(raw)
        elapsed = time.perf_counter() - started
        duration = len(samples) / 16000
        output["records"].append({**item, "audio_sha256": digest(audio_path), "duration": duration,
                                  "elapsed_seconds": elapsed, "real_time_factor": elapsed / duration if duration else None,
                                  "detected_language": language, "raw_output": raw, "text": text,
                                  "generated_tokens": len(tokens), "generation_cap_reached": len(tokens) >= args.max_new_tokens,
                                  "timestamps_available": False, "segments": []})
        write_json(args.output, result)
        print(f"qwen: {item['id']} {duration:.1f}s audio, {elapsed:.1f}s elapsed, {len(tokens)} tokens", flush=True)
    return result


def infer_sherpa_qwen(args, manifest):
    """Official INT8 ONNX Qwen decoder; persist exactly the native API's returned text."""
    import sherpa_onnx

    path = Path(args.model_path or Path(__file__).resolve().parents[1] / "test-output" / "models" / SHERPA_QWEN_MODEL).resolve()
    settings = {"num_threads": args.threads, "sample_rate": 16000, "feature_dim": 128,
                "decoding_method": "greedy_search", "provider": "cpu", "max_total_len": 2048,
                "max_new_tokens": args.max_new_tokens, "temperature": 1e-6, "top_p": 0.8, "seed": 42, "hotwords": ""}
    # Rumble's documented format tokens are model controls, never reference vocabulary.
    if getattr(args, "model_format", "qwen") == "rumble":
        settings["hotwords"] = "<digits><nofiller><verbatim>"
    started = time.perf_counter()
    recognizer = sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
        conv_frontend=str(path / "conv_frontend.onnx"), encoder=str(path / "encoder.int8.onnx"),
        decoder=str(path / "decoder.int8.onnx"), tokenizer=str(path / "tokenizer"), **settings,
    )
    passage_mode = getattr(args, "passage_mode", False)
    passage_recognizer = None
    recovery = None
    if passage_mode:
        from homeopathy_recognizer import QwenRecognizer

        # Reuse the single native model while exercising the actual production entry.
        passage_recognizer = object.__new__(QwenRecognizer)
        passage_recognizer.recognizer = recognizer
        if getattr(args, "recovery_model", None):
            from homeopathy_recognizer import ScriptRecovery

            recovery = ScriptRecovery(args.recovery_model)
    output = {"model": path.name, "expected_archive_sha256": SHERPA_QWEN_ARCHIVE_SHA256 if path.name == SHERPA_QWEN_MODEL else None,
              "model_path": str(path), "model_sha256": {str(file.relative_to(path)): digest(file)
                                                         for file in sorted(path.rglob("*")) if file.is_file()},
              "settings": settings, "device": "cpu", "compute_type": "int8", "cpu_threads": args.threads,
              "load_seconds": time.perf_counter() - started,
              "generation_cap_observability": "Native text result does not expose generated token count; cap hits unavailable",
              "decoding_scope": "production-audio-regions" if passage_mode else "whole-recording",
              "passage_recognizer_sha256": digest(Path(__file__).with_name("homeopathy_recognizer.py")) if passage_mode else None,
              "recovery_model_sha256": digest(Path(args.recovery_model) / "model.bin") if recovery else None,
              "recovery_policy": "Unexpected-script passages at least 0.8s; audio-only Hindi/English Whisper INT8, beam5, temperature0; review required" if recovery else None,
              "records": []}
    result = {"schema": 1, "manifest_sha256": digest(args.manifest), "profiles": {"sherpa-qwen": output},
              "sherpa_onnx_version": sherpa_onnx.__version__,
              "mode": "audio-only batch ASR; references unavailable to infer command"}
    for item in manifest:
        audio_path = (Path(args.manifest).resolve().parent / item["audio"]).resolve()
        started = time.perf_counter()
        samples = load_audio(audio_path)
        if passage_mode:
            lines, warnings = passage_recognizer.transcribe_regions(samples, calibration_seconds=0, draft=[])
            if recovery:
                from homeopathy_recognizer import recover_scripts

                warnings.extend(recover_scripts(lines, samples, recovery))
            segments = [{key: value for key, value in line.items() if key != "speaker"} for line in lines]
            raw = " ".join(line["text"] for line in lines)
            language = None
        else:
            stream = recognizer.create_stream()
            stream.accept_waveform(16000, samples)
            recognizer.decode_stream(stream)
            raw = stream.result.text
            language = getattr(stream.result, "lang", None)
            segments, warnings = [], []
        elapsed = time.perf_counter() - started
        duration = len(samples) / 16000
        output["records"].append({**item, "audio_sha256": digest(audio_path), "duration": duration,
                                  "elapsed_seconds": elapsed, "real_time_factor": elapsed / duration if duration else None,
                                  "detected_language": language, "raw_output": raw, "text": raw,
                                  "generated_tokens": None, "generation_cap_reached": None,
                                  "timestamps_available": passage_mode, "word_timestamps_available": False,
                                  "timing_kind": "audio-region" if passage_mode else None,
                                  "segments": segments, "warnings": warnings})
        write_json(args.output, result)
        print(f"sherpa-qwen: {item['id']} {duration:.1f}s audio, {elapsed:.1f}s elapsed", flush=True)
    return result


def score(predictions, references):
    results = {}
    for profile, output in predictions["profiles"].items():
        records = []
        for record in output["records"]:
            reference = references.get(record["id"])
            row = {"id": record["id"], "kind": record.get("kind"), "language": record.get("language"),
                   "timing_kind": record.get("timing_kind"),
                   "timing": timing_score(record["segments"], record["duration"]) if record.get("timestamps_available", True)
                   else {"available": False, "reason": "Recognizer does not provide word or segment alignment"}}
            if reference is not None:
                row["exact_script"] = text_score(reference["text"], record["text"])
                row["word_timing"] = word_timing_score(reference, record["segments"]) if (
                    record.get("timestamps_available", True) and record.get("word_timestamps_available", True)
                ) else {"available": False, "reason": "Recognizer does not provide word alignment"}
                alternatives = [reference["text"], *reference.get("alternatives", [])]
                scores = [text_score(text, record["text"]) for text in alternatives]
                selected = min(range(len(scores)), key=lambda i: scores[i]["wer"]["rate"] if scores[i]["wer"]["rate"] is not None else float("inf"))
                row["script_tolerant"] = {"reference_index": selected, **scores[selected]}
                if reference.get("segments"):
                    if any("speaker" in segment or "role" in segment for segment in record["segments"]):
                        row["speakers"] = {"available": True, **speaker_score(reference["segments"], record["segments"], record["duration"])}
                    else:
                        row["speakers"] = {"available": False, "reason": "Output has no acoustic speaker or role tracks"}
            records.append(row)
        groups = {}
        for kind in sorted({r.get("kind") or "unspecified" for r in records}):
            members = [r for r in records if (r.get("kind") or "unspecified") == kind and "exact_script" in r]
            groups[kind] = {}
            for convention in ["exact_script", "script_tolerant"]:
                edits = sum(r[convention]["wer"]["edits"] for r in members)
                length = sum(r[convention]["wer"]["reference_length"] for r in members)
                groups[kind][convention] = {"wer": edits / length if length else None, "edits": edits, "reference_words": length}
        results[profile] = {"groups": groups, "records": records}
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    decode = commands.add_parser("infer")
    decode.add_argument("--manifest", required=True)
    decode.add_argument("--profile", action="append", choices=[*PROFILES, "qwen", "sherpa-qwen"], required=True)
    decode.add_argument("--model-path")
    decode.add_argument("--threads", type=int, default=4)
    decode.add_argument("--beam-size", type=int, default=5)
    decode.add_argument("--max-new-tokens", type=int, default=1024, help="Qwen generation cap; cap hits remain visible in results")
    decode.add_argument("--passage-mode", action="store_true", help="sherpa-qwen only: exercise production QwenRecognizer.transcribe_regions")
    decode.add_argument("--model-format", choices=["qwen", "rumble"], default="qwen", help="Native model format controls only; no lexical or reference hints")
    decode.add_argument("--recovery-model", help="Cached CT2 model directory for audio-only unexpected-script recovery in passage mode")
    decode.add_argument("--multilingual", action="store_true", help="Redetect language per model window; record as a separate comparison run")
    hints = decode.add_mutually_exclusive_group()
    hints.add_argument("--language", choices=["hi", "en"], help="Explicit session language hint; never inferred from reference text")
    hints.add_argument("--restrict-language", action="store_true", help="Choose Hindi/English from acoustic language probabilities, excluding other languages")
    decode.add_argument("--output", required=True)
    grade = commands.add_parser("score")
    grade.add_argument("--predictions", required=True)
    grade.add_argument("--references", required=True)
    grade.add_argument("--output", required=True)
    args = parser.parse_args()
    if args.command == "infer":
        if args.model_path and len(args.profile) != 1:
            parser.error("--model-path requires exactly one profile")
        infer(args)
    else:
        results = score(read_json(args.predictions), read_json(args.references))
        write_json(args.output, {"predictions_sha256": digest(args.predictions), "references_sha256": digest(args.references), "profiles": results})
        for profile, output in results.items():
            print(profile, json.dumps(output["groups"]))


if __name__ == "__main__":
    main()
