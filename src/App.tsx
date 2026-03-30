import { startTransition, useEffect, useMemo, useState } from "react";
import { analyzeSong, buildGenerationPlan } from "./analysis/analyzeSong";
import type {
  GenerationPlan,
  LyricsSegment,
  SongBlueprint,
  StructureSegment,
  TargetSpec
} from "./analysis/songBlueprint";
import "./styles.css";

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL ?? "http://127.0.0.1:8000";
const genreOptions = ["Folk / Acoustic", "Hip Hop", "Jazz", "Rock", "Ballad", "Electronic"];
const voiceClassOptions = [
  "成熟男声",
  "清亮女声",
  "沙哑摇滚男声",
  "温柔民谣女声",
  "少年感男声",
  "厚重灵魂女声"
];
const leadOptions = ["Piano", "Acoustic Guitar", "Electric Guitar", "Strings", "Sax", "Synth"];

type RenderedAsset = {
  fileName: string;
  relativePath: string;
  downloadUrl: string;
  durationSeconds: number;
  sampleRate: number;
  warnings: string[];
};

type AdapterCapability = {
  adapter: string;
  available: boolean;
  detail: string;
};

type AnalyzeResponse = {
  blueprint: SongBlueprint;
  warnings: string[];
};

type CapabilitiesResponse = {
  adapters: AdapterCapability[];
};

type BackendState = "checking" | "online" | "offline";
const ENABLE_SPECIFIC_ARTIST_PUBLIC = false;

