from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .schemas import (
    AdapterCapability,
    CapabilitiesResponse,
    PlanRequest,
    PlanResponse,
    RenderedAsset,
    TargetSpec,
)
from .services.adapters import inspect_adapters
from .services.analyzer import analyze_uploaded_song
from .services.generator import BACKEND_ROOT, render_finished_track
from .services.plan_builder import build_generation_plan


app = FastAPI(
    title="Song Blueprint Studio Backend",
    version="0.1.0",
    description=(
        "Extraction-first backend scaffold for song blueprint generation, "
        "lyrics/stem adapter inspection, and transformation planning."
    ),
)

artifacts_dir = BACKEND_ROOT / "artifacts"
artifacts_dir.mkdir(parents=True, exist_ok=True)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/artifacts", StaticFiles(directory=artifacts_dir), name="artifacts")


@app.get("/health")
def healthcheck() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/v1/capabilities", response_model=CapabilitiesResponse)
def capabilities() -> CapabilitiesResponse:
    return CapabilitiesResponse(
        adapters=[
            AdapterCapability(
                adapter=state.name,
                available=state.available,
                detail=state.detail,
            )
            for state in inspect_adapters()
        ]
    )


@app.post("/api/v1/blueprint/analyze")
async def analyze(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(status_code=400, detail="A file name is required.")

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    return analyze_uploaded_song(file.filename, payload)


@app.post("/api/v1/blueprint/plan", response_model=PlanResponse)
def build_plan(request: PlanRequest) -> PlanResponse:
    plan = build_generation_plan(request.blueprint, request.targetSpec)
    return PlanResponse(plan=plan)


@app.post("/api/v1/render/generate", response_model=RenderedAsset)
async def generate(
    file: UploadFile = File(...),
    targetSpec: str = Form(...),
) -> RenderedAsset:
    if not file.filename:
        raise HTTPException(status_code=400, detail="A file name is required.")

    payload = await file.read()
    if not payload:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        target_spec = TargetSpec.model_validate_json(targetSpec)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Invalid targetSpec JSON: {exc}") from exc

    uploads_dir = BACKEND_ROOT / "artifacts" / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    source_path = uploads_dir / Path(file.filename).name
    source_path.write_bytes(payload)

    try:
        return render_finished_track(source_path, target_spec)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"Render failed: {exc}") from exc
