from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt

from ..schemas import RenderedAsset, TargetSpec


BACKEND_ROOT = Path(__file__).resolve().parents[2]
ARTIFACT_ROOT = BACKEND_ROOT / "artifacts" / "generated"


@dataclass(frozen=True)
class GenreProfile:
    harmonic_gain: float
    percussion_gain: float
    low_boost: float
    high_shelf: float
    drive: float
    lead_gain: float
    stereo_width: float


@dataclass(frozen=True)
class VoiceProfile:
    relative_pitch: float
    brightness: float
    body: float
    gain: float


GENRE_PROFILES: dict[str, GenreProfile] = {
    "Folk / Acoustic": GenreProfile(1.08, 0.52, 0.96, 0.88, 0.02, 0.20, 0.90),
    "Hip Hop": GenreProfile(0.95, 1.20, 1.18, 0.84, 0.08, 0.14, 0.92),
    "Jazz": GenreProfile(1.12, 0.72, 1.00, 0.94, 0.01, 0.16, 0.96),
    "Rock": GenreProfile(1.08, 1.05, 1.04, 1.08, 0.10, 0.18, 1.08),
    "Ballad": GenreProfile(1.10, 0.64, 0.98, 1.02, 0.02, 0.18, 1.00),
    "Electronic": GenreProfile(1.02, 1.10, 1.08, 1.16, 0.06, 0.22, 1.16),
}


VOICE_PROFILES: dict[str, VoiceProfile] = {
    "成熟男声": VoiceProfile(-2.0, 0.92, 1.12, 1.04),
    "清亮女声": VoiceProfile(3.0, 1.16, 0.90, 1.02),
    "沙哑摇滚男声": VoiceProfile(-1.0, 1.00, 1.08, 1.08),
    "温柔民谣女声": VoiceProfile(2.0, 1.08, 0.94, 1.00),
    "少年感男声": VoiceProfile(1.0, 1.12, 0.96, 1.00),
    "厚重灵魂女声": VoiceProfile(-0.5, 1.02, 1.08, 1.06),
}


def render_finished_track(source_file: Path, target_spec: TargetSpec) -> RenderedAsset:
    ARTIFACT_ROOT.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []

    audio, sample_rate = librosa.load(source_file, sr=22050, mono=False)
    audio = _ensure_stereo(audio)
    warnings.append("This render pipeline is DSP-plus-synthesis based, so it outputs a complete demo mix rather than a studio-grade stem-perfect remake.")

    stretched = _time_stretch_stereo(audio, target_spec.tempoRatio)
    shifted = _pitch_shift_stereo(stretched, sample_rate, target_spec.keyShift)

    mid = (shifted[0] + shifted[1]) * 0.5
    side = (shifted[0] - shifted[1]) * 0.5

    harmonic, percussive = librosa.effects.hpss(mid)
    genre_profile = GENRE_PROFILES.get(target_spec.genre, GENRE_PROFILES["Folk / Acoustic"])
    voice_profile = VOICE_PROFILES.get(target_spec.singerValue, VOICE_PROFILES["成熟男声"])

    vocal_proxy = librosa.effects.pitch_shift(
        harmonic,
        sr=sample_rate,
        n_steps=voice_profile.relative_pitch,
    )
    vocal_proxy = _align_length(vocal_proxy, harmonic.shape[-1])
    vocal_proxy = _shape_voice(vocal_proxy, sample_rate, voice_profile)

    accompaniment_mid = harmonic * genre_profile.harmonic_gain + percussive * genre_profile.percussion_gain
    accompaniment_mid = _shape_genre(accompaniment_mid, sample_rate, genre_profile)

    lead = _render_lead_from_melody(
        harmonic,
        sample_rate,
        target_spec.leadInstrument,
        genre_profile.lead_gain,
    )

    accompaniment_left = accompaniment_mid + side * genre_profile.stereo_width
    accompaniment_right = accompaniment_mid - side * genre_profile.stereo_width

    vocal_amount = 0.74 if target_spec.singerMode == "voice_class" else 0.82
    left = accompaniment_left + vocal_proxy * vocal_amount + lead[0]
    right = accompaniment_right + vocal_proxy * vocal_amount + lead[1]

    stereo = np.vstack([left, right])
    stereo = _apply_reverb(stereo, sample_rate, amount=_reverb_amount(target_spec.genre))
    stereo = _normalize(stereo)

    output_name = _build_output_name(source_file.stem, target_spec)
    output_path = ARTIFACT_ROOT / output_name
    sf.write(output_path, stereo.T, sample_rate, subtype="PCM_16")

    return RenderedAsset(
        fileName=output_name,
        relativePath=str(output_path.relative_to(BACKEND_ROOT)),
        downloadUrl=f"/artifacts/generated/{output_name}",
        durationSeconds=round(stereo.shape[1] / sample_rate, 3),
        sampleRate=sample_rate,
        warnings=warnings,
    )


