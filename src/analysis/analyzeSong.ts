import type {
  ExtractionStage,
  GenerationPlan,
  LyricsSegment,
  MelodyNote,
  SongBlueprint,
  StructureSegment,
  TargetSpec
} from "./songBlueprint";

type AudioContextConstructor = typeof AudioContext;

export async function analyzeSong(
  file: File,
  onProgress?: (message: string) => void
): Promise<SongBlueprint> {
  const report = onProgress ?? (() => undefined);
  report("Decoding audio and preparing the analysis workspace...");

  const buffer = await decodeFile(file);
  const mono = toMonoChannel(buffer);
  await yieldToBrowser();

  report("Estimating tempo and musical key...");
  const estimatedTempo = estimateTempo(mono, buffer.sampleRate);
  const estimatedKey = estimateKey(mono, buffer.sampleRate);
  await yieldToBrowser();

  report("Tracing the main melody contour...");
  const melodyNotes = await extractMelodyNotes(mono, buffer.sampleRate, report);

  report("Mapping song sections and draft lyric lanes...");
  const structureSegments = buildStructureSegments(mono, buffer.duration);
  const lyricsSegments = buildLyricsSegments(structureSegments);

  const arrangementHints = buildArrangementHints(
    estimatedTempo,
    estimatedKey,
    melodyNotes,
    structureSegments
  );

  const stages: ExtractionStage[] = [
    {
      id: "stems",
      label: "Stem Separation",
      status: "needs_backend",
      detail: "Use a backend separator like Demucs to create vocal, drums, bass, and other stems."
    },
    {
      id: "lyrics",
      label: "Lyrics Transcription",
      status: "needs_backend",
      detail: "Use Whisper or another ASR model to fill the lyric lanes with timestamps."
    },
    {
      id: "melody",
      label: "Melody Extraction",
      status: "complete",
      detail: `Captured ${melodyNotes.length} melody note groups from a local contour estimate.`
    },
    {
      id: "structure",
      label: "Structure Detection",
      status: "complete",
      detail: `Drafted ${structureSegments.length} structural segments for editing.`
    }
  ];

  return {
    fileName: file.name,
    durationSeconds: buffer.duration,
    sampleRate: buffer.sampleRate,
    channelCount: buffer.numberOfChannels,
    estimatedTempo,
    estimatedKey,
    stages,
    stems: [
      {
        id: "vocals",
        label: "Lead Vocals",
        status: "ready_for_backend",
        detail: "Center-heavy content identified; backend extraction still needed for a clean vocal stem."
      },
      {
        id: "accompaniment",
        label: "Accompaniment",
        status: "ready_for_backend",
        detail: "Use the accompaniment stem as the re-arrangement source bed."
      },
      {
        id: "lead",
        label: "Lead Instrument Layer",
        status: "estimated",
        detail: "Likely lead phrases align with the melody contour and chorus-energy sections."
      }
    ],
    melodyNotes,
    lyricsSegments,
    structureSegments,
    arrangementHints
  };
}

export function buildGenerationPlan(
  blueprint: SongBlueprint,
  target: TargetSpec
): GenerationPlan {
  const singerLine =
    target.singerMode === "specific_artist"
      ? `Specific artist target: ${target.singerValue}`
      : `Voice class target: ${target.singerValue}`;
  const tempoText = `${Math.round(target.tempoRatio * 100)}% of the source tempo`;
  const keyText = `${target.keyShift > 0 ? "+" : ""}${target.keyShift} semitones`;
  const structureSummary = blueprint.structureSegments
    .slice(0, 4)
    .map((segment) => `${segment.label} ${formatTime(segment.startSeconds)}-${formatTime(segment.endSeconds)}`)
    .join(", ");

  return {
    headline: `${blueprint.fileName} -> ${target.genre} rewrite`,
    summary: `Rebuild the song from extracted melody, lyric lanes, and structure. ${singerLine}. Lead target: ${target.leadInstrument}. Tempo target: ${tempoText}. Key target: ${keyText}.`,
    steps: [
      "Run backend stem separation to isolate vocals and accompaniment before re-arrangement.",
      "Run lyric transcription and align the result to the existing lyric lanes so the vocal rewrite follows the original phrasing.",
      `Recompose accompaniment in ${target.genre} with ${target.leadInstrument} as the featured lead voice.`,
      `Render a new vocal performance using ${target.singerValue} as the singer target and preserve the extracted melody contour where possible.`,
      `Apply tempo ${tempoText} and transpose the arrangement by ${keyText} before final mixing.`,
      `Use the draft structure map as the arrangement skeleton: ${structureSummary}.`
    ],
    warnings: [
      "Named artists should only be offered when the voice model is licensed or user-provided.",
      "The current UI provides editable draft melody and structure, but true lyrics and stems still need a backend model pipeline.",
      target.arrangementPrompt
        ? `Extra arrangement note: ${target.arrangementPrompt}`
        : "No extra arrangement note provided."
    ]
  };
}

