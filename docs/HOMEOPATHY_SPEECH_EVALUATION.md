# Homeopathy speech evaluation — 10 December 2026

The upgrade uses acoustic WeSpeaker enrollment and a local Qwen3-ASR INT8 quality pass after **Finish**. An alternate local Whisper decoder retries passages of at least 0.8 seconds that contain an unrelated script, using acoustic Hindi/English selection. Recovered passages still require audio review. The fast live transcript remains provisional. Original consultation PCM is retained for playback and retry; recognition and voice matching read copies rather than changing the saved sound.

## Scope and method

Agents investigated speech tools, implemented an audio-only benchmark, and independently reviewed the implementation and evidence. The selected recognizer receives audio only: no expected transcript, lexical hotwords, clinical script or reference-driven language hint. The inference and reference-scoring commands are separate. References and Roman-script alternatives were frozen before inference; their content hash and source catalog are versioned in `fixtures/speech-evaluation-catalog.json`. Raw predictions, input/model hashes and timings remain locally in the ignored `test-output/speech-evaluation` directory.

The 14 ASR cases total 301.353 seconds and comprise four recorded-human FLEURS Hindi/English clips with male/female dataset annotations, three recorded-human MUCS Hindi-English lecture excerpts, three fictional synthetic consultations, quiet/noisy variants, a single-voice control and silence. Only 78.895 seconds are natural speech. They are not a clinical validation set. WER counts spelling, script and tokenization differences; CER and raw text must also be inspected. Frozen Roman alternatives do not establish phonetic equivalence. MUCS source references lack reliable punctuation, so natural punctuation comparisons use FLEURS only.

## Measured recognition results

| Audio-only configuration | Natural WER | Synthetic consultation WER | Stress/control WER | Batch real-time factor |
|---|---:|---:|---:|---:|
| Original Hinglish model, frozen Roman alternatives | 42.2% | 23.6% | 34.8% | 0.38 |
| Whisper small, unrestricted language detection | 54.2% | 61.4% | 50.0% | 1.47 |
| Whisper large-v3-turbo INT8, unrestricted detection | 59.0% | 53.5% | 54.3% | 1.63 |
| Qwen3-ASR INT8, whole recordings | 25.3% | 22.0% | 14.1% | Recorded per clip |
| Qwen3-ASR INT8, actual bounded-passage recognizer | **22.3% (37/166)** | **12.2% (31/254)** | **14.1% (26/184)** | **0.53** |
| Same recognizer plus targeted script recovery | **22.3% (37/166)** | **9.45% (24/254)** | **11.4% (21/184)** | **0.62** |

The original model's native-script natural WER is 84.3%; the 42.2% figure uses its separately frozen Roman alternatives to avoid attributing the entire script difference to hearing errors. This comparison still has orthographic limits. The bounded-passage run uses production VAD/recognition with an empty live-diarizer draft; WebSocket speaker cuts require their own runtime check.

An independent agent recomputed punctuation F1: FLEURS improves from 0.412 to 0.516; synthetic consultations improve from 0.684 to 0.769. Hindi female FLEURS WER improves from 46.7% to 16.7%, and Hindi male from 44.1% to 14.7%, under the stated reference convention. Do not generalize these small samples to all speakers.

The natural aggregate gain comes from read speech: Hindi FLEURS improves from 29/64 errors (45.3%) to 10/64 (15.6%), and English from 18/48 (37.5%) to 4/48 (8.3%). The three natural mixed-language lecture excerpts remain 23/54 (42.6%) before and after. Individual clips regress, including Ira's synthetic example (10 to 13 word edits). These results do not demonstrate improved natural code-switching accuracy or uniformly better recognition on every recording.

The heavy-noise Kabir variant still changes `नहीं` to `ही`, and one passage uses Korean script. Errors remain in raw WER. The finalizer now flags recognized negation/digit disagreements with the live draft and unexpected scripts; highlighted included passages require an audio-review acknowledgment before approval. It does not repair words, detect every misplaced negation, or guarantee that two recognizers cannot make the same mistake.

