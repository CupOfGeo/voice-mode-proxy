"""`vmp send <file>`: images and audio into the chat (#5)."""

import asyncio
import io
import json
import subprocess

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from voice_mode_proxy import server
from voice_mode_proxy.agent import AgentSession, spoken_tool
from voice_mode_proxy.pairing import PairingStore
from voice_mode_proxy.session_log import read_history
from voice_mode_proxy.tts import CLIP_RATE, clip_opus


class FakeSession:
    def __init__(self):
        self.images: list[tuple] = []
        self.clips: list[tuple] = []

    async def send_image(self, name, media):
        self.images.append((name, media))

    async def send_clip(self, name, media, seconds):
        self.clips.append((name, media, seconds))


@pytest.fixture
def session(tmp_path, monkeypatch):
    s = FakeSession()
    monkeypatch.setattr(server.hub, "session", s)
    monkeypatch.setattr(server, "MEDIA_DIR", tmp_path / "media")
    return s


def post(name, body, token=None):
    return TestClient(server.app).post(
        "/send", params={"name": name}, content=body, headers={"X-VMP-Say-Token": token or server.hub.say_token}
    )


def wav(seconds=1.0, rate=44_100, channels=2):
    t = np.arange(int(seconds * rate)) / rate
    tone = (np.sin(2 * np.pi * 220 * t) * 8000).astype(np.int16)
    out = io.BytesIO()
    sf.write(out, np.column_stack([tone] * channels), rate, format="WAV", subtype="PCM_16")
    return out.getvalue()


def test_send_needs_the_token(session):
    assert post("a.png", b"x", token="wrong").status_code == 401
    assert session.images == []


def test_send_without_a_session(monkeypatch):
    monkeypatch.setattr(server.hub, "session", None)
    assert post("a.png", b"x").status_code == 409


def test_send_refuses_other_file_types(session):
    r = post("notes.txt", b"x")
    assert r.status_code == 415 and ".txt" in r.json()["error"]


def test_image_is_kept_and_only_paired_devices_can_fetch_it(session, tmp_path, monkeypatch):
    store = PairingStore(tmp_path / "pairing.json", tmp_path / "devices.json")
    monkeypatch.setattr(server, "auth", store)
    r = post("../../Shot.PNG", b"png bytes")
    assert r.status_code == 200 and r.json() == {"kind": "image"}
    name, media = session.images[0]
    assert name == "Shot.PNG" and media.endswith(".png") and "Shot" not in media

    client = TestClient(server.app)
    assert client.get(f"/media/{media}").status_code == 401
    token = client.post("/pair", json={"code": store.new_code(), "name": "phone"}).json()["token"]
    fresh = TestClient(server.app)
    headers = {"Authorization": f"Bearer {token}"}
    got = fresh.get(f"/media/{media}", headers=headers)
    assert got.status_code == 200 and got.content == b"png bytes"
    assert fresh.get("/media/nope.png", headers=headers).status_code == 404
    assert fresh.get("/media/%2e%2e", headers=headers).status_code == 404  # encoded, or the client tidies it away


def test_audio_becomes_mono_opus_at_the_speech_rate(session, tmp_path):
    r = post("Bird-Song.wav", wav())
    assert r.status_code == 200 and r.json() == {"kind": "clip"}
    name, media, seconds = session.clips[0]
    assert name == "Bird-Song.wav" and media.endswith(".ogg") and seconds == pytest.approx(1.0, abs=0.05)
    audio, rate = sf.read(tmp_path / "media" / media, dtype="int16")
    assert rate == CLIP_RATE and audio.ndim == 1


def test_mono_m4a_from_say_converts(tmp_path):
    # A file like this came back from afconvert as WAVE_FORMAT_EXTENSIBLE, which `wave` refuses.
    aiff, m4a = tmp_path / "s.aiff", tmp_path / "s.m4a"
    subprocess.run(["say", "-o", str(aiff), "test"], check=True)
    subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", str(aiff), str(m4a)], check=True)
    data, seconds = clip_opus(m4a.read_bytes(), ".m4a")
    assert data.startswith(b"OggS") and seconds > 0.2


def test_a_file_that_is_not_audio_says_so(session):
    r = post("fake.mp3", b"not audio at all")
    assert r.status_code == 422 and "fake.mp3" in r.json()["error"]


