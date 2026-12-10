# Jeevandeep Foundation Homeopathy demo

Run locally in Chrome or Edge at `http://127.0.0.1:3000`. Use fictional conversations with two consenting participants and keep Calmed, the speech service, and Ollama on the laptop. The five other sandbox cards use their existing logins.

## Set up Calmed

1. Create an empty PostgreSQL database named `calmed_homeopathy_demo`. In the local environment, set `DATABASE_URL` to it, set `HOMEOPATHY_DEMO_ENABLED=true`, and generate a private `HOMEOPATHY_SPEECH_SECRET` of at least 32 random characters. Set `AUTH_URL=http://127.0.0.1:3000` and configure `AUTH_SECRET` as usual. Never point demo services at the shared clinic database.
2. Apply the migrations, seed the fictional Jeevandeep clinic, and start Calmed.

```powershell
# Export the same disposable DATABASE_URL and HOMEOPATHY_DEMO_ENABLED=true
# in this PowerShell session before running the seed.
npm run db:generate
npm run db:deploy
npx --no-install tsx scripts/seed-homeopathy.ts
node node_modules/next/dist/bin/next dev --turbopack --hostname 127.0.0.1
```

Open `/login`. All five regular Calmed modules are available alongside Jeevandeep Foundation. Under Homeopathy choose **Doctor**, **Reception**, or **Pharmacy**. In Doctor, **Show Reception + Doctor** opens both desks side by side for the presentation. The combined demo authorizes the demo doctor to check patients in, and the waiting list refreshes automatically. **Switch role** returns to the full login page.

- **Reception** checks in one of the fictional patients. The doctor's patient picker marks the patient **Waiting**.
- **Doctor** chooses a patient, records or opens their example, and reviews who spoke. **Medicine instructions** is optional. Enter pills per dose, times per day, days, the exact timing, and any general instructions. **Send to pharmacy** sends the doctor's entries for dispensing. **Finish visit** clears the waiting check-in.
- **Pharmacy** sees the doctor's instructions and total pill quantity. **Mark dispensed** uses the existing stock logic. Pharmacy and Reception have no access to the consultation audio or case history.

## Install local models