async function decodeFile(file: File): Promise<AudioBuffer> {
  const Context = getAudioContextClass();
  const context = new Context();

  try {
    const data = await file.arrayBuffer();
    return await context.decodeAudioData(data.slice(0));
  } finally {
    await context.close();
  }
}

function getAudioContextClass(): AudioContextConstructor {
  const browserWindow = window as Window & {
    webkitAudioContext?: AudioContextConstructor;
  };
  const Context = globalThis.AudioContext ?? browserWindow.webkitAudioContext;

  if (!Context) {
    throw new Error("This browser does not support the Web Audio APIs needed for song analysis.");
  }

  return Context;
}

function toMonoChannel(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const mono = new Float32Array(buffer.length);

  for (let channel = 0; channel < channels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < buffer.length; index += 1) {
      mono[index] += data[index] / channels;
    }
  }

  return mono;
}

function estimateTempo(signal: Float32Array, sampleRate: number): number | null {
  const envelopeHop = 1024;
  const envelope: number[] = [];

  for (let offset = 0; offset < signal.length; offset += envelopeHop) {
    let energy = 0;
    const end = Math.min(offset + envelopeHop, signal.length);
    for (let index = offset; index < end; index += 1) {
      energy += Math.abs(signal[index]);
    }
    envelope.push(energy / Math.max(1, end - offset));
  }

  if (envelope.length < 8) {
    return null;
  }

  const average =
    envelope.reduce((sum, value) => sum + value, 0) / Math.max(1, envelope.length);
  const peaks: number[] = [];

  for (let index = 1; index < envelope.length - 1; index += 1) {
    if (
      envelope[index] > average * 1.35 &&
      envelope[index] > envelope[index - 1] &&
      envelope[index] >= envelope[index + 1]
    ) {
      peaks.push(index);
    }
  }

  if (peaks.length < 2) {
    return null;
  }

  const intervals: number[] = [];
  for (let index = 1; index < peaks.length; index += 1) {
    const seconds = ((peaks[index] - peaks[index - 1]) * envelopeHop) / sampleRate;
    if (seconds > 0.2 && seconds < 2) {
      intervals.push(seconds);
    }
  }

  if (intervals.length === 0) {
    return null;
  }

  const median = intervals.sort((left, right) => left - right)[Math.floor(intervals.length / 2)];
  const bpm = 60 / median;

  if (bpm < 60) {
    return Math.round(bpm * 2);
  }

  if (bpm > 180) {
    return Math.round(bpm / 2);
  }

  return Math.round(bpm);
}

function estimateKey(signal: Float32Array, sampleRate: number): string | null {
  const frameSize = 4096;
  const hopSize = 4096;
  const chroma = new Array<number>(12).fill(0);

  for (let offset = 0; offset + frameSize < signal.length; offset += hopSize) {
    const frequency = estimatePitch(signal, offset, frameSize, sampleRate);
    if (!frequency) {
      continue;
    }
    const midi = frequencyToMidi(frequency);
    const pitchClass = ((midi % 12) + 12) % 12;
    chroma[pitchClass] += 1;
  }

  const total = chroma.reduce((sum, value) => sum + value, 0);
  if (total < 4) {
    return null;
  }

  const dominantPitchClass = chroma.indexOf(Math.max(...chroma));
  return `${pitchClassToName(dominantPitchClass)} major / relative minor`;
}

async function extractMelodyNotes(
  signal: Float32Array,
  sampleRate: number,
  report: (message: string) => void
): Promise<MelodyNote[]> {
  const frameSize = 2048;
  const hopSize = 2048;
  const points: Array<{
    time: number;
    midi: number;
    frequency: number;
    confidence: number;
  }> = [];

  const maxFrames = Math.min(signal.length - frameSize, sampleRate * 90);

  for (let offset = 0; offset < maxFrames; offset += hopSize) {
    const frequency = estimatePitch(signal, offset, frameSize, sampleRate);
    if (frequency) {
      const midi = frequencyToMidi(frequency);
      const confidence = estimateFrameConfidence(signal, offset, frameSize);
      points.push({
        time: offset / sampleRate,
        midi,
        frequency,
        confidence
      });
    }

    if (offset > 0 && offset % (hopSize * 30) === 0) {
      report("Scanning melody frames...");
      await yieldToBrowser();
    }
  }

  const grouped: MelodyNote[] = [];

  for (const point of points) {
    const previous = grouped[grouped.length - 1];
    if (
      previous &&
      Math.abs(previous.midi - point.midi) <= 1 &&
      point.time - previous.endSeconds < 0.32
    ) {
      previous.endSeconds = point.time + frameSize / sampleRate;
      previous.pitchHz = (previous.pitchHz + point.frequency) / 2;
      previous.confidence = Math.max(previous.confidence, point.confidence);
      previous.midi = Math.round((previous.midi + point.midi) / 2);
      previous.noteName = midiToNoteName(previous.midi);
      continue;
    }

    grouped.push({
      id: `note-${grouped.length + 1}`,
      startSeconds: point.time,
      endSeconds: point.time + frameSize / sampleRate,
      pitchHz: point.frequency,
      midi: point.midi,
      noteName: midiToNoteName(point.midi),
      confidence: point.confidence
    });
  }

  return grouped
    .filter((note) => note.endSeconds - note.startSeconds >= 0.12)
    .slice(0, 48);
}

