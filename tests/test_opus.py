"""Reply audio goes to the phone as one Ogg Opus file per sentence (#3)."""

import io
from typing import cast

import numpy as np
import soundfile as sf

from voice_mode_proxy.server import _next_frame
from voice_mode_proxy.tts import TextToSpeech


class FakeTTS:
    sample_rate = 24_000


def test_each_sentence_is_a_small_self_contained_ogg_opus_file():
    t = np.arange(24_000) / 24_000  # one second
    pcm = (np.sin(2 * np.pi * 220 * t) * 8000).astype(np.int16).tobytes()
    it = iter([pcm, pcm])
    tts = cast(TextToSpeech, FakeTTS())

    first = _next_frame(tts, it)
    assert first is not None and first.startswith(b"OggS")
    assert len(first) < len(pcm) / 8

    audio, rate = sf.read(io.BytesIO(first), dtype="int16")
    assert rate == 24_000 and abs(len(audio) - 24_000) < 1_000

    assert _next_frame(tts, it) is not None
    assert _next_frame(tts, it) is None