Use Python 3.13 with [WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit/tree/v0.2.28) and [faster-whisper](https://github.com/SYSTRAN/faster-whisper/tree/v1.2.1). The default recognizes mixed Hindi and English with [Oriserve’s Hinglish Swift model](https://huggingface.co/Oriserve/Whisper-Hindi2Hinglish-Swift), served from a [pinned CTranslate2 conversion](https://huggingface.co/MSpider3/whisper-hindi2hinglish-swift-ct2/tree/484362f23d657c07c2762ce1c52d7b4a7ab49d25). Live Hindi appears in Roman script. WeSpeaker matches acoustic windows against the Doctor and Patient samples. Set the same `HOMEOPATHY_SPEECH_SECRET` in this terminal as in Calmed.

```powershell
uv venv --python 3.13 .venv-homeopathy
uv pip install --python .venv-homeopathy/Scripts/python.exe -r scripts/homeopathy-requirements.txt
# The launcher sets HOMEOPATHY_SPEAKER_MODEL, HOMEOPATHY_FINAL_MODEL and
# HOMEOPATHY_RECOVERY_MODEL, verifies/downloads weights, then works offline.
# For a manual start, export those local model paths and the shared secret first.
.\.venv-homeopathy\Scripts\python.exe scripts/homeopathy-speech.py --asr-coalesce-min-s 2 --pcm-input
```

If native Windows dependencies fail, use Python 3.13 in WSL2 with the same requirements and command, using the Linux venv path. Confirm that Windows localhost forwarding reaches port 8000. The first launch downloads the model weights. Record the resolved versions with `uv pip freeze --python .venv-homeopathy/Scripts/python.exe` and retain the warmed model cache on the presentation laptop.

The service defaults to CPU on Windows. To compare with generic multilingual Whisper, set `HOMEOPATHY_ASR_PROFILE=whisper` and use `--model small --language auto --backend faster-whisper --backend-policy localagreement`. The demo does not run a separate NeMo diarizer: speaker changes come from enrolled voice embeddings. Pauses can refine a detected boundary but do not determine the speaker.

Install [Ollama for Windows](https://github.com/ollama/ollama/blob/main/docs/windows.mdx) and run `ollama pull qwen3:4b` while its local server is running. Calmed sends only the reviewed transcript to the local Ollama process when **Organize with AI** is selected. If Ollama is unavailable, the doctor can still organize, save, and approve passages manually.

## Rehearse the demo

- **Ira Sen, first visit.** Start with “Is the cable connected?” Then ask “Can you walk me through a normal day?” Answer “सुबह सात बजे उठती हूँ, and I get home around seven. मुझे लगता है मैं सबको निराश कर रही हूँ।” Follow up about sleep, appetite, work, and family. Include “I don’t feel dizzy” and a specific number such as “I woke up twice.” Delete the equipment chatter from the draft while retaining it in the source transcript.
- **Kabir Das, follow-up.** Describe a previous symptom and explicitly say it is absent now. Repeat a worry with a different meaning or emphasis. The speaker and wording should stay attached to each passage.
- **Maya Rao, difficult recording.** Leave a long silent pause, speak more quietly, interrupt once, and try one brief overlap. Check the audio before correcting uncertain attribution.

After **Start recording**, complete voice setup first. Select **Sample doctor voice**, speak for three to fifteen seconds, and **Save doctor sample**. Repeat for the patient. Press **Begin consultation** to start the visit recording. Both sample windows name the voices acoustically throughout the session. Final recognition hears only the consultation, and final turn tracking starts at its boundary. The setup speech is removed from the saved WAV, transcript and case history, and consultation timestamps begin at zero. Do not speak until **Recording consultation** appears.

Calmed checks the acoustic voice samples directly after both are captured. Use two different people and aim for six to ten seconds each. If samples are too similar or unclear, use **Record samples again** or review roles manually. One person changing their voice is not a reliable two-speaker test. Use **Hear speaker** to check the final labels. If recognition must be retried from a saved consultation after reloading, confirm roles again because the discarded setup audio is no longer available.

The live transcript is provisional. **Finish** runs the local Qwen3-ASR INT8 quality pass on bounded consultation passages, then verifies speaker roles. If a passage uses an unrelated script, a local Whisper model retries it from audio; recovered wording still requires confirmation. Passage timestamps locate audio regions rather than individual words. If a number/negation differs from the live draft, unexpected script appears, or recovery was needed, replay the highlighted passage, correct it if necessary, and tick **I checked this wording against the recording** before approval. Check all numbers and negations, including unhighlighted ones. Background noise and overlapping speech still require review.

Ira, Kabir and Maya each have a different **Prerecorded example**. Use **Play full recording** or any transcript timestamp. The written examples show Hindi in Devanagari. The live model writes Hindi phonetically in Roman letters.

## Verify on the presentation microphone

- Open **Microphone settings**, then **Check microphone** with both speakers in place. After eight seconds, listen to the local preview. Select the intended input and adjust placement or Windows input level if the meter clips or either speaker is too quiet. The preview stays in the browser and is separate from the consultation.
- With an annotated reference, measure the interval from speech to visible text (target at most five seconds), the percentage of utterance boundaries within one second (target at least 95%), and normalized word accuracy including code switching (target at least 90%). Check negations, numbers and emotional statements manually.
- Capture ten minutes and compare the displayed duration with the WAV duration (difference at most 250 ms). Repeat with a pause. Verify that the final utterance appears after **Finish** and that playback seeks to the correct passage.
- Disconnect the microphone or stop the speech service partway through one test. Finish, repair the connection, and use **Retry transcription** on the saved audio. Repeat the whole rehearsal twice before presenting.
- Check the approved record as the doctor. Sign in as a receptionist or ordinary doctor and verify consultation endpoints are unavailable.

The timing targets require the physical microphone rehearsal. Recognition and speaker labels are drafts. When speakers overlap, replay and confirm each included passage before approval. **Delete demo session** removes both the stored text and audio from the disposable database.

For a scripted check on the seeded disposable database, run `node tests/homeopathy-smoke.mjs`. Set `HOMEOPATHY_SMOKE_SPEECH=true` to stream the fixture through the running speech service, or `HOMEOPATHY_SMOKE_NOTES=true` to include a real Ollama draft.
On Windows, `node tests/homeopathy-browser.mjs` checks playback, seeking, and the mic preview in Chrome using the synthetic WAV as its microphone input.
See [the microphone and speaker evaluation](../evals.md) for the full test run, the measured speaker scores, and the external microphone checklist.

## Start the presentation

From the project directory run `./scripts/start-homeopathy-demo.ps1 -Restart` in PowerShell after updating code. This starts the disposable database, adds missing fictional demo accounts without resetting existing records, rebuilds Calmed and restarts the recognized demo services. It verifies the speaker/Qwen model checksums and downloads missing models; the first Qwen archive is approximately 838 MiB. Wait for **Demo ready** and open `http://127.0.0.1:3000/login`. Service logs are under the ignored `test-output` directory. Subsequent starts can omit `-Restart` when no code has changed.

The model sources, attribution, measured results and limitations are in [the speech evaluation](HOMEOPATHY_SPEECH_EVALUATION.md). The launcher warms the live/recovery model cache before setting offline mode; recovery weights add approximately 781 MiB on first setup. No ElevenLabs account, paid transcription key or patient-audio upload is used.

Open Homeopathy as Doctor and select **Show Reception + Doctor**. Check in Ira in the left panel, then use the doctor panel to open Ira's example or register voices and begin a new consultation. Give a brief fictional conversation, finish, review, and optionally send medicine instructions. The original five module cards can be shown again through **Switch role**.