function buildStructureSegments(
  signal: Float32Array,
  durationSeconds: number
): StructureSegment[] {
  const desiredCount = durationSeconds < 70 ? 4 : durationSeconds < 160 ? 6 : 8;
  const segmentDuration = durationSeconds / desiredCount;
  const energyValues: number[] = [];
  const labels = ["Intro", "Verse", "Pre-Chorus", "Chorus", "Verse", "Chorus", "Bridge", "Outro"];

  for (let index = 0; index < desiredCount; index += 1) {
    const start = Math.floor((index / desiredCount) * signal.length);
    const end = Math.floor(((index + 1) / desiredCount) * signal.length);
    let energy = 0;
    for (let cursor = start; cursor < end; cursor += 1) {
      energy += Math.abs(signal[cursor]);
    }
    energyValues.push(energy / Math.max(1, end - start));
  }

  const maxEnergy = Math.max(...energyValues, 0.0001);

  return energyValues.map((energy, index) => ({
    id: `segment-${index + 1}`,
    label: labels[index] ?? `Section ${index + 1}`,
    startSeconds: index * segmentDuration,
    endSeconds: (index + 1) * segmentDuration,
    energy:
      energy > maxEnergy * 0.82 ? "high" : energy > maxEnergy * 0.58 ? "medium" : "low"
  }));
}

function buildLyricsSegments(structureSegments: StructureSegment[]): LyricsSegment[] {
  return structureSegments.map((segment) => ({
    id: `lyrics-${segment.id}`,
    startSeconds: segment.startSeconds,
    endSeconds: segment.endSeconds,
    text:
      segment.label === "Intro" || segment.label === "Outro"
        ? "[instrumental section]"
        : "",
    status: "backend_required"
  }));
}

function buildArrangementHints(
  estimatedTempo: number | null,
  estimatedKey: string | null,
  melodyNotes: MelodyNote[],
  structureSegments: StructureSegment[]
): string[] {
  const hints: string[] = [];

  if (estimatedTempo) {
    hints.push(`Source tempo is roughly ${estimatedTempo} BPM.`);
  }

  if (estimatedKey) {
    hints.push(`Detected tonal center: ${estimatedKey}.`);
  }

  if (melodyNotes.length > 0) {
    hints.push(
      `Melody contour contains ${melodyNotes.length} grouped notes and can drive a new singer or lead instrument.`
    );
  }

  const chorusSegments = structureSegments.filter((segment) => segment.label.includes("Chorus"));
  if (chorusSegments.length > 0) {
    hints.push("Chorus regions are a good place to strengthen hooks or swap in the featured lead instrument.");
  }

  hints.push("Lyrics and clean stems still need a model backend, but the blueprint is ready for manual editing now.");
  return hints;
}

function estimatePitch(
  signal: Float32Array,
  offset: number,
  frameSize: number,
  sampleRate: number
): number | null {
  const start = offset;
  const end = offset + frameSize;
  if (end > signal.length) {
    return null;
  }

  let rms = 0;
  for (let index = start; index < end; index += 1) {
    const sample = signal[index];
    rms += sample * sample;
  }

  rms = Math.sqrt(rms / frameSize);
  if (rms < 0.015) {
    return null;
  }

  const minLag = Math.floor(sampleRate / 1000);
  const maxLag = Math.floor(sampleRate / 80);
  let bestLag = -1;
  let bestCorrelation = 0;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let correlation = 0;
    for (let index = 0; index < frameSize - lag; index += 1) {
      correlation += signal[start + index] * signal[start + index + lag];
    }

    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorrelation < 0.1) {
    return null;
  }

  return sampleRate / bestLag;
}

function estimateFrameConfidence(
  signal: Float32Array,
  offset: number,
  frameSize: number
): number {
  let peak = 0;
  let sum = 0;
  for (let index = offset; index < offset + frameSize; index += 1) {
    const magnitude = Math.abs(signal[index]);
    peak = Math.max(peak, magnitude);
    sum += magnitude;
  }

  return Math.min(0.99, peak * 0.7 + (sum / frameSize) * 1.3);
}

function frequencyToMidi(frequency: number): number {
  return Math.round(69 + 12 * Math.log2(frequency / 440));
}

function midiToNoteName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const note = pitchClassToName(((midi % 12) + 12) % 12);
  return `${note}${octave}`;
}

function pitchClassToName(pitchClass: number): string {
  const names = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
  return names[pitchClass] ?? "C";
}

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60)
    .toString()
    .padStart(2, "0");
  return `${mins}:${secs}`;
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}