def _ensure_stereo(audio: np.ndarray) -> np.ndarray:
    if audio.ndim == 1:
        return np.vstack([audio, audio])
    if audio.shape[0] == 1:
        return np.vstack([audio[0], audio[0]])
    return audio[:2]


def _time_stretch_stereo(audio: np.ndarray, ratio: float) -> np.ndarray:
    rate = float(np.clip(ratio, 0.65, 1.3))
    stretched_channels = [librosa.effects.time_stretch(channel, rate=rate) for channel in audio]
    max_length = max(channel.shape[-1] for channel in stretched_channels)
    return np.vstack([_align_length(channel, max_length) for channel in stretched_channels])


def _pitch_shift_stereo(audio: np.ndarray, sample_rate: int, semitones: int) -> np.ndarray:
    if semitones == 0:
        return audio
    shifted = [
        librosa.effects.pitch_shift(channel, sr=sample_rate, n_steps=semitones)
        for channel in audio
    ]
    max_length = max(channel.shape[-1] for channel in shifted)
    return np.vstack([_align_length(channel, max_length) for channel in shifted])


def _shape_voice(signal: np.ndarray, sample_rate: int, profile: VoiceProfile) -> np.ndarray:
    voiced = _bandpass(signal, sample_rate, 120, 5400)
    low = _lowpass(voiced, sample_rate, 450)
    high = voiced - low
    shaped = low * profile.body + high * profile.brightness
    return np.tanh(shaped * profile.gain)


def _shape_genre(signal: np.ndarray, sample_rate: int, profile: GenreProfile) -> np.ndarray:
    low = _lowpass(signal, sample_rate, 180)
    mid_high = signal - low
    shaped = low * profile.low_boost + mid_high * profile.high_shelf
    return np.tanh(shaped * (1.0 + profile.drive * 2.2))


def _render_lead_from_melody(
    signal: np.ndarray,
    sample_rate: int,
    lead_instrument: str,
    gain: float,
) -> np.ndarray:
    f0 = librosa.yin(signal, fmin=82.0, fmax=880.0, sr=sample_rate, frame_length=2048, hop_length=256)
    frame_count = len(f0)
    output = np.zeros(signal.shape[-1], dtype=np.float32)
    phase = 0.0

    for frame_index in range(frame_count - 1):
        frequency = f0[frame_index]
        if not np.isfinite(frequency) or frequency <= 0:
            continue

        start = frame_index * 256
        end = min(signal.shape[-1], (frame_index + 1) * 256)
        if end <= start:
            continue

        t = np.arange(end - start, dtype=np.float32) / sample_rate
        phase_curve = phase + 2 * np.pi * frequency * t
        wave = _instrument_waveform(phase_curve, lead_instrument)
        envelope = np.hanning(max(8, (end - start) * 2))[: end - start]
        output[start:end] += wave * envelope * gain
        phase = float((phase_curve[-1] + 2 * np.pi * frequency / sample_rate) % (2 * np.pi))

    lead = _highpass(output, sample_rate, 180)
    lead = _apply_echo(lead, sample_rate, delay_seconds=0.18, decay=0.22)
    return np.vstack([lead * 0.92, lead * 1.08])


