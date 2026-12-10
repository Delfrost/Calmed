# Homeopathy microphone and speaker evaluation

Use the disposable Homeopathy database and the bundled fictional dialogue. For local services, follow [Homeopathy setup](docs/HOMEOPATHY_DEMO.md). The tests do not connect to a clinic database or use a real consultation.

## 10 December speech quality upgrade

See [the complete audio-only comparison and independent review record](docs/HOMEOPATHY_SPEECH_EVALUATION.md). The recognizer now compares real acoustic enrollment samples and runs a local Qwen3-ASR INT8 passage-quality pass after Finish. Live text is provisional. Similar, weak or mixed voices remain Unconfirmed; setup audio stays outside the saved consultation.

The paired 14-case development evaluation measured natural WER 42.2% → 22.3% and synthetic consultation WER 23.6% → 9.45%, under the documented script conventions. Punctuation also improved. The selected pipeline uses Qwen on bounded passages and retries unrelated-script passages with local Whisper; every recovery requires review. Noise still produced a negation error; recognized negation/digit disagreements and unexpected scripts also highlight wording that requires audio-review acknowledgment before approval. This is a targeted check, not a guarantee against every transcription error.

The fixed recovery policy was also checked on eight fresh, preselected public clips (55.060 seconds): read speech had 11/74 word errors and mixed lectures 28/52, unchanged with recovery because no passage triggered it. These results do not establish reliable spontaneous clinical recognition. Neither those clips nor the original 14 are presentation-microphone recordings.

### Microphone and playback checks

Unit checks cover resampling at 16/44.1/48 kHz, gain/clipping and timing. Chrome checks cover file-backed capture, input selection, preview, pause/resume, simulated USB removal and saved-recording retry. Byte equality verifies that the stored consultation sound is preserved. Windows currently reports the internal Realtek microphone array and speakers as available; listed Bluetooth headsets report Unknown. That enumeration recorded no audio and does not verify an external microphone, room sound or speaker playback quality.

### Ponytail audit for this upgrade

The implementation reuses the existing capture worklet, session schema, review screen and installed ASR library. Enrolled voice embeddings replace the heavyweight live NeMo diarizer. Alternate recognition loads lazily and only retries a bounded problematic passage; failed recovery retains primary words and the review flag. Whole-model replacements and unconditional VAD merging were rejected after measured regressions. Final decoding and turn tracking exclude setup words while preserving their acoustic enrollment windows.

Independent review recomputed the development metrics and checked audio/reference/model hashes, role labeling, source-time bounds, sample removal, review-flag persistence and failure recovery. Its acceptance is qualified for a reviewed local demo. Natural mixed speech, deliberate voice disguise, simultaneous overlap and the actual presentation hardware still need direct validation.

The actual enrollment/matching path correctly assigned all 33 pairwise queries from four held-out LibriSpeech narrators, reusing 11 unique query windows. Four same-person controls were rejected. Hindi lecture-group results were more conservative and are reported separately. These are not physical-microphone or spontaneous-clinical accuracy claims.

Additional regression gates:

| Check | Required outcome |
|---|---|
| Acoustic enrollment | Compare the two actual sample signals before consultation; warn on weak or similar voices. Re-recording restarts setup cleanly. |
| One sample then Skip | Discard partial enrollment state; consultation finalization and retry remain valid. |
| Wording review | Keep raw words; persist the review flag; block approval of flagged included wording until acknowledged. Editing corrected wording resets acknowledgment. |
| Quality-pass failure | Keep captured WAV recoverable and require Retry rather than saving a falsely finalized draft. |
| Sound preservation | A consultation WAV has the same SHA-256 before recognition retry and after saved replay. Enrollment/final ASR must not mutate input PCM. |
| Passage segmentation | Preserve contiguous audio coverage, protect calibration cuts, keep tiny fragments in context, and leave known multi-track passages Unconfirmed. |

Run `./scripts/start-homeopathy-demo.ps1 -Restart` after updating code so existing processes do not serve an older UI or recognizer. The final runtime/browser checks passed; exact timings, assigned-role coverage, candidate failures and physical-hardware limits are recorded in the linked report. Three separate synthetic consultations scored 14/185 word edits (7.57% WER), with 79.0% fixed-role coverage and 100% precision among assigned frames. Setup audio was excluded before final recognition and from saved replay. This does not establish natural clinical or overlapping-speech accuracy.

## Demo handoff check — 10 December

The frozen build passed all 92 isolated cross-module HTTP checks, covering roles, tenant boundaries, patient access, persistence, dispensing, invoices, payment replay, exports and enquiries. The runner required TEST_BASE_URL=http://127.0.0.1:3141 on this Windows host. The running Homeopathy check passed access, replay, transcript and approval checks, then encountered the expected duplicate-check-in rejection because the demonstration patient was already waiting; that existing check-in was preserved. Earlier complete Homeopathy handoff and all five demo login checks passed on this same implementation. Final scoped ESLint passed.