Targeted recovery resolves three unsupported-script passages in this development set: the Kabir name and two variants of the Hindi sleep statement. Synthetic punctuation F1 improves further from 0.769 to 0.816. The noisy negation error remains; recovery does not intervene in every Latin/Devanagari recognition error. Very short unsupported-script fragments remain flagged rather than being confidently replaced. Failed/empty/unsupported recovery output retains the primary words. Original decoder text is retained in raw WebSocket/benchmark diagnostics as `recoveryOriginal`; it is not durably retained by the saved-session schema. The recorded PCM remains the durable source.

This recovery policy was selected after observing the original 14 cases, so these gains are development results, not fresh validation. No reference words enter recognition. An additional fixed eight-clip check follows.

### Fresh eight-clip check

Before inference, source rows and references were frozen in `fixtures/speech-evaluation-fresh-catalog.json` and `speech-evaluation-fresh-references.json`: FLEURS Hindi/English rows 4 and 6, plus MUCS rows 8, 10, 12 and 14. They total 55.060 seconds and were not selected or excluded based on recognition quality. Both primary and recovery runs produced identical text:

| Fresh group | Primary and recovery WER |
|---|---:|
| Four Hindi/English read clips | 11/74 (14.9%) |
| Four mixed-language lecture clips | 28/52 (53.8%) |

No fresh passage triggered recovery, so this shows non-regression rather than independent proof of recovery effectiveness. It does not establish spontaneous clinical accuracy. Dataset alignment/orthography complicates lecture scoring, and this new set cannot be compared as a paired regression against the earlier lecture rows. A fresh Hindi read clip also misrecognizes the reference's 41 balls/11 fours as 14/10: fluent text still needs careful number and negation review. The policy was not retuned after these fresh results.

## Speaker evidence

WeSpeaker compares captured voice samples directly, independently of the words recognized in those samples. Canonical verified Doctor/Patient labels no longer depend on ASR recovering setup words. A single person imitating two voices is not a reliable automatic two-speaker test; similar references trigger a manual-review warning rather than a forced role split.

Frozen heuristic settings are maximum sample cosine 0.40, minimum match 0.55 and winning margin 0.12. They are not calibrated probabilities or an identity-authentication guarantee.

- Four held-out LibriSpeech narrator IDs, two separate utterances each: all **33 pairwise query assignments** were correct, with zero unconfirmed/wrong assignments through the actual PCM activity/enrollment/matching path. These reuse **11 unique query windows** across six pairs. All four same-person controls were rejected. Input PCM hashes remained identical.
- MUCS held-out corpus groups: **14 correct, 16 unconfirmed, zero wrong** across reused query windows. The conservative guard reduces coverage, and some different corpus IDs may refer to the same physical narrator. These are not independently audited clinical identities.
- Short synthetic held-out voice excerpts: 9/12 assigned, all assigned correctly. This is separate from the natural tests and does not establish live-room accuracy.
- Turn tracking on six constructed LibriSpeech pairs, with repeated alternating query windows: **756/825 sampled frames correct (91.6%)**, 69 wrong, zero unassigned. These reuse the same 11 query windows; they are not 825 independent voice trials. Zero unassigned reflects an exclusive dominant-voice tracker, not reliable detection of every uncertain voice. The separate whole-passage matcher can still abstain. Simple grouped-voice sequences scored 801/825 (97.1%).
- Conflicting passage and turn matches remain Unconfirmed. The enrolled tracker emits one dominant voice at a time; it does not detect simultaneous overlap reliably. Replay overlapping speech and confirm it manually. Very short acoustic-cut fragments are kept in context rather than dropped. Calibration boundaries remain protected.

## Models and installation

