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

The Homeopathy card signs in as the fictional doctor. To rehearse the front-desk handoff, sign in separately as `jeevandeep-reception@example.test` with password `calmed-homeopathy-demo`. Book and check in a fictional patient using the existing receptionist workflow. The doctor's queue links directly to that patient's case history. The doctor can also select a fixture from the Homeopathy screen.

## Install local models

Use Python 3.13 with [WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit/tree/v0.2.28) and [faster-whisper](https://github.com/SYSTRAN/faster-whisper/tree/v1.2.1). The requirements include NVIDIA Sortformer through NeMo to distinguish the two voices. Start with multilingual Whisper small. Set the same `HOMEOPATHY_SPEECH_SECRET` in this terminal as in Calmed.

```powershell
uv venv --python 3.13 .venv-homeopathy
uv pip install --python .venv-homeopathy/Scripts/python.exe -r scripts/homeopathy-requirements.txt
.\.venv-homeopathy\Scripts\python.exe scripts/homeopathy-speech.py --model small --language auto --backend faster-whisper --backend-policy localagreement --asr-coalesce-min-s 1 --pcm-input --diarization --diarization-backend sortformer --sortformer-max-speakers 2
```

If native Windows dependencies fail, use Python 3.13 in WSL2 with the same requirements and command, using the Linux venv path. Confirm that Windows localhost forwarding reaches port 8000. The first launch downloads the model weights. Record the resolved versions with `uv pip freeze --python .venv-homeopathy/Scripts/python.exe` and retain the warmed model cache on the presentation laptop.

The service defaults to CPU on Windows to avoid missing CUDA runtime libraries. To reproduce the model downloads used for development, use the [Whisper small snapshot](https://huggingface.co/Systran/faster-whisper-small/tree/536b0662742c02347bc0e980a01041f333bce120) with `--model-path` and the [Sortformer snapshot](https://huggingface.co/nvidia/diar_streaming_sortformer_4spk-v2/tree/84edd514b8ef68004c10086918cd62f2148cbd59) with `--sortformer-model-path`, passing local model paths.

Install [Ollama for Windows](https://github.com/ollama/ollama/blob/main/docs/windows.mdx) and run `ollama pull qwen3:4b` while its local server is running. Calmed sends only the reviewed transcript to the local Ollama process when **Organize with AI** is selected. If Ollama is unavailable, the doctor can still organize, save, and approve passages manually.

## Rehearse the demo

- **Ira Sen, first visit.** Start with “Is the cable connected?” Then ask “Can you walk me through a normal day?” Answer “सुबह सात बजे उठती हूँ, and I get home around seven. मुझे लगता है मैं सबको निराश कर रही हूँ।” Follow up about sleep, appetite, work, and family. Include “I don’t feel dizzy” and a specific number such as “I woke up twice.” Delete the equipment chatter from the draft while retaining it in the source transcript.
- **Kabir Das, follow-up.** Describe a previous symptom and explicitly say it is absent now. Repeat a worry with a different meaning or emphasis. The speaker and wording should stay attached to each passage.
- **Maya Rao, difficult recording.** Leave a long silent pause, speak more quietly, interrupt once, and try one brief overlap. Check the audio before correcting uncertain attribution.

Run the first scenario for five minutes live. Confirm speakers from the first exchange, replay at least five timestamps, organize the case, restore an exclusion, and approve the reviewed history. The included **Prerecorded example** is a one-minute English synthetic rehearsal with a reference transcript. It works without speech models and is explicitly labelled in the app.

## Verify on the presentation microphone

- Use **Check microphone** with both speakers in place. Select the intended input and adjust placement or Windows input level if the meter clips or either speaker is too quiet.
- With an annotated reference, measure the interval from speech to visible text (target at most five seconds), the percentage of utterance boundaries within one second (target at least 95%), and normalized word accuracy including code switching (target at least 90%). Check negations, numbers and emotional statements manually.
- Capture ten minutes and compare the displayed duration with the WAV duration (difference at most 250 ms). Repeat with a pause. Verify that the final utterance appears after **Finish** and that playback seeks to the correct passage.
- Disconnect the microphone or stop the speech service partway through one test. Finish, repair the connection, and use **Retry transcription** on the saved audio. Repeat the whole rehearsal twice before presenting.
- Check the approved record as the doctor. Sign in as a receptionist or ordinary doctor and verify consultation endpoints are unavailable.

The timing targets require the physical microphone rehearsal. Recognition and speaker labels are drafts. When speakers overlap, replay and confirm each included passage before approval. **Delete demo session** removes both the stored text and audio from the disposable database.

For a scripted check on the seeded disposable database, run `node tests/homeopathy-smoke.mjs`. Set `HOMEOPATHY_SMOKE_SPEECH=true` to stream the fixture through the running speech service, or `HOMEOPATHY_SMOKE_NOTES=true` to include a real Ollama draft.