## Automated run

Run in PowerShell from the repository root. Wait for Calmed on port 3000 and the speech service on port 8000 before starting. Run the Chrome and speech checks in sequence because the speech service accepts one session at a time.

```powershell
npm test
npm run typecheck
node node_modules/eslint/bin/eslint.js src/app/homeopathy src/app/api/homeopathy public/homeopathy-audio.js tests/core.test.ts tests/homeopathy-browser.mjs tests/homeopathy-smoke.mjs
$env:HOMEOPATHY_BROWSER_RECORD='true'
node tests/homeopathy-browser.mjs
Remove-Item Env:HOMEOPATHY_BROWSER_RECORD
$env:HOMEOPATHY_SMOKE_SPEECH='true'
$env:HOMEOPATHY_SMOKE_NOTES='true'
node tests/homeopathy-smoke.mjs
Remove-Item Env:HOMEOPATHY_SMOKE_SPEECH, Env:HOMEOPATHY_SMOKE_NOTES
```

| Check | Pass criteria |
|---|---|
| Microphone PCM, unit | For 16, 44.1 and 48 kHz inputs, record 2 seconds of audio across a 3-second pause. Get exactly 32,000 output samples. Check unboosted, +6 dB and +12 dB amplitudes, saturation without integer wraparound, over-range peak reporting, and flush completion. |
| Speaker mapping, unit | Name tracks only when both samples identify different voices, even when Patient speaks first or changes language. Preserve the role across a pause-free turn. Leave a lone match, contaminated samples and two references assigned to one track unconfirmed. Reassigning a whole track clears that role from any other track. |
| Microphone and playback, Chrome | Open the example, play it, seek beyond 46 seconds and reach the end. Capture at least 7.5 seconds from Chrome's file-backed microphone. Simulate connecting USB, request the exact device, verify capture and release, then unplug it during a consultation after pause/resume. Verify the partial recording is saved and playable, and that the selected device is marked disconnected. |
| Speech and speaker inference, HTTP and WebSocket | Run the real local recognizer on the first 21 seconds of the bilingual fixture. Require English and Hindi words, two distinct acoustic tracks, and timestamps within the recording. Score the two possible speaker label assignments on 100 ms reference frames. At least 65% of the known speech must have a single assigned speaker, and at least 80% of those assignments must match the reference voice. This checks coverage and attribution separately and does not measure overall word accuracy. |
| Record review, HTTP | Reject access from other roles and origins and reject invalid voice labels. Save and replay audio, keep a lone sample unconfirmed, preserve source text through edits and notes, approve only the valid review, and delete the test record. |
| Homeopathy workspace, browser and HTTP | Use the three distinct examples. Open only the Homeopathy workspace with its demo accounts and reject hospital API access. Reception checks in without duplicates, the doctor sends explicit instructions, and Pharmacy sees the same wording and calculated quantity and dispenses once. |

## Physical microphone and loudspeaker check

Record the Windows device name, browser, input boost, fixture/script used, and outcome for each step. Use two consenting people reading fictional lines. A simulated USB device does not validate a real microphone, cable, driver, adapter, room or speaker.

1. Plug in the external microphone with Calmed open. Select it by name. Run **Check microphone**, speak from both consultation seats, and play the eight-second preview. Verify the preview is audible on the intended Windows output, both voices are clear, background noise is tolerable, and no clipping warning appears. Leave boost off unless the input is quiet. Try +6 dB and check again before increasing to +12 dB.
2. Start a recording and sample Doctor first, then Patient. Each reads the microphone check line alone for 3–15 seconds. Speak for at least one minute in English, Hindi, and mixed sentences. Have the same speaker switch languages, take two consecutive turns, then let the other person interject with no deliberate pause. Confirm the same voice keeps its role. Repeat with one voice registered twice and verify Calmed leaves the labels unconfirmed. Brief overlap may remain unconfirmed.
3. Pause for five seconds and resume. Verify playback skips the pause and the timestamp buttons seek to the corresponding words. Check numbers, negations, names and symptoms against the written script before approving. Record errors and latency rather than treating synthetic speaker scores as accuracy on live speech.
4. Unplug the USB input mid-sentence. Verify Calmed keeps the captured portion, indicates the selected input disconnected, and does not silently switch devices. Reconnect it, open a fresh session and confirm capture again. Check a playback excerpt on the intended speakers or headphones.

## Ponytail audit

