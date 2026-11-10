"""Speech out: one PCM16 chunk per sentence, from Kokoro; sent to the phone as Ogg Opus.

The engine exposes two things: ``sample_rate`` and ``synthesize(text)`` yielding
mono PCM16 bytes sentence by sentence, so the first sentence can play while the
rest is still being made. ``TextToSpeech`` is the seam for swapping engines.

Offline check, writes a WAV you can play:
  uv run python -m voice_mode_proxy.tts "Hello there. How are you?" out.wav
"""

from __future__ import annotations

import io
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path
from typing import Callable, Iterator, Protocol

import numpy as np
import soundfile as sf

from .text import sentences

CLIP_RATE = 24_000  # Kokoro's rate, so a clip never makes the phone rebuild its AudioContext


class TextToSpeech(Protocol):
    name: str
    sample_rate: int
    load_seconds: float
    voice: str
    rate: float
    voices: list[str]

    def synthesize(self, text: str) -> Iterator[bytes]: ...

    def set_voice(self, voice: str) -> None:
        """Switch voices for the next sentence; raises ValueError for a name the engine lacks."""
        ...


def split_sentences(text: str, max_chars: int = 220) -> list[str]:
    """Sentences for streaming; long ones are split at commas so no chunk drags."""
    parts = sentences(text)
    out: list[str] = []
    for p in parts:
        while len(p) > max_chars:
            cut = p.rfind(",", 0, max_chars)
            if cut < 40:
                cut = p.rfind(" ", 0, max_chars)
            if cut < 40:
                cut = max_chars
            out.append(p[:cut].strip())
            p = p[cut:].lstrip(", ")
        if p:
            out.append(p)
    return out


def _pcm16(audio: np.ndarray) -> bytes:
    return (np.clip(audio, -1.0, 1.0) * 32767).astype(np.int16).tobytes()


def ogg_opus(pcm: bytes, sample_rate: int) -> bytes:
    """One sentence of mono PCM16 as a self-contained Ogg Opus file, about 12x smaller.
    Opus only takes 8, 12, 16, 24 or 48 kHz; Kokoro's 24 kHz is one of them."""
    out = io.BytesIO()
    sf.write(out, np.frombuffer(pcm, dtype=np.int16), sample_rate, format="OGG", subtype="OPUS")
    return out.getvalue()


def clip_opus(audio: bytes, suffix: str) -> tuple[bytes, float]:
    """An audio file's bytes as mono Ogg Opus at the rate speech uses, and its length in
    seconds. afconvert ships with macOS and reads MP3, M4A, WAV, AIFF, FLAC and Ogg; it
    raises CalledProcessError on anything else.

    ponytail: 24 kHz mono loses stereo and top end, but voiceChat over AirPods can't carry
    more (#4). A second rate would also rebuild the player's AudioContext mid-reply.
    """
    with tempfile.TemporaryDirectory() as tmp:
        src, wav = Path(tmp) / f"clip{suffix}", Path(tmp) / "out.wav"
        src.write_bytes(audio)
        cmd = ["afconvert", "-f", "WAVE", "-d", f"LEI16@{CLIP_RATE}", "-c", "1", str(src), str(wav)]
        subprocess.run(cmd, check=True, capture_output=True, timeout=120)
        pcm, _ = sf.read(wav, dtype="int16")  # not wave: afconvert may write WAVE_FORMAT_EXTENSIBLE
    return ogg_opus(pcm.tobytes(), CLIP_RATE), len(pcm) / CLIP_RATE


def english_g2p(fallback: Callable[[str], str] | None = None):
    """Kokoro's own phonemizer, misaki: spaCy grammar tags pick "red" for past-tense "read" and say
    "$100" as "one hundred dollars", which espeak alone gets wrong (#21). ``fallback`` phonemizes
    words misaki doesn't know (espeak via Kokoro's tokenizer).

    ponytail: US English only, as before; British voices get US pronunciation.
    """
    from misaki import en  # lazy: spaCy

    return en.G2P(trf=False, british=False, fallback=fallback and (lambda t: (fallback(t.text), 1)))


class KokoroTTS:
    def __init__(self, model_dir: Path, voice: str = "af_heart", rate: float = 1.0):
        from kokoro_onnx import Kokoro  # lazy: onnxruntime + phonemizer

        model = model_dir / "kokoro-v1.0.onnx"
        voices = model_dir / "voices-v1.0.bin"
        if not model.exists() or not voices.exists():
            raise FileNotFoundError(f"Kokoro files missing in {model_dir}: need kokoro-v1.0.onnx and voices-v1.0.bin")
        t = time.time()
        self._k = Kokoro(str(model), str(voices))
        self._g2p = english_g2p(lambda word: self._k.tokenizer.phonemize(word, "en-us").strip())
        self.voices: list[str] = sorted(self._k.get_voices())
        self.voice = ""
        self.set_voice(voice)
        self.rate = rate  # read per sentence, so it can change between replies
        self.sample_rate = 24_000
        list(self.synthesize("Ready."))  # warm up
        self.load_seconds = time.time() - t

    def set_voice(self, voice: str) -> None:
        if voice not in self.voices:
            raise ValueError(f"unknown Kokoro voice {voice!r}; try one of {self.voices[:12]}")
        self.voice = voice
        self.name = f"kokoro/{voice}"

    def synthesize(self, text: str) -> Iterator[bytes]:
        for sentence in split_sentences(text):
            phonemes, _ = self._g2p(sentence)
            if not phonemes.strip():  # only symbols; Kokoro raises on nothing to say
                continue
            samples, sr = self._k.create(phonemes, voice=self.voice, speed=self.rate, is_phonemes=True)
            self.sample_rate = int(sr)
            yield _pcm16(np.asarray(samples, dtype=np.float32))


def load_tts(model_dir: Path, voice: str, rate: float) -> TextToSpeech:
    """Build the Kokoro engine; raises FileNotFoundError if the model files are missing."""
    return KokoroTTS(model_dir, voice, rate)


def _main(text: str, out: str) -> None:
    from .config import settings

    tts = load_tts(settings.kokoro_dir, settings.kokoro_voice, settings.speech_rate)
    print(f"{tts.name} at {tts.sample_rate} Hz, rate {tts.rate}, loaded in {tts.load_seconds:.1f}s")
    t = time.time()
    chunks = list(tts.synthesize(text))
    total = sum(len(c) for c in chunks)
    print(f"{len(chunks)} chunk(s), {total / 2 / tts.sample_rate:.1f}s of audio in {time.time() - t:.2f}s")
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(tts.sample_rate)
        for c in chunks:
            w.writeframes(c)
    print(f"wrote {out}")


if __name__ == "__main__":
    _main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "tts_check.wav")
