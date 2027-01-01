"""The strip video and drum recordings.  .venv/bin/python -m pytest webui/test_strip_video.py"""
import json
import subprocess
import sys
import types
from pathlib import Path
from unittest import mock

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

import server
import strip_video

RATE = 44100
CLICKS = (0.52, 1.0, 11.48)     # seconds; the cursor must stand on x = 100 * second + 500 at those moments
DURATION = 12.0


@pytest.fixture
def client(tmp_path):
    with mock.patch.object(server, "JOBS_DIR", tmp_path), mock.patch.dict(server.jobs, {}, clear=True):
        yield TestClient(server.app, base_url="http://localhost")


def clicks():
    wav = np.zeros((int(DURATION * RATE), 2), np.float32)
    for t in CLICKS:
        wav[int(t * RATE):int(t * RATE) + 200] = 0.9
    return wav


def white(path, width, height):
    subprocess.run([strip_video.find_ffmpeg(), "-v", "error", "-y", "-f", "lavfi", "-i", f"color=white:s={width}x{height}", "-frames:v", "1", str(path)], check=True)


def job(folder):
    (folder / "song").mkdir()
    sf.write(folder / "song" / "drums.flac", clicks(), RATE)
    server.jobs["song"] = {"id": "song", "name": "Test.wav", "status": "done", "duration": DURATION, "rate": RATE, "stems": [{"name": "drums"}]}


def decode(path, *options):
    return subprocess.run([strip_video.find_ffmpeg(), "-v", "error", "-i", str(path), *options, "-"], capture_output=True, check=True).stdout


def send(client, folder, shape="16:9", fps=25, size=None, pages=2):
    width, height = size or strip_video.SIZES[shape]
    white(folder / "page.png", width, height)
    way = lambda a, b: [[a, 100 * a + 500], [b, 100 * b + 500]]  # noqa: E731
    plan = {"shape": shape, "fps": fps, "pages": [{"start": 0.5, "stops": way(0, 6)}, {"start": 6, "stops": way(6, 11.9)}]}
    data = (folder / "page.png").read_bytes()
    return client.post("/api/jobs/song/video", data={"plan": json.dumps(plan)}, files=[("pages", ("p.png", data, "image/png"))] * pages)


@pytest.mark.parametrize("shape,fps", [("16:9", 25), ("9:16", 60)])
def test_sound_and_cursor_meet_within_one_frame(client, tmp_path, shape, fps):
    job(tmp_path)
    answer = send(client, tmp_path, shape, fps)
    assert answer.status_code == 200, answer.text
    (tmp_path / "out.mp4").write_bytes(answer.content)
    width, height = strip_video.SIZES[shape]
    row = np.frombuffer(decode(tmp_path / "out.mp4", "-vf", f"crop={width}:2:0:100", "-pix_fmt", "gray", "-f", "rawvideo"), np.uint8).reshape(-1, 2, width)[:, 0].astype(float)
    assert len(row) == DURATION * fps
    dark = row.max() - row
    dark[dark < 20] = 0
    x = (dark * (np.arange(width) + 0.5)).sum(1) / dark.sum(1)
    sound = np.frombuffer(decode(tmp_path / "out.mp4", "-ac", "1", "-ar", str(RATE), "-f", "s16le"), np.int16)
    assert abs(len(sound) / RATE - DURATION) < 0.1
    loud = np.flatnonzero(abs(sound.astype(int)) > 8000) / RATE
    heard = [loud[0], *loud[1:][np.diff(loud) > 0.1]]
    assert len(heard) == len(CLICKS)
    for t in heard:
        shown = (x[int(t * fps)] - 500) / 100        # the moment the cursor shows while the click sounds
        assert abs(shown - t) < 1 / fps


def test_a_page_of_the_wrong_size_or_a_missing_one_is_refused(client, tmp_path):
    job(tmp_path)
    assert send(client, tmp_path, size=(100, 100)).status_code == 500
    assert send(client, tmp_path, pages=1).status_code == 422


def test_a_drum_recording_needs_no_model_and_starts_both_detections(client, tmp_path):
    sf.write(tmp_path / "take.wav", clicks()[:, :1] * 0.01, RATE)
    with open(tmp_path / "take.wav", "rb") as f, mock.patch.object(server, "CHECKPOINT", tmp_path / "none.pt"), mock.patch.object(server, "NOTES_HOME", tmp_path):
        made = client.post("/api/jobs", data={"rights": "true", "kind": "drums"}, files={"file": ("take.wav", f)}).json()
        ran = []
        with mock.patch.object(server, "run_task", lambda job, task: ran.append(task)):
            server.todo.put((made["id"], None))      # a second request for the same song changes nothing
            with mock.patch.object(server.todo, "get", side_effect=[server.todo.get(), server.todo.get(), ("", None), SystemExit]):
                with pytest.raises(SystemExit):
                    server.worker()
        done = client.get(f"/api/jobs/{made['id']}").json()
    assert (done["status"], [s["name"] for s in done["stems"]]) == ("done", ["drums"])
    assert done["tasks"] == {"rhythm": "queued", "notes:drums": "queued"}
    while not server.todo.empty():
        server.todo.get()
    with mock.patch.object(server.subprocess, "run", return_value=mock.Mock(returncode=1, stderr="")) as run, pytest.raises(RuntimeError):
        server.run_task(server.jobs[made["id"]], "rhythm")
    assert run.call_args.args[0][3].endswith("drums.flac")


def test_a_pedal_stays_a_pedal_unless_it_doubles_another_hi_hat(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(sys, "path", list(sys.path))
    import notes_tool
    track = types.SimpleNamespace(is_drum=True, notes=[(0.5, 0, 44, 80), (0.5, 0, 36, 90), (1.0, 0, 44, 90), (1.01, 0, 42, 70), (1.5, 0, 44, 80), (1.52, 0, 46, 80)])
    found = notes_tool.hits([track], clicks()[:, 0], RATE)
    assert [(h["on"], h["p"]) for h in found] == [(0.5, 36), (0.5, 44), (1.01, 42), (1.52, 46)]
