# Backend Pipeline Scaffold

The frontend now produces a `SongBlueprint` and a `TargetSpec`. The backend's job is to turn those into real assets.

## What is implemented now

- a runnable FastAPI app in `backend/app/main.py`
- `GET /health`
- `GET /api/v1/capabilities`
- `POST /api/v1/blueprint/analyze`
- `POST /api/v1/blueprint/plan`
- `POST /api/v1/render/generate`

The current backend is intentionally split into two layers:

- API and contract layer: already runnable
- model adapter layer: checks for Whisper and Demucs at runtime and reports whether they are available

## Run it

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
./run.sh
```

Open the docs at `http://127.0.0.1:8000/docs`.

## Current endpoint behavior

### `GET /api/v1/capabilities`

Returns whether optional adapters such as Whisper and Demucs are importable in the environment.

### `POST /api/v1/blueprint/analyze`

Accepts an uploaded song file and returns a backend-friendly `SongBlueprint`.

Right now it does:

- stable contract generation
- WAV metadata parsing when possible
- draft structure, lyric lanes, and placeholder melody notes
- reserved artifact paths for future stem outputs

What it does not yet do:

- real stem separation
- real lyric transcription
- real melody extraction from audio content

### `POST /api/v1/blueprint/plan`

Accepts `blueprint + targetSpec` and returns a transformation plan that later workers can execute.

### `POST /api/v1/render/generate`

Accepts a song file plus `targetSpec` as multipart form data and produces a finished demo WAV.

Right now it does:

- loads the uploaded track
- applies tempo and key transformation
- derives a center vocal proxy
- reshapes the vocal toward the requested singer class
- synthesizes a lead line from the extracted melody contour
- mixes and writes a downloadable WAV to `backend/artifacts/generated`

This is the first working “成品输出” path. It is deliberately pragmatic:

- it produces an actual finished audio file
- it does not yet do true lyric-conditioned singing synthesis
- it does not yet do real Demucs-quality stem separation
- named artists are still just target metadata unless a licensed voice model is connected

For a public GitHub release, keep named-artist targets disabled in the main UI and treat them as private, licensed-only integrations.

## Recommended pipeline

1. `stem_separation`
   Input: source audio file
   Output: vocals, drums, bass, other, accompaniment

2. `lyrics_transcription`
   Input: vocal stem
   Output: timestamped lyrics aligned to blueprint lyric lanes

3. `melody_refinement`
   Input: vocal stem or lead stem
   Output: note-level melody/MIDI aligned to the blueprint melody contour

4. `arrangement_generation`
   Input: blueprint + target spec + accompaniment stem
   Output: target-style arrangement stems and lead instrument arrangement

5. `voice_rendering`
   Input: lyrics + melody + singer target
   Output: synthesized vocal track

6. `final_mix`
   Input: generated stems + rendered vocal
   Output: final master

## Contract shape

The frontend emits `SongBlueprint` and `GenerationPlan`-friendly data. A backend job runner can accept JSON that follows the example contract in `backend/contracts/song-blueprint.example.json`, which matches the `POST /api/v1/blueprint/plan` request body shape.

## Important guardrails

- Named artists should only be enabled for licensed or user-provided models.
- Voice-class targets such as `成熟男声` or `清亮女声` are safer default options.
- Keep every stage idempotent so the user can re-run only lyrics, only stems, or only arrangement when needed.