def _instrument_waveform(phase: np.ndarray, instrument: str) -> np.ndarray:
    instrument_name = instrument.lower()
    if "piano" in instrument_name:
        return 0.8 * np.sin(phase) + 0.25 * np.sin(2 * phase) + 0.10 * np.sin(3 * phase)
    if "acoustic guitar" in instrument_name or "electric guitar" in instrument_name:
        saw = 2.0 * (phase / (2 * np.pi) - np.floor(0.5 + phase / (2 * np.pi)))
        return 0.55 * np.tanh(1.6 * saw) + 0.35 * np.sin(phase)
    if "strings" in instrument_name:
        return 0.75 * np.sin(phase) + 0.18 * np.sin(2 * phase + 0.3) + 0.12 * np.sin(3 * phase)
    if "sax" in instrument_name:
        return 0.65 * np.sin(phase) + 0.24 * np.sin(2 * phase) + 0.12 * np.sin(4 * phase)
    return 0.55 * np.sin(phase) + 0.28 * np.sign(np.sin(phase)) + 0.12 * np.sin(2 * phase)


def _reverb_amount(genre: str) -> float:
    if genre == "Ballad":
        return 0.24
    if genre == "Jazz":
        return 0.16
    if genre == "Electronic":
        return 0.12
    if genre == "Rock":
        return 0.10
    return 0.14


def _apply_reverb(stereo: np.ndarray, sample_rate: int, amount: float) -> np.ndarray:
    if amount <= 0:
        return stereo

    impulse_length = int(sample_rate * 0.35)
    impulse = np.random.randn(impulse_length).astype(np.float32)
    decay = np.linspace(1.0, 0.0, impulse_length, dtype=np.float32) ** 3
    impulse *= decay
    impulse /= np.max(np.abs(impulse)) + 1e-6

    wet = np.vstack([
        np.convolve(channel, impulse, mode="full")[: channel.shape[-1]]
        for channel in stereo
    ])
    return stereo * (1.0 - amount) + wet * amount * 0.3


def _apply_echo(signal: np.ndarray, sample_rate: int, delay_seconds: float, decay: float) -> np.ndarray:
    delay = max(1, int(sample_rate * delay_seconds))
    echoed = np.copy(signal)
    echoed[delay:] += signal[:-delay] * decay
    return echoed


def _lowpass(signal: np.ndarray, sample_rate: int, cutoff: float) -> np.ndarray:
    sos = butter(4, cutoff, btype="lowpass", fs=sample_rate, output="sos")
    return sosfiltfilt(sos, signal).astype(np.float32)


def _highpass(signal: np.ndarray, sample_rate: int, cutoff: float) -> np.ndarray:
    sos = butter(4, cutoff, btype="highpass", fs=sample_rate, output="sos")
    return sosfiltfilt(sos, signal).astype(np.float32)


def _bandpass(signal: np.ndarray, sample_rate: int, lowcut: float, highcut: float) -> np.ndarray:
    sos = butter(4, [lowcut, highcut], btype="bandpass", fs=sample_rate, output="sos")
    return sosfiltfilt(sos, signal).astype(np.float32)


def _align_length(signal: np.ndarray, length: int) -> np.ndarray:
    if signal.shape[-1] == length:
        return signal.astype(np.float32)
    if signal.shape[-1] > length:
        return signal[:length].astype(np.float32)
    pad_width = length - signal.shape[-1]
    return np.pad(signal, (0, pad_width)).astype(np.float32)


def _normalize(stereo: np.ndarray) -> np.ndarray:
    peak = float(np.max(np.abs(stereo))) or 1.0
    if peak <= 0.98:
        return stereo.astype(np.float32)
    return (stereo / peak * 0.97).astype(np.float32)


def _build_output_name(source_stem: str, target_spec: TargetSpec) -> str:
    payload = {
        "genre": target_spec.genre,
        "singer": target_spec.singerValue,
        "lead": target_spec.leadInstrument,
        "tempo": round(target_spec.tempoRatio, 2),
        "key": target_spec.keyShift,
    }
    suffix = json.dumps(payload, ensure_ascii=False)
    slug = "".join(character.lower() if character.isalnum() else "-" for character in suffix)
    while "--" in slug:
        slug = slug.replace("--", "-")
    slug = slug.strip("-")[:90]
    return f"{source_stem}-{slug}.wav"
