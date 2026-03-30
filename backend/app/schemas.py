from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


StageStatus = Literal["idle", "running", "complete", "needs_backend"]
SingerMode = Literal["voice_class", "specific_artist"]
StemStatus = Literal["ready_for_backend", "estimated", "available", "unavailable"]
LyricsStatus = Literal["backend_required", "editable", "available"]
EnergyLevel = Literal["low", "medium", "high"]


class ExtractionStage(BaseModel):
    id: str
    label: str
    status: StageStatus
    detail: str


class StemArtifact(BaseModel):
    id: str
    label: str
    status: StemStatus
    detail: str
    artifact_path: str | None = None


class MelodyNote(BaseModel):
    id: str
    startSeconds: float
    endSeconds: float
    pitchHz: float
    midi: int
    noteName: str
    confidence: float


class LyricsSegment(BaseModel):
    id: str
    startSeconds: float
    endSeconds: float
    text: str
    status: LyricsStatus


class StructureSegment(BaseModel):
    id: str
    label: str
    startSeconds: float
    endSeconds: float
    energy: EnergyLevel


class SongBlueprint(BaseModel):
    fileName: str
    durationSeconds: float | None = None
    sampleRate: int | None = None
    channelCount: int | None = None
    estimatedTempo: int | None = None
    estimatedKey: str | None = None
    stages: list[ExtractionStage] = Field(default_factory=list)
    stems: list[StemArtifact] = Field(default_factory=list)
    melodyNotes: list[MelodyNote] = Field(default_factory=list)
    lyricsSegments: list[LyricsSegment] = Field(default_factory=list)
    structureSegments: list[StructureSegment] = Field(default_factory=list)
    arrangementHints: list[str] = Field(default_factory=list)


class TargetSpec(BaseModel):
    genre: str
    singerMode: SingerMode
    singerValue: str
    leadInstrument: str
    tempoRatio: float
    keyShift: int
    arrangementPrompt: str = ""


class GenerationPlan(BaseModel):
    headline: str
    summary: str
    steps: list[str]
    warnings: list[str]


class AnalyzeResponse(BaseModel):
    blueprint: SongBlueprint
    warnings: list[str] = Field(default_factory=list)


class PlanRequest(BaseModel):
    blueprint: SongBlueprint
    targetSpec: TargetSpec


class PlanResponse(BaseModel):
    plan: GenerationPlan


class RenderedAsset(BaseModel):
    fileName: str
    relativePath: str
    downloadUrl: str
    durationSeconds: float
    sampleRate: int
    warnings: list[str] = Field(default_factory=list)


class AdapterCapability(BaseModel):
    adapter: str
    available: bool
    detail: str


class CapabilitiesResponse(BaseModel):
    adapters: list[AdapterCapability]