- [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR): speech recognition, upstream Apache-2.0. Runtime uses [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), pinned Python package 2.0.3, with the official `sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25` archive. Archive SHA-256: `393f8a14e2f5fb96746aaab342997a40641001fbd5bf9592a080a8329178ee96`.
- [WeSpeaker ResNet34 LM](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM): speaker embeddings, weights CC-BY-4.0. Conversion is pinned to `csukuangfj/speaker-embedding-models@7829dca2f727a909e19d85983779c16db91a8f98`; file SHA-256: `ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b`.
- [WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit) and [faster-whisper](https://github.com/SYSTRAN/faster-whisper) supply the provisional live words. WeSpeaker compares short acoustic windows against enrollment samples for live labels and final turn cuts. A separate NeMo diarizer is no longer needed; pauses only refine acoustic boundaries. A larger Whisper model was not selected solely because of its size.
- [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo), upstream MIT, supplies targeted recovery through the pinned CT2 conversion `mydubber-org/whisper-large-v3-turbo-ct2-int8@f255422cd82f7154f27691cfb8de76bdefab2ea5`. Model weight SHA-256: `b22022c903ac599f60e03740ed9d57972f449a3f393b55f0518d517a4382871d` (819,450,933 bytes). It loads lazily for unexpected-script passages; using it for every passage was not selected. No expected phrase or lexical hotword is passed to it.

Run `./scripts/start-homeopathy-demo.ps1 -Restart` after updating code. The launcher verifies/downloads local models, warms the pinned live/recovery snapshots before enabling offline mode, rebuilds the web app, and restarts only recognized Calmed demo processes. The first Qwen archive download is approximately 838 MiB; recovery weights add about 781 MiB. No paid API key or transcription upload is required. A separate native Transformers Qwen checkpoint was tested as a slower screening comparison; it is not required by the application.

Qwen provides passage text, not supported Hindi word alignment. Passage timestamps identify captured audio regions; no Whisper word timestamps are transferred to different Qwen words.

## Additional candidate screening

Two further free exports were downloaded with pinned metadata and checksums, then tested on the same three audio-only MUCS clips. Neither replaced the selected model:

- Qwen3-ASR 1.7B INT8, official-documentation ModelScope route at `cb045ad80b8970c9d411d463e5b78991a566596c`: 34/54 raw word errors (63.0%), versus the selected recognizer's 23/54. The native result leaked protocol headers; tokenizer files match official Qwen Git blob hashes. Independent application of the documented leading-protocol parser gives 23/54, still no demonstrated gain on these three clips. This rejects this export/runtime combination for the demo, not the upstream model in general. About 2.40 GB of weights were tested.
- [Rumble-2-Flash INT8](https://k2-fsa.github.io/sherpa/onnx/qwen3-asr/pretrained.html#sherpa-onnx-rumble-2-flash-int8-2026-12-04), pinned export `aab9cec2de7fd216fe9e1ff3320b3ad6456cf345`: 106/54 raw word errors (196.3%), including repeated and unrelated-language output with sherpa 2.0.3. This screen explicitly supplied the model's documented `<digits><nofiller><verbatim>` format controls through the native hotwords parameter; these contain no lexical or reference hints. Latest upstream inserts these controls automatically. It remains a rejected candidate for this tested runtime.

Candidate predictions and provenance remain under ignored `test-output`. Expected text was never passed to either model; leaked protocol words and repetition remain in their raw scores.

A separate audio-only context experiment merged nearby VAD regions (gap at most 0.6 seconds, maximum 25 seconds) before retaining acoustic/calibration cuts. Across all 14 cases, natural edits changed 37→36, but synthetic consultation edits rose 31→38 and stress/control edits 26→40. The unconditional merge was rejected rather than adopting a fix based only on one improved fragment. MUCS audio was decoded/resampled in full during acquisition; it was not shortened while retaining a longer reference. Dataset-reference timing/alignment has not been independently audited.

## Verified local runtime

The final service uses CPU INT8, fixed live decoding, and consultation-only final recognition. Enrollment audio names voices but never enters final ASR. All three proper setup/consultation flows passed, including live canonical roles for Kabir/Maya, byte-identical saved audio, timestamp reset and setup exclusion.

| Synthetic consultation | Total input including setup | Total elapsed | Final pass | Saved WER | Role coverage | Correct assigned roles |
|---|---:|---:|---:|---:|---:|---:|
| Ira, first 21 seconds | 36 s | 69.5 s | 10.7 s | 3/42 (7.14%) | 80.0% | 100% |
| Kabir, full conversation | 48.88 s | 122.3 s | 56.3 s | 6/69 (8.70%) | 79.4% | 100% |
| Maya, full conversation | 51.256 s | 93.4 s | 20.7 s | 5/74 (6.76%) | 78.1% | 100% |

Combined saved synthetic consultations: 14/185 word edits (7.57% WER), 696/881 assigned reference frames (79.0%), and 100% correct fixed roles among assigned frames. These are synthetic integration results, not clinical accuracy. Setup samples reuse the fixture voices; independent-utterance matching is tested separately with LibriSpeech. Processing beyond capture took 33.5–73.4 seconds, so a five-second live-latency claim is unsupported. Raw results are in the ignored runtime-finalized/runtime-extended JSON and score files.

The HTTP suite also verified approval acknowledgment, private access, medicine handoff, one-time dispensing and the original module logins. Independent review recomputed these metrics and found no additional code blocker, giving a qualified local-demo pass. Full accuracy acceptance remains open for spontaneous mixed speech, overlap, voice disguise, numbers and physical microphones.

## Reproduce checks

```powershell
npm test
npm run typecheck
.\.venv-homeopathy\Scripts\python.exe -m unittest discover -s tests -p 'test_homeopathy_*.py'
.\.venv-homeopathy\Scripts\python.exe -m unittest discover -s tests -p test_speech_eval.py
.\.venv-homeopathy\Scripts\python.exe scripts/evaluate-homeopathy-speech.py infer --manifest test-output/speech-evaluation/audio.json --profile sherpa-qwen --model-path test-output/models/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25 --max-new-tokens 1024 --passage-mode --output test-output/speech-evaluation/decoded-app-qwen.json
.\.venv-homeopathy\Scripts\python.exe scripts/evaluate-homeopathy-speech.py score --predictions test-output/speech-evaluation/decoded-app-qwen.json --references fixtures/speech-evaluation-references.json --output test-output/speech-evaluation/scores-app-qwen.json
$env:HOMEOPATHY_BROWSER_RECORD='true'
node tests/homeopathy-browser.mjs
$env:HOMEOPATHY_SMOKE_SPEECH='true'
node tests/homeopathy-smoke.mjs
```

Run Chrome and WebSocket inference sequentially. On this Windows test host, asyncio protocol tests require loopback access even when recognizers are mocked. Local corpus audio is intentionally ignored; the catalog identifies source rows and checksums, and the harness also accepts other untranscribed audio through an audio-only manifest. Do not supply reference fields to `infer`.

## Corpus attribution and remaining limits

FLEURS: Google / Conneau et al., [dataset](https://huggingface.co/datasets/google/fleurs), CC-BY-4.0. MUCS: Diwan et al., MUCS 2021, [OpenSLR 104](https://www.openslr.org/104/), CC-BY-SA-4.0; a mirror declares CC-BY-4.0, but this evaluation retains the original stricter attribution. LibriSpeech: Panayotov et al., [OpenSLR 12](https://www.openslr.org/12/), CC-BY-4.0. Reference excerpts retain their respective source licenses. Synthetic examples come from the existing Calmed generator and are not natural patients.

Natural examples here are read speech and lectures. Physical USB microphones, room acoustics, loudspeakers, spontaneous clinical speech and every possible voice disguise have not been graded. Reviewers must not equate green unit tests, anonymous diarization scores, or flagged-error acknowledgment with perfect recognition.

## Browser and regression checks

The final Chrome file-backed-microphone run passed the combined Reception/Doctor workspace, 390-pixel layout, all three distinct prerecorded examples and seeking, microphone preview, cancelled voice setup, one sample then Skip, saved-recording retry after WebSocket disconnection, byte-identical saved WAV replay, and simulated USB input selection/capture/removal. It exercises the browser/device-handling code; no physical USB microphone or room speaker was measured.

Final checks: 31 speech Python tests, 13 evaluation-harness tests, 25 application unit tests, scoped ESLint, production build/TypeScript, Homeopathy HTTP/speech integration and Chrome recording checks passed. The updated launcher also rebuilt and started the recovery-enabled service successfully. The three proper live consultations and final Chrome recording run passed; independent review qualified the local demo. Physical microphone rehearsal remains a separate requirement.
