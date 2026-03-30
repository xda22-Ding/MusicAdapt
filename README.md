# Song Blueprint Studio

Song Blueprint Studio now has an end-to-end finished-track path for music adaptation.

## Repository Safety

This repository is prepared for public source release, but it is intentionally scoped to code and docs.

- Do not commit copyrighted songs, lyrics, stems, checkpoints, or exported remixes.
- The public UI defaults to broad voice classes such as `成熟男声` and `清亮女声`.
- Named-artist voice targets are not exposed in the public build by default.
- This project is a technical demo, not a license to upload, clone, or distribute protected music or voices.
- Before any commercial or public deployment, review copyright, right-of-publicity, and platform policy requirements in your region.

You can upload a source song, choose a target setup such as:

- `folk + mature male voice + acoustic guitar + slower tempo`
- `ballad + bright female voice + piano lead`
- `hip hop + synth lead + lower key + slower groove`

and render a downloadable demo WAV from the backend.

The blueprint workflow is still available when you want a reusable song representation:

- melody contour
- lyric lanes
- structure map
- target spec for `genre`, `singer`, `lead instrument`, `tempo`, and `key shift`

## Product direction

The intended workflow is:

1. Upload a song.
2. Extract or draft its reusable blueprint.
3. Edit the blueprint if needed.
4. Attach a target spec such as:
   `folk + mature male voice + piano lead + slower tempo`
5. Hand the blueprint and target spec to a backend pipeline for true re-arrangement and re-singing.

## What works now

- finished demo WAV generation through `POST /api/v1/render/generate`
- frontend presets for larger transformations such as `摇滚 -> 民谣`, `男声 -> 女声`, and `吉他 -> 钢琴`
- backend status detection in the UI so users can see whether rendering is available
- public-build guardrail that hides named-artist voice targets by default
- backend-first blueprint analysis with local fallback
- local browser analysis for draft tempo, key, melody contour, and section structure
- editable lyric lanes and section labels
- a generated transformation plan based on the extracted blueprint and your target spec
- a backend contract scaffold in `backend/`

## What still needs a backend model stack

- clean stem separation
- true lyric transcription
- singer re-rendering
- real arrangement generation
- final audio synthesis and mixing

## Run locally

```bash
npm install
npm run dev:full
```

This starts both:

- the Vite frontend
- the FastAPI backend

If you want to run them separately:

Frontend:

```bash
npm run dev
```

Backend:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
./run.sh
```

Or from the repo root:

```bash
npm run dev:backend
```

The backend service exposes:

- `GET /health`
- `GET /api/v1/capabilities`
- `POST /api/v1/blueprint/analyze`
- `POST /api/v1/blueprint/plan`
- `POST /api/v1/render/generate`

## Suggested backend modules

- stem separation: Demucs-class model
- lyrics transcription: Whisper-class model
- melody refinement: note/MIDI extractor such as Basic Pitch
- voice rendering: singer class or licensed artist model
- arrangement generation: genre-specific accompaniment builder

## Current finished-output path

The backend now includes a practical render pipeline that can already output a demo WAV:

- upload source song
- set `genre / singer / lead instrument / tempo / key`
- call `POST /api/v1/render/generate`
- preview or download the generated WAV from `/artifacts/generated/...`

This path is already end-to-end, but it is still a DSP-plus-synthesis demo renderer rather than a true lyric-conditioned singer model.

## Public GitHub Checklist

- keep the repository code-only
- keep `.env` files, API keys, rendered audio, and user uploads out of git
- keep named-artist voice features behind a private or licensed-only flag
- add a project license and third-party notices
- avoid using protected songs or artist names in screenshots, demos, or fixtures

See [THIRD_PARTY_NOTICES.md](/Users/neilding/Desktop/JobHunting/PersonalProject/MusicAdaptation/THIRD_PARTY_NOTICES.md) for the dependency notice summary.

## Good next upgrades

- add AI stem separation for more precise vocal and instrument control
- add text prompts for arrangement changes
- support batch export and A/B preset comparisons