- **Unknown speaker attribution:** WhisperLiveKit's pinned serializer folded unknown speech into Speaker 1. The demo now preserves that uncertainty and leaves the role unconfirmed.
- **Microphone discovery and quality:** The selector updates on device changes. Exact selection fails visibly if unavailable. The existing worklet now supports bounded boost with clipping and quiet feedback, and the microphone check lets the user listen before a consultation.
- **Capture lifecycle:** Failures during audio graph setup release input tracks. The browser test verifies a simulated unplug during recording and recovery of the captured WAV.
- **Precision:** Passage buttons expose the model's fractional timestamps. Voice sample labels remain suggestions. Displaying hundredths of a second does not establish that the model aligned every word that closely.
- **Scope:** Retained the current speech and speaker models and database schema. Physical driver compatibility, playback sound, room acoustics and live word accuracy require the hardware check above.
- **Speaker sample fallback:** The old review could assign every line to Patient after an unclear Doctor sample. Automatic role labels now require two independent matches. If either is unclear, inspect the voice snippets and label the tracks or individual lines.
- **Homeopathy scope and examples:** The separate workspace takes Homeopathy accounts out of the general hospital menus. Each patient's fixture connects its own text with its own WAV. Prescriptions reuse the existing stock and dispensing rules, without sharing the case-history transcript with pharmacy or reception.

## Results

The 9 December demo regression additionally checks that the five standard module cards are visible, Reception and Doctor render together, and voice setup is removed byte-for-byte from the stored WAV. Transcript tests remove sample words, preserve the speaker-role mapping and reset consultation timestamps to zero. Browser recording now registers both samples before **Begin consultation**, then captures only the visit through pause/resume and simulated unplug.

### 9 December verification

- All 23 unit tests passed, including consultation-only text, timestamp reset and retained speaker roles.
- All 92 existing Calmed HTTP regression checks passed against an isolated database.
- Chrome passed the combined Reception + Doctor view, three distinct examples, seeking, microphone preview, simulated USB selection, voice registration, consultation start, pause/resume and playable recovery after disconnect.
- The final rebuilt-browser run also passed cancelling voice setup, releasing the input, immediately restarting and saving both samples before beginning the consultation. Saving a sample flushes its final PCM frames and locks the controls until complete. Debug requests and button readiness checks now fail explicitly rather than hanging or silently skipping clicks.
- Homeopathy HTTP checks passed byte-for-byte removal of setup audio, removal of setup transcript, review/approval/reset, and Reception → Doctor → Pharmacy handoff. All five original module accounts signed in and opened their dashboards.
- The real cached speech service again measured 95.1% assigned speech coverage and 97.4% correct speaker among assigned frames on the bilingual synthetic fixture. The sample windows mapped the distinct tracks to Doctor and Patient.
- A second real-service run prepended separate doctor and patient samples plus the setup boundary to a 21-second consultation. Both identities survived in the saved consultation, with setup audio excluded exactly. This longer fixture measured 94.9% assigned coverage and 96.0% correct speaker among assigned frames.
- Production build, TypeScript, scoped ESLint and launcher syntax checks passed. The demo launcher was exercised against the disposable database and cached models.
- Ponytail review retained the current models, schema and capture pipeline. Setup and consultation now share one acoustic tracker while only consultation audio/text is persisted. Unclear or overlapping tracks still require review, and speaker identities last for the session rather than across future visits.
- Real external microphone, loudspeaker and presenter voices still require the physical rehearsal above. No live-room accuracy or perfect overlapping-speech claim follows from these automated checks.

Run on 7 December 2026 against the local disposable database:

- Unit suite passed all 21 tests. TypeScript, scoped ESLint and the production build passed.
- Chrome passed the full playback and seek check, microphone preview, simulated USB device selection, pause/resume, and playable recovery after an unplug.
- The real speech service passed the bilingual fixture check. It assigned a single speaker to **95.1%** of reference speech frames and attributed **97.4%** of those assigned frames to the correct voice. Both thresholds passed. These are speaker and coverage scores on one synthetic fixture.
- A direct serialization check preserved an unassigned speaker ID and a timestamp of 1.23 seconds.
- The HTTP suite passed access restrictions, audio range playback, voice sample validation and attribution, review, approval, and deletion. Ollama returned valid passage choices and preserved the edited wording.
- Physical USB and loudspeaker verification remains open. The DirectShow probe did not enumerate an audio input in the test session, so no physical microphone or output quality was graded.

Follow-up workspace run:

- All 22 unit tests, the production build, and all 92 existing Calmed HTTP regression checks passed.
- Chrome passed the 390 px layout check, all three prerecorded files, seeking, microphone preview, device selection and the Doctor, Reception and Pharmacy sign-in flow. The recording run also passed simulated USB unplug recovery in the new doctor workspace.
- The isolated Homeopathy HTTP run passed the access and recording checks. A Reception check-in reached the doctor, and the Pharmacy desk displayed the doctor's timing, instructions and calculated quantity. An unauthorized dispense and a second dispense were both rejected. The doctor completed the visit.
- The live speech-service check returned two tracks and the review API mapped the marked sample windows to Doctor and Patient. The same fixture measured 95.1% speech coverage and 97.4% correctly attributed assigned frames.
