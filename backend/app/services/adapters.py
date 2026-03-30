from __future__ import annotations

import importlib.util
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class AdapterState:
    name: str
    available: bool
    detail: str


def inspect_adapters() -> list[AdapterState]:
    return [
        inspect_whisper_adapter(),
        inspect_demucs_adapter(),
    ]


def inspect_whisper_adapter() -> AdapterState:
    if importlib.util.find_spec("whisper") is None:
        return AdapterState(
            name="whisper",
            available=False,
            detail="Install `openai-whisper` to enable real timestamped lyric transcription.",
        )

    return AdapterState(
        name="whisper",
        available=True,
        detail="`openai-whisper` is importable and can back lyric transcription jobs.",
    )


def inspect_demucs_adapter() -> AdapterState:
    if importlib.util.find_spec("demucs") is None:
        return AdapterState(
            name="demucs",
            available=False,
            detail="Install `demucs` to enable backend stem separation jobs.",
        )

    return AdapterState(
        name="demucs",
        available=True,
        detail="`demucs` is importable and can back vocal/accompaniment separation jobs.",
    )


def expected_stem_paths(source_file: Path, output_root: Path) -> dict[str, str]:
    stem_root = output_root / source_file.stem
    return {
        "vocals": str(stem_root / "vocals.wav"),
        "drums": str(stem_root / "drums.wav"),
        "bass": str(stem_root / "bass.wav"),
        "other": str(stem_root / "other.wav"),
        "accompaniment": str(stem_root / "accompaniment.wav"),
    }
