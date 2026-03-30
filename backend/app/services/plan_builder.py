from __future__ import annotations

from ..schemas import GenerationPlan, SongBlueprint, TargetSpec


def build_generation_plan(blueprint: SongBlueprint, target: TargetSpec) -> GenerationPlan:
    singer_line = (
        f"Specific artist target: {target.singerValue}"
        if target.singerMode == "specific_artist"
        else f"Voice class target: {target.singerValue}"
    )
    tempo_text = f"{round(target.tempoRatio * 100)}% of the source tempo"
    key_text = f"{target.keyShift:+d} semitones"
    structure_summary = ", ".join(
        f"{segment.label} {_format_time(segment.startSeconds)}-{_format_time(segment.endSeconds)}"
        for segment in blueprint.structureSegments[:4]
    )

    return GenerationPlan(
        headline=f"{blueprint.fileName} -> {target.genre} rewrite",
        summary=(
            "Rebuild the song from extracted melody, lyric lanes, and structure. "
            f"{singer_line}. Lead target: {target.leadInstrument}. "
            f"Tempo target: {tempo_text}. Key target: {key_text}."
        ),
        steps=[
            "Run stem separation to isolate vocals and accompaniment before re-arrangement.",
            "Run lyric transcription and align the result onto the blueprint lyric lanes.",
            f"Generate a {target.genre} accompaniment with {target.leadInstrument} as the featured lead.",
            f"Render a new vocal take for {target.singerValue} while preserving the extracted melody contour.",
            f"Apply tempo {tempo_text} and transpose the arrangement by {key_text} before final mixing.",
            (
                f"Use the draft structure map as the arrangement skeleton: {structure_summary}."
                if structure_summary
                else "Use the uploaded song structure as the arrangement skeleton."
            ),
        ],
        warnings=[
            "Named artists should only be enabled for licensed or user-provided voice models.",
            "This backend scaffold exposes hooks for real models but does not bundle heavyweight checkpoints.",
            target.arrangementPrompt or "No extra arrangement note provided.",
        ],
    )


def _format_time(seconds: float) -> str:
    minutes = int(seconds // 60)
    secs = round(seconds % 60)
    return f"{minutes}:{secs:02d}"