def test_a_clip_over_the_limit_says_so(session, monkeypatch):
    monkeypatch.setattr(server, "MAX_CLIP_SECONDS", 60)
    monkeypatch.setattr(server, "clip_opus", lambda body, suffix: (b"", 120.0))
    r = post("long.mp3", b"x")
    assert r.status_code == 413 and "trim" in r.json()["error"] and session.clips == []


@pytest.mark.parametrize("suffix", sorted(server.AUDIO_SUFFIXES))
def test_afconvert_reads_every_suffix_we_accept(suffix, tmp_path):
    src = tmp_path / "s.wav"
    src.write_bytes(wav())
    formats = {
        ".mp3": ("MP3", None),
        ".flac": ("FLAC", None),
        ".ogg": ("OGG", "OPUS"),
        ".opus": ("OGG", "OPUS"),
        ".aif": ("AIFF", None),
        ".aiff": ("AIFF", None),
        ".wav": ("WAV", None),
    }
    if suffix in formats:
        fmt, subtype = formats[suffix]
        out = io.BytesIO()
        data, rate = sf.read(src)
        sf.write(out, data, 48_000 if subtype else rate, format=fmt, subtype=subtype)
        body = out.getvalue()
    else:  # .m4a, .aac and .caf: soundfile can't write these, afconvert can
        dst = tmp_path / f"s{suffix}"
        container = {".m4a": "m4af", ".aac": "adts", ".caf": "caff"}[suffix]
        subprocess.run(["afconvert", "-f", container, "-d", "aac", str(src), str(dst)], check=True)
        body = dst.read_bytes()
    data, seconds = clip_opus(body, suffix)
    assert data.startswith(b"OggS") and seconds > 0.5


def test_clip_frames_are_silence_then_the_file_and_cancel_stops_them(tmp_path, monkeypatch):
    (tmp_path / "c.ogg").write_bytes(b"OggS clip")
    monkeypatch.setattr(server, "MEDIA_DIR", tmp_path)
    frames: list[tuple[dict, bytes]] = []

    async def capture(data: bytes):
        n = int.from_bytes(data[:4], "big")
        frames.append((json.loads(data[4 : 4 + n]), data[4 + n :]))

    hub = server.Hub()
    hub.clients.add(object())  # ty: ignore[invalid-argument-type]
    monkeypatch.setattr(hub, "_broadcast_bytes", capture)

    asyncio.run(hub._clip_job(1, "c.ogg"))
    assert [h["seq"] for h, _ in frames] == [0, 1] and [h["last"] for h, _ in frames] == [False, True]
    assert {h["id"] for h, _ in frames} == {1} and frames[1][1] == b"OggS clip"
    audio, rate = sf.read(io.BytesIO(frames[0][1]))
    assert rate == CLIP_RATE and abs(audio).max() < 0.01 and abs(len(audio) - CLIP_RATE) < 1_000

    frames.clear()
    hub._tts_cancelled.add(2)
    asyncio.run(hub._clip_job(2, "c.ogg"))
    assert frames == [] and 2 not in hub._tts_cancelled


def test_clip_says_its_name_then_plays_and_both_are_in_the_history(tmp_path):
    events = []

    async def emit(e):
        events.append(e)

    session = AgentSession(tmp_path, emit, tmp_path)
    asyncio.run(session.send_clip("bird-song_2.mp3", "abc.ogg", 3.2))
    asyncio.run(session.send_image("shot.png", "def.png"))
    session.log.close()
    assert events == [
        {"type": "speak", "kind": "reply", "text": "Playing bird song 2.", "display": "Playing bird song_2."},
        {"type": "clip", "name": "bird-song_2.mp3", "media": "abc.ogg", "seconds": 3.2},
        {"type": "image", "name": "shot.png", "media": "def.png"},
    ]
    assert session._spoken_this_turn == 1
    history = read_history(session.log.path)
    assert history == events


def test_vmp_send_gets_no_special_announcement():
    # Audio says "Playing ..." when it arrives and Claude names an image, so mentions must not announce (#18).
    assert spoken_tool("Bash", {"command": "vmp send shot.png", "description": "x"}) == "Running a command: x."
