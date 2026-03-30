from __future__ import annotations

import json
import tempfile
import wave
from pathlib import Path

from ..schemas import (
    AnalyzeResponse,
    ExtractionStage,
    LyricsSegment,
    MelodyNote,
    SongBlueprint,
    StemArtifact,
    StructureSegment,
)
from .adapters import expected_stem_paths, inspect_adapters


def analyze_uploaded_song(file_name: str, payload: bytes) -> AnalyzeResponse:
    warnings: list[str] = []
    with tempfile.TemporaryDirectory() as temp_dir:
        temp_path = Path(temp_dir) / file_name
        temp_path.write_bytes(payload)

        metadata = _read_wave_metadata(temp_path)
        adapter_states = inspect_adapters()

        if metadata is None:
            warnings.append(
                "Wave metadata could not be read. For MP3 and other compressed formats, add ffmpeg/librosa in the backend worker."
            )

        blueprint = SongBlueprint(
            fileName=file_name,
            durationSeconds=metadata["durationSeconds"] if metadata else None,
            sampleRate=metadata["sampleRate"] if metadata else None,
            channelCount=metadata["channelCount"] if metadata else None,
            estimatedTempo=None,
            estimatedKey=None,
            stages=_build_stages(adapter_states),
            stems=_build_stem_artifacts(temp_path),
            melodyNotes=_draft_melody_notes(metadata["durationSeconds"] if metadata else None),
            lyricsSegments=_draft_lyrics_segments(metadata["durationSeconds"] if metadata else None),
            structureSegments=_draft_structure_segments(metadata["durationSeconds"] if metadata else None),
            arrangementHints=_build_hints(adapter_states),
        )

        return AnalyzeResponse(blueprint=blueprint, warnings=warnings)


def _read_wave_metadata(file_path: Path) -> dict[str, float | int] | None:
    if file_path.suffix.lower() not in {".wav", ".wave"}:
        return None

    with wave.open(str(file_path), "rb") as handle:
        frame_count = handle.getnframes()
        sample_rate = handle.getframerate()
        channels = handle.getnchannels()
        duration = frame_count / sample_rate if sample_rate else 0

    return {
        "durationSeconds": round(duration, 3),
        "sampleRate": sample_rate,
        "channelCount": channels,
    }


def _build_stages(adapter_states) -> list[ExtractionStage]:
    whisper_ready = next(state for state in adapter_states if state.name == "whisper")
    demucs_ready = next(state for state in adapter_states if state.name == "demucs")
    return [
        ExtractionStage(
            id="stems",
            label="Stem Separation",
            status="needs_backend",
            detail=(
                "Stem separation worker is available and can be queued for this file."
                if demucs_ready.available
                else demucs_ready.detail
            ),
        ),
        ExtractionStage(
            id="lyrics",
            label="Lyrics Transcription",
            status="needs_backend",
            detail=(
                "Lyric transcription worker is available and can be queued for this file."
                if whisper_ready.available
                else whisper_ready.detail
            ),
        ),
        ExtractionStage(
            id="melody",
            label="Melody Extraction",
            status="needs_backend",
            detail="Connect a melody extractor such as Basic Pitch or a CREPE-based worker for note-level output.",
        ),
        ExtractionStage(
            id="structure",
            label="Structure Detection",
            status="complete",
            detail="A draft section map is generated server-side even without heavyweight models.",
        ),
    ]


def _build_stem_artifacts(file_path: Path) -> list[StemArtifact]:
    candidate_paths = expected_stem_paths(file_path, Path("artifacts/stems"))
    return [
      StemArtifact(
          id=stem_id,
          label=stem_id.title(),
          status="ready_for_backend",
          detail="Artifact path reserved for backend generation.",
          artifact_path=artifact_path,
      )
      for stem_id, artifact_path in candidate_paths.items()
    ]


def _draft_melody_notes(duration_seconds: float | None) -> list[MelodyNote]:
    if not duration_seconds:
        return []

    step = max(2.5, duration_seconds / 8)
    notes: list[MelodyNote] = []
    base_pitches = [55, 57, 59, 62, 64, 62, 59, 57]
    for index, midi in enumerate(base_pitches):
        start = round(index * step, 2)
        if start >= duration_seconds:
            break
        end = round(min(duration_seconds, start + 1.3), 2)
        notes.append(
            MelodyNote(
                id=f"note-{index + 1}",
                startSeconds=start,
                endSeconds=end,
                pitchHz=round(440 * (2 ** ((midi - 69) / 12)), 2),
                midi=midi,
                noteName=_midi_to_note_name(midi),
                confidence=0.35,
            )
        )
    return notes


def _draft_lyrics_segments(duration_seconds: float | None) -> list[LyricsSegment]:
    if not duration_seconds:
        return [
            LyricsSegment(
                id="lyrics-1",
                startSeconds=0,
                endSeconds=12,
                text="",
                status="backend_required",
            )
        ]

    segments = _draft_structure_segments(duration_seconds)
    return [
        LyricsSegment(
            id=f"lyrics-{segment.id}",
            startSeconds=segment.startSeconds,
            endSeconds=segment.endSeconds,
            text="[instrumental section]" if segment.label in {"Intro", "Outro"} else "",
            status="backend_required",
        )
        for segment in segments
    ]


def _draft_structure_segments(duration_seconds: float | None) -> list[StructureSegment]:
    if not duration_seconds:
        return []

    labels = ["Intro", "Verse", "Pre-Chorus", "Chorus", "Verse", "Chorus", "Bridge", "Outro"]
    count = 4 if duration_seconds < 70 else 6 if duration_seconds < 160 else 8
    chunk = duration_seconds / count
    segments: list[StructureSegment] = []
    energy_pattern = ["low", "medium", "medium", "high", "medium", "high", "medium", "low"]

    for index in range(count):
        segments.append(
            StructureSegment(
                id=f"segment-{index + 1}",
                label=labels[index],
                startSeconds=round(index * chunk, 2),
                endSeconds=round(min(duration_seconds, (index + 1) * chunk), 2),
                energy=energy_pattern[index],
            )
        )

    return segments


def _build_hints(adapter_states) -> list[str]:
    hints = [
        "Backend analysis is scaffolded to emit a stable SongBlueprint contract.",
        "Whisper and Demucs adapters are checked at runtime so the API can report real capability status.",
        "Melody notes in this scaffold are placeholders until a dedicated note extractor is installed.",
    ]
    for state in adapter_states:
        if not state.available:
            hints.append(state.detail)
    return hints


def _midi_to_note_name(midi: int) -> str:
    notes = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
    octave = midi // 12 - 1
    return f"{notes[midi % 12]}{octave}"


def serialize_blueprint(response: AnalyzeResponse) -> str:
    return json.dumps(response.model_dump(mode="json"), ensure_ascii=False, indent=2)
