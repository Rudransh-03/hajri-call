# voicematch: optional speaker-match sidecar (spec §9.4)

A small FastAPI service. It turns a short WAV into a 256-number "voiceprint" and compares two
voiceprints. Hajri Call uses it only to raise flags (`voice_mismatch`, `voice_reuse`, `voice_drift`).
It never blocks an entry. When it isn't running, every voice result is `unknown`, the home page
shows "Voice match service off", and the voice rules are skipped.

## Run

```bash
docker compose --profile voice up --build   # app + sidecar; a plain `docker compose up` never builds this
curl localhost:8000/health
curl -X POST --data-binary @sample.wav -H 'Content-Type: audio/wav' localhost:8000/embed
curl -X POST -H 'Content-Type: application/json' -d '{"a":[...],"b":[...]}' localhost:8000/compare
```

| Endpoint | In | Out |
|---|---|---|
| `GET /health` | | `{ok, model, dim, threshold}`, or 503 while the model loads / if it failed |
| `POST /embed` | WAV as the raw body (`audio/wav`) or multipart field `file` | `{vector[256], dim, model, seconds, speech_seconds}`; 422 when under 0.5 s of speech is left after silence trimming |
| `POST /compare` | `{a: number[], b: number[]}` | `{cosine, match, threshold}` |

The service accepts PCM 8/16/32-bit, float32 or mu-law WAV at any sample rate. Twilio's 8 kHz
recordings work. Audio is resampled to 16 kHz with scipy before embedding.

## Model choice: Resemblyzer (GE2E)
- **Resemblyzer 0.1.4** (GE2E speaker encoder, 256-d, about 17 MB of weights shipped inside the pip wheel). No
  model download at runtime, so the container also works offline. SpeechBrain ECAPA-TDNN downloads its
  weights from Hugging Face on first use, so it was not chosen.
- CPU-only `torch==2.4.1` comes from the PyTorch CPU index. That keeps the image far smaller than
  the default CUDA wheel. torch 2.4 also still loads the Resemblyzer checkpoint with `weights_only=False`.
- `resemblyzer` is installed with `--no-deps`. Its metadata wants `webrtcvad`, which is source-only and
  needs gcc in the slim image, and the legacy `typing` backport. `webrtcvad-wheels` provides the same
  module prebuilt. `scipy` is pinned to 1.13 because Resemblyzer imports `scipy.ndimage.morphology`.

## Tuning the threshold (default 0.75, the spec's value)
GE2E cosines between two clips of the **same** speaker are typically 0.80–0.95 on clean audio.
Different speakers usually score 0.45–0.75. Phone audio (8 kHz, codec, noisy sites) pulls both
groups down and closer together. To tune it for a deployment:

1. Record 3–5 short Hindi answers (2–6 s each) from each of at least 5 people over the real
   Twilio path, and download them from the Twilio console (Monitor → Recordings) as 8 kHz WAV.
2. Embed every clip (`/embed`), then compute all same-speaker and different-speaker cosines (`/compare`).
3. Pick the threshold where false "mismatch" on the same speaker stays under ~5%. Voice match is
   only a flag, so a missed impostor costs less than flagging a genuine worker who has a cold (E7).
4. Set `VOICEMATCH_THRESHOLD` for both the app and the sidecar (docker-compose passes it through),
   and write the measured distributions in `DECISIONS.md`.

Design notes: under ~1 s of speech gives unstable prints. One-word answers ("haan") are too
short, so the app enrols the onboarding **name** answer and compares longer turns. Colds,
hoarseness and very noisy sites lower same-speaker scores. That's why a mismatch never blocks.
