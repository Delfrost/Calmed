"""Evaluate enrollment against known corpus speaker IDs, never transcript text.

Use --manifest test-output/speech-evaluation/speaker-audio.json --model PATH
--output test-output/speech-evaluation/speaker-scores.json. Speaker IDs identify
corpus groups; distinct IDs have not been independently verified as distinct people.
"""
import argparse
from collections import defaultdict
import hashlib
import itertools
import json
from pathlib import Path
import time

import numpy as np
import soundfile as sf

from homeopathy_speakers import MAX_SAMPLE_SIMILARITY, MIN_MARGIN, MIN_MATCH, SpeakerIdentifier


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--held-out-only", action="store_true", help="Evaluate at least four new identities without changing the frozen thresholds")
    parser.add_argument("--pipeline", action="store_true", help="Also exercise actual PCM activity/enrollment/matching on composite audio")
    args = parser.parse_args()
    identifier = SpeakerIdentifier(args.model)
    groups = defaultdict(list)
    hashes = {}
    started = time.perf_counter()
    for row in json.loads(args.manifest.read_text(encoding="utf-8")):
        path = args.manifest.parent / row["audio"]
        audio, rate = sf.read(path, dtype="float32")
        if rate != 16000 or audio.ndim != 1:
            raise ValueError("Speaker benchmark requires mono 16 kHz audio")
        if len(audio) / rate < 3.2:
            raise ValueError("Natural utterance too short for independent enrollment")
        hashes[row["id"]] = hashlib.sha256(path.read_bytes()).hexdigest()
        groups[row["speaker_id"]].append(audio)
    identities = sorted(groups)
    minimum = 4 if args.held_out_only else 8
    if len(identities) < minimum or any(len(groups[key]) < 2 for key in identities):
        raise ValueError(f"Use at least {minimum} identities with two separate utterances each")
    references, same_person, queries = {}, {}, {}
    reference_audio, query_audio = {}, {}
    for identity in identities:
        first, second = groups[identity][:2]
        reference = first[1600:min(len(first) - 1600, 129600)]
        another = second[1600:min(len(second) - 1600, 129600)]
        references[identity] = identifier._embedding(reference)
        reference_audio[identity] = reference
        same_person[identity] = float(np.dot(references[identity], identifier._embedding(another)))
        queries[identity] = []
        query_audio[identity] = []
        for start in range(1600, len(second) - 40000, 40000):
            if len(queries[identity]) == 3:
                break
            clip = second[start:start + 40000]
            queries[identity].append(identifier._embedding(clip))
            query_audio[identity].append(clip)
    splits = {"held_out": identities} if args.held_out_only else {"development": identities[:4], "held_out": identities[4:]}
    result = {"thresholds": {"max_sample_similarity": MAX_SAMPLE_SIMILARITY, "minimum_match": MIN_MATCH, "minimum_margin": MIN_MARGIN},
              "model_sha256": hashlib.sha256(args.model.read_bytes()).hexdigest(), "audio_sha256": hashes,
              "limits": "Pairwise trials reuse query windows. Queries and enrollment come from different utterances, but share corpus/channel. Dataset IDs are not independently audited physical identities.", "splits": {}}
    for split, members in splits.items():
        trials = []
        for left, right in itertools.combinations(members, 2):
            similarity = float(np.dot(references[left], references[right]))
            row = {"ids": [left, right], "similarity": similarity, "rejected": similarity >= MAX_SAMPLE_SIMILARITY,
                   "correct": 0, "wrong": 0, "unconfirmed": 0}
            for identity in (left, right):
                for query in queries[identity]:
                    ranked = sorted([(float(np.dot(query, references[key])), key) for key in (left, right)], reverse=True)
                    if row["rejected"] or ranked[0][0] < MIN_MATCH or ranked[0][0] - ranked[1][0] < MIN_MARGIN:
                        row["unconfirmed"] += 1
                    else:
                        row["correct" if ranked[0][1] == identity else "wrong"] += 1
            if args.pipeline:
                parts, samples, spans, expected = [], [], [], []
                length = 0
                for role, identity in [("Doctor", left), ("Patient", right)]:
                    clip = reference_audio[identity]
                    samples.append({"role": role, "start": length / 16000, "end": (length + len(clip)) / 16000})
                    parts.extend([clip, np.zeros(4000, dtype=np.float32)])
                    length += len(clip) + 4000
                # Alternate held-out utterance windows to exercise repeated turns.
                for query_index in range(max(len(query_audio[left]), len(query_audio[right]))):
                    for role, identity in [(1, left), (2, right)]:
                        if query_index >= len(query_audio[identity]):
                            continue
                        clip = query_audio[identity][query_index]
                        spans.append({"start": length / 16000, "end": (length + len(clip)) / 16000})
                        expected.append(role)
                        parts.extend([clip, np.zeros(4000, dtype=np.float32)])
                        length += len(clip) + 4000
                pcm = (np.concatenate(parts) * 32768).astype("<i2").tobytes()
                before = hashlib.sha256(pcm).hexdigest()
                actual = identifier.identify(pcm, spans, samples)
                if hashlib.sha256(pcm).hexdigest() != before:
                    raise AssertionError("Speaker matching modified input PCM")
                row["pipeline"] = {"correct": sum(predicted == gold for predicted, gold in zip(actual["speakers"], expected, strict=True)),
                                   "unconfirmed": actual["speakers"].count(-1),
                                   "wrong": sum(predicted not in (-1, gold) for predicted, gold in zip(actual["speakers"], expected, strict=True)),
                                   "enrollment_valid": actual["enrollment_valid"], "warnings": actual["warnings"], "audio_preserved": True}
                # Grade inferred turns on query audio, without passing query spans to track().
                tracks = identifier.track(pcm, samples)
                frames = {"correct": 0, "wrong": 0, "unconfirmed": 0}
                for span, gold in zip(spans, expected, strict=True):
                    for at in np.arange(span["start"] + 0.05, span["end"], 0.1):
                        roles = {turn["speaker"] for turn in tracks if turn["start"] <= at < turn["end"]}
                        predicted = next(iter(roles)) if len(roles) == 1 else -1
                        frames["unconfirmed" if predicted < 1 else "correct" if predicted == gold else "wrong"] += 1
                row["tracking_frames"] = frames
            trials.append(row)
        result["splits"][split] = {"same_person_cosines": {identity: same_person[identity] for identity in members},
                                   "same_person_rejected": sum(same_person[identity] >= MAX_SAMPLE_SIMILARITY for identity in members),
                                   "unique_query_windows": sum(len(queries[identity]) for identity in members), "pairs": trials,
                                   **{name: sum(row[name] for row in trials) for name in ("correct", "wrong", "unconfirmed")}}
        if args.pipeline:
            result["splits"][split]["pipeline"] = {name: sum(row["pipeline"][name] for row in trials) for name in ("correct", "wrong", "unconfirmed")}
            result["splits"][split]["tracking_frames"] = {name: sum(row["tracking_frames"][name] for row in trials) for name in ("correct", "wrong", "unconfirmed")}
    result["elapsed_seconds"] = time.perf_counter() - started
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: {name: value[name] for name in ("same_person_rejected", "unique_query_windows", "correct", "wrong", "unconfirmed")} for key, value in result["splits"].items()}, indent=2))


if __name__ == "__main__":
    main()
