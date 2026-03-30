export type ExtractionStageStatus = "idle" | "running" | "complete" | "needs_backend";

export type ExtractionStage = {
  id: string;
  label: string;
  status: ExtractionStageStatus;
  detail: string;
};

export type StemArtifact = {
  id: string;
  label: string;
  status: "ready_for_backend" | "estimated";
  detail: string;
};

export type MelodyNote = {
  id: string;
  startSeconds: number;
  endSeconds: number;
  pitchHz: number;
  midi: number;
  noteName: string;
  confidence: number;
};

export type LyricsSegment = {
  id: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  status: "backend_required" | "editable";
};

export type StructureSegment = {
  id: string;
  label: string;
  startSeconds: number;
  endSeconds: number;
  energy: "low" | "medium" | "high";
};

export type SongBlueprint = {
  fileName: string;
  durationSeconds: number;
  sampleRate: number;
  channelCount: number;
  estimatedTempo: number | null;
  estimatedKey: string | null;
  stages: ExtractionStage[];
  stems: StemArtifact[];
  melodyNotes: MelodyNote[];
  lyricsSegments: LyricsSegment[];
  structureSegments: StructureSegment[];
  arrangementHints: string[];
};

export type SingerMode = "voice_class" | "specific_artist";

export type TargetSpec = {
  genre: string;
  singerMode: SingerMode;
  singerValue: string;
  leadInstrument: string;
  tempoRatio: number;
  keyShift: number;
  arrangementPrompt: string;
};

export type GenerationPlan = {
  headline: string;
  summary: string;
  steps: string[];
  warnings: string[];
};