const recipePresets: Array<{
  label: string;
  description: string;
  targetSpec: TargetSpec;
}> = [
  {
    label: "摇滚 -> 民谣",
    description: "降速、降调、主奏偏木吉他，整体更收一点。",
    targetSpec: {
      genre: "Folk / Acoustic",
      singerMode: "voice_class",
      singerValue: "温柔民谣女声",
      leadInstrument: "Acoustic Guitar",
      tempoRatio: 0.82,
      keyShift: -2,
      arrangementPrompt: "从摇滚转成民谣，整体速度放慢，鼓组弱化，主奏改成木吉他。"
    }
  },
  {
    label: "男声 -> 女声",
    description: "把中心人声抬高并提亮，适合做试听版性别转换。",
    targetSpec: {
      genre: "Ballad",
      singerMode: "voice_class",
      singerValue: "清亮女声",
      leadInstrument: "Piano",
      tempoRatio: 0.96,
      keyShift: 3,
      arrangementPrompt: "保持主旋律，改成清亮女声演唱，伴奏更柔和，钢琴更突出。"
    }
  },
  {
    label: "吉他 -> 钢琴",
    description: "把 lead 改成钢琴，适合做抒情或影视化版本。",
    targetSpec: {
      genre: "Ballad",
      singerMode: "voice_class",
      singerValue: "成熟男声",
      leadInstrument: "Piano",
      tempoRatio: 0.9,
      keyShift: -1,
      arrangementPrompt: "保留歌曲主体，吉他 solo 改成钢琴主奏，整体更抒情。"
    }
  },
  {
    label: "嘻哈降速版",
    description: "低频更重，节奏更松，适合做 slower hip hop flip。",
    targetSpec: {
      genre: "Hip Hop",
      singerMode: "voice_class",
      singerValue: "少年感男声",
      leadInstrument: "Synth",
      tempoRatio: 0.74,
      keyShift: -3,
      arrangementPrompt: "改成偏嘻哈的慢速版本，低频更重，节拍更松，主奏偏 synth。"
    }
  }
];

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [blueprint, setBlueprint] = useState<SongBlueprint | null>(null);
  const [plan, setPlan] = useState<GenerationPlan | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [renderedAsset, setRenderedAsset] = useState<RenderedAsset | null>(null);
  const [backendState, setBackendState] = useState<BackendState>("checking");
  const [backendAdapters, setBackendAdapters] = useState<AdapterCapability[]>([]);
  const [statusMessage, setStatusMessage] = useState(
    "Upload a song, choose a target style, and render a finished demo WAV."
  );
  const [error, setError] = useState<string | null>(null);
  const [targetSpec, setTargetSpec] = useState<TargetSpec>({
    genre: "Folk / Acoustic",
    singerMode: "voice_class",
    singerValue: "成熟男声",
    leadInstrument: "Acoustic Guitar",
    tempoRatio: 0.82,
    keyShift: -2,
    arrangementPrompt: "从摇滚改成民谣，整体慢下来，主奏改成木吉他或钢琴。"
  });

  const blueprintJson = useMemo(
    () => (blueprint ? JSON.stringify(blueprint, null, 2) : ""),
    [blueprint]
  );

  useEffect(() => {
    if (!blueprint) {
      setPlan(null);
      return;
    }

    setPlan(buildGenerationPlan(blueprint, targetSpec));
  }, [blueprint, targetSpec]);

  useEffect(() => {
    let active = true;

    async function inspectBackend() {
      try {
        const healthResponse = await fetch(`${BACKEND_URL}/health`);
        if (!healthResponse.ok) {
          throw new Error("Healthcheck failed.");
        }

        const capabilitiesResponse = await fetch(`${BACKEND_URL}/api/v1/capabilities`);
        const capabilities = capabilitiesResponse.ok
          ? ((await capabilitiesResponse.json()) as CapabilitiesResponse)
          : { adapters: [] };

        if (!active) {
          return;
        }

        setBackendState("online");
        setBackendAdapters(capabilities.adapters);
        if (!file && !blueprint && !renderedAsset) {
          setStatusMessage("Backend online. Upload a song and render a finished demo WAV.");
        }
      } catch {
        if (!active) {
          return;
        }

        setBackendState("offline");
        setBackendAdapters([]);
        if (!file && !blueprint && !renderedAsset) {
          setStatusMessage(
            "Backend offline. Start ./backend/run.sh for finished renders, or keep using local blueprint analysis."
          );
        }
      }
    }

    void inspectBackend();

    return () => {
      active = false;
    };
  }, []);

  async function handleAnalyze() {
    if (!file) {
      setError("Choose an MP3 or another audio file first.");
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setStatusMessage(
      backendState === "online"
        ? "Requesting backend blueprint analysis..."
        : "Backend offline, falling back to local draft analysis..."
    );

    try {
      let result: SongBlueprint;
      let warnings: string[] = [];

      if (backendState === "online") {
        try {
          const formData = new FormData();
          formData.append("file", file);

          const response = await fetch(`${BACKEND_URL}/api/v1/blueprint/analyze`, {
            method: "POST",
            body: formData
          });

          if (!response.ok) {
            throw new Error(await response.text());
          }

          const payload = (await response.json()) as AnalyzeResponse;
          result = payload.blueprint;
          warnings = payload.warnings;
        } catch {
          setStatusMessage("Backend analysis did not finish, switching to local draft analysis...");
          result = await analyzeSong(file, (message) => {
            setStatusMessage(message);
          });
          warnings = ["Backend analysis failed, so the app used the in-browser draft analyzer instead."];
        }
      } else {
        result = await analyzeSong(file, (message) => {
          setStatusMessage(message);
        });
      }

      startTransition(() => {
        setBlueprint(result);
        setStatusMessage(
          warnings.length > 0
            ? `Blueprint ready. ${warnings[0]}`
            : "Blueprint ready. You can now edit lyrics, structure, and target features."
        );
      });
    } catch (analysisError) {
      setError(
        analysisError instanceof Error
          ? analysisError.message
          : "The song analysis did not finish."
      );
      setStatusMessage("Analysis failed.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  function updateLyricsSegment(segmentId: string, text: string) {
    setBlueprint((current) => {
      if (!current) {
        return current;
      }

      return {
        ...current,
        lyricsSegments: current.lyricsSegments.map((segment) =>
          segment.id === segmentId ? { ...segment, text, status: "editable" } : segment
        )
      };
    });
  }

  function updateStructureSegment(segmentId: string, label: string) {
    setBlueprint((current) => {
      if (!current) {
        return current;
      }

      return {
        ...current,
        structureSegments: current.structureSegments.map((segment) =>
          segment.id === segmentId ? { ...segment, label } : segment
        )
      };
    });
  }

  async function handleGenerateFinishedTrack() {
    if (!file) {
      setError("Choose an MP3 or another audio file first.");
      return;
    }
    if (backendState !== "online") {
      setError("Backend is offline. Start ./backend/run.sh first, then generate the finished track.");
      return;
    }

    setIsGenerating(true);
    setError(null);
    setStatusMessage("Generating a finished demo WAV from the current target spec...");

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("targetSpec", JSON.stringify(targetSpec));

      const response = await fetch(`${BACKEND_URL}/api/v1/render/generate`, {
        method: "POST",
        body: formData
      });

      if (!response.ok) {
        throw new Error(await response.text());
      }

      const asset = (await response.json()) as RenderedAsset;
      setRenderedAsset(asset);
      setStatusMessage("Finished demo WAV ready. Preview it below or download it.");
    } catch (generationError) {
      setError(
        generationError instanceof Error
          ? generationError.message
          : "Failed to generate the finished track."
      );
      setStatusMessage("Generation failed.");
    } finally {
      setIsGenerating(false);
    }
  }

  function applyRecipePreset(nextTargetSpec: TargetSpec) {
    setTargetSpec(nextTargetSpec);
    setRenderedAsset(null);
    setStatusMessage("Preset applied. You can render the finished demo WAV now.");
  }

  const backendStatusLabel =
    backendState === "online"
      ? "Backend online"
      : backendState === "checking"
        ? "Checking backend"
        : "Backend offline";

  return (
    <main className="shell">
      <section className="hero">
        <div className="hero__copy">
          <span className="eyebrow">Finished Track Mode</span>
          <h1>上传一首歌，直接转成另一版可试听成品。</h1>
          <p>
            现在默认走后端渲染：你可以直接指定 genre、singer、lead instrument、tempo 和
            key，生成一版能试听和下载的成品 WAV。蓝图分析仍然保留，用来做更细的编辑。
          </p>
        </div>
        <div className="hero__glow" aria-hidden="true" />
      </section>

      <section className="feature-grid" aria-label="Product direction">
        <FeatureCard
          title="Finished WAV"
          text="后端直接输出一版完整可试听成品，不再只是展示 transformation plan。"
        />
        <FeatureCard
          title="Big Transform"
          text="支持风格、歌手类型、lead instrument、速度和调性的组合变化。"
        />
        <FeatureCard
          title="Blueprint Optional"
          text="可以先直接出成品，也可以继续往下编辑 melody、歌词和结构蓝图。"
        />
      </section>

      <section className="backend-banner">
        <div>
          <span className={`pill pill--${backendState}`}>{backendStatusLabel}</span>
          <p>
            {backendState === "online"
              ? "Finished render API is available. The generate button will call the backend directly."
              : backendState === "checking"
                ? "Inspecting the local backend service..."
                : "The page can still build a draft blueprint locally, but final audio rendering needs the backend."}
          </p>
        </div>
        {backendAdapters.length > 0 ? (
          <div className="adapter-row">
            {backendAdapters.map((adapter) => (
              <span
                key={adapter.adapter}
                className={`pill ${adapter.available ? "pill--complete" : "pill--needs_backend"}`}
                title={adapter.detail}
              >
                {adapter.adapter}:{adapter.available ? "ready" : "missing"}
              </span>
            ))}
          </div>
        ) : null}
      </section>

      <section className="workspace">
        <div className="panel panel--source">
          <div className="panel__header">
            <h2>1. Source Song</h2>
            <p>上传原歌。你可以先分析蓝图，也可以直接在右侧生成成品。</p>
          </div>

          <label className="upload-box" htmlFor="song-file">
            <input
              id="song-file"
              type="file"
              accept="audio/mpeg,audio/mp3,audio/wav,audio/*"
              onChange={(event) => {
                const selected = event.target.files?.[0] ?? null;
                setFile(selected);
                setBlueprint(null);
                setPlan(null);
                setRenderedAsset(null);
                setError(null);
                setStatusMessage(
                  selected
                    ? `Loaded ${selected.name}. You can now render a finished demo WAV or build a detailed blueprint.`
                    : "Upload a song, choose a target style, and render a finished demo WAV."
                );
              }}
            />
            <strong>{file ? file.name : "Choose an MP3 or audio file"}</strong>
            <span>
              {file
                ? `${(file.size / 1024 / 1024).toFixed(2)} MB`
                : "The backend render path is the default output route. Blueprint editing stays available below."}
            </span>
          </label>

          <button className="primary-button" onClick={handleAnalyze} disabled={isAnalyzing}>
            {isAnalyzing ? "Analyzing..." : "Build / Refresh Blueprint"}
          </button>

          <p className="status-text">{statusMessage}</p>
          {error ? <p className="error-text">{error}</p> : null}

          {blueprint ? (
            <div className="metadata-grid">
              <MetricCard label="Duration" value={formatNumber(blueprint.durationSeconds, 1) + "s"} />
              <MetricCard label="Tempo" value={blueprint.estimatedTempo ? `${blueprint.estimatedTempo} BPM` : "Unknown"} />
              <MetricCard label="Key" value={blueprint.estimatedKey ?? "Unknown"} />
              <MetricCard label="Channels" value={String(blueprint.channelCount)} />
            </div>
          ) : null}
        </div>

        <div className="panel panel--target">
          <div className="panel__header">
            <h2>2. Target Spec</h2>
            <p>先定义想变成什么，然后直接渲染一版可试听的成品 WAV。</p>
          </div>

          <div className="preset-grid">
            {recipePresets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="preset-card"
                onClick={() => applyRecipePreset(preset.targetSpec)}
              >
                <strong>{preset.label}</strong>
                <span>{preset.description}</span>
              </button>
            ))}
          </div>

          <div className="form-grid">
            <Field label="Genre">
              <select
                value={targetSpec.genre}
                onChange={(event) =>
                  setTargetSpec((current) => ({ ...current, genre: event.target.value }))
                }
              >
                {genreOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Singer Type">
              <select
                value={targetSpec.singerMode}
                onChange={(event) =>
                  setTargetSpec((current) => ({
                    ...current,
                    singerMode: event.target.value as TargetSpec["singerMode"],
                    singerValue:
                      event.target.value === "specific_artist" ? "Authorized artist model" : "成熟男声"
                  }))
                }
              >
                <option value="voice_class">Voice Class</option>
                {ENABLE_SPECIFIC_ARTIST_PUBLIC ? (
                  <option value="specific_artist">Specific Artist</option>
                ) : null}
              </select>
            </Field>

            <Field label="Singer Target">
              {targetSpec.singerMode === "voice_class" ? (
                <select
                  value={targetSpec.singerValue}
                  onChange={(event) =>
                    setTargetSpec((current) => ({ ...current, singerValue: event.target.value }))
                  }
                >
                  {voiceClassOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={targetSpec.singerValue}
                  onChange={(event) =>
                    setTargetSpec((current) => ({ ...current, singerValue: event.target.value }))
                  }
                  placeholder="Licensed artist or user-provided singer model"
                />
              )}
            </Field>

            {!ENABLE_SPECIFIC_ARTIST_PUBLIC ? (
              <p className="compliance-note">
                Public build note: named-artist voice targets are hidden by default. Keep public demos on
                broad voice classes such as mature male voice or bright female voice.
              </p>
            ) : null}

            <Field label="Lead Instrument">
              <select
                value={targetSpec.leadInstrument}
                onChange={(event) =>
                  setTargetSpec((current) => ({
                    ...current,
                    leadInstrument: event.target.value
                  }))
                }
              >
                {leadOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Tempo Ratio">
              <input
                type="range"
                min="0.6"
                max="1.3"
                step="0.01"
                value={targetSpec.tempoRatio}
                onChange={(event) =>
                  setTargetSpec((current) => ({
                    ...current,
                    tempoRatio: Number(event.target.value)
                  }))
                }
              />
              <span className="field__value">{Math.round(targetSpec.tempoRatio * 100)}%</span>
            </Field>

            <Field label="Key Shift">
              <input
                type="range"
                min="-6"
                max="6"
                step="1"
                value={targetSpec.keyShift}
                onChange={(event) =>
                  setTargetSpec((current) => ({
                    ...current,
                    keyShift: Number(event.target.value)
                  }))
                }
              />
              <span className="field__value">
                {targetSpec.keyShift > 0 ? "+" : ""}
                {targetSpec.keyShift} st
              </span>
            </Field>
          </div>

          <Field label="Arrangement Prompt">
            <textarea
              rows={5}
              value={targetSpec.arrangementPrompt}
              onChange={(event) =>
                setTargetSpec((current) => ({
                  ...current,
                  arrangementPrompt: event.target.value
                }))
              }
              placeholder="例如：从摇滚转成民谣，整体速度放慢，吉他 solo 改成钢琴。"
            />
          </Field>

          <button
            className="primary-button"
            onClick={handleGenerateFinishedTrack}
            disabled={isGenerating || backendState !== "online" || !file}
          >
            {isGenerating
              ? "Generating..."
              : backendState === "online"
                ? "Generate Finished Demo WAV"
                : "Backend Required For Render"}
          </button>

          {renderedAsset ? (
            <div className="render-box">
              <audio
                controls
                src={`${BACKEND_URL}${renderedAsset.downloadUrl}`}
                className="audio-player"
              />
              <div className="download-row">
                <span>
                  {renderedAsset.fileName} · {formatNumber(renderedAsset.durationSeconds, 1)}s ·{" "}
                  {renderedAsset.sampleRate} Hz
                </span>
                <a
                  className="download-link"
                  href={`${BACKEND_URL}${renderedAsset.downloadUrl}`}
                  download={renderedAsset.fileName}
                >
                  Download WAV
                </a>
              </div>
              {renderedAsset.warnings.length > 0 ? (
                <ul className="warning-list">
                  {renderedAsset.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {blueprint ? (
        <>
          <section className="analysis-grid">
            <div className="panel">
              <div className="panel__header">
                <h2>3. Extraction Status</h2>
                <p>哪些部分已经在本地草拟完成，哪些部分后续要交给模型后端。</p>
              </div>
              <div className="stack-list">
                {blueprint.stages.map((stage) => (
                  <article className="status-card" key={stage.id}>
                    <div className="status-card__top">
                      <strong>{stage.label}</strong>
                      <span className={`pill pill--${stage.status}`}>{stage.status}</span>
                    </div>
                    <p>{stage.detail}</p>
                  </article>
                ))}
              </div>
            </div>

            <div className="panel">
              <div className="panel__header">
                <h2>4. Melody Outline</h2>
                <p>这是本地估算出的主旋律音高骨架，可作为 singer 和 lead instrument 的输入。</p>
              </div>
              <div className="melody-list">
                {blueprint.melodyNotes.length > 0 ? (
                  blueprint.melodyNotes.slice(0, 18).map((note) => (
                    <article className="melody-note" key={note.id}>
                      <strong>{note.noteName}</strong>
                      <span>
                        {formatNumber(note.startSeconds, 2)}s - {formatNumber(note.endSeconds, 2)}s
                      </span>
                      <span>{Math.round(note.pitchHz)} Hz</span>
                    </article>
                  ))
                ) : (
                  <p className="placeholder-text">No clear melody notes were detected from this source.</p>
                )}
              </div>
            </div>
          </section>

          <section className="analysis-grid">
            <div className="panel">
              <div className="panel__header">
                <h2>5. Lyrics Lanes</h2>
                <p>先占位，后面可用 Whisper 填充，也可以手工校对。</p>
              </div>
              <div className="stack-list">
                {blueprint.lyricsSegments.map((segment) => (
                  <LyricsEditor
                    key={segment.id}
                    segment={segment}
                    onChange={(text) => updateLyricsSegment(segment.id, text)}
                  />
                ))}
              </div>
            </div>

            <div className="panel">
              <div className="panel__header">
                <h2>6. Structure Map</h2>
                <p>段落结构是后续重编曲的重要约束条件。</p>
              </div>
              <div className="stack-list">
                {blueprint.structureSegments.map((segment) => (
                  <StructureEditor
                    key={segment.id}
                    segment={segment}
                    onChange={(label) => updateStructureSegment(segment.id, label)}
                  />
                ))}
              </div>
            </div>
          </section>

          <section className="analysis-grid">
            <div className="panel">
              <div className="panel__header">
                <h2>7. Planned Generation</h2>
                <p>这一步不直接出音频，而是先生成可执行的 transformation plan。</p>
              </div>
              {plan ? (
                <div className="plan-box">
                  <h3>{plan.headline}</h3>
                  <p>{plan.summary}</p>
                  <h4>Execution Steps</h4>
                  <ul>
                    {plan.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                  <h4>Warnings</h4>
                  <ul>
                    {plan.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="placeholder-text">Analyze a song first to create the transformation plan.</p>
              )}
            </div>

            <div className="panel">
              <div className="panel__header">
                <h2>8. Blueprint JSON</h2>
                <p>后端任务队列可以直接消费这份结构化蓝图。</p>
              </div>
              <pre className="code-block">{blueprintJson}</pre>
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}

function FeatureCard({ title, text }: { title: string; text: string }) {
  return (
    <article className="feature-card">
      <h2>{title}</h2>
      <p>{text}</p>
    </article>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function Field({
  label,
  children
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function LyricsEditor({
  segment,
  onChange
}: {
  segment: LyricsSegment;
  onChange: (text: string) => void;
}) {
  return (
    <article className="editor-card">
      <div className="editor-card__header">
        <strong>
          {formatNumber(segment.startSeconds, 1)}s - {formatNumber(segment.endSeconds, 1)}s
        </strong>
        <span className={`pill pill--${segment.status}`}>{segment.status}</span>
      </div>
      <textarea
        rows={3}
        value={segment.text}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Whisper transcript can land here later, or edit manually now."
      />
    </article>
  );
}

function StructureEditor({
  segment,
  onChange
}: {
  segment: StructureSegment;
  onChange: (label: string) => void;
}) {
  const options = ["Intro", "Verse", "Pre-Chorus", "Chorus", "Bridge", "Outro", "Instrumental"];
  return (
    <article className="editor-card">
      <div className="editor-card__header">
        <strong>
          {formatNumber(segment.startSeconds, 1)}s - {formatNumber(segment.endSeconds, 1)}s
        </strong>
        <span className={`pill pill--energy-${segment.energy}`}>{segment.energy}</span>
      </div>
      <select value={segment.label} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </article>
  );
}

function formatNumber(value: number, digits: number): string {
  return value.toFixed(digits);
}
