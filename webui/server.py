"""Local web UI for DeFormer:  .venv/bin/python webui/server.py  ->  http://127.0.0.1:7860"""
import json
import math
import os
import queue
import shutil
import subprocess
import tempfile
import threading
import time
import traceback
import uuid
import zipfile
from pathlib import Path
from typing import Literal

import numpy as np
import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from deformer import Separator, load_model, read_audio, write_audio
from lean import make_lean

ROOT = Path(__file__).resolve().parent.parent
CHECKPOINT = Path(os.environ.get("DEFORMER_CKPT", ROOT / "checkpoints" / "deformer_s.pt"))
JOBS_DIR = Path(os.environ.get("DEFORMER_JOBS", ROOT / "data" / "webui"))
PORT = int(os.environ.get("PORT", 7860))
# Folder with the Dettato and Beat This! checkouts, their weights and a .venv of their own.
NOTES_HOME = Path(os.environ.get("NOTES_HOME", ROOT.parent / "notes-trial"))
CHUNK_SECONDS = 4
RIGHTS_VERSION = "2026-12-28"           # wording of the rights checkbox the user agreed to
ACTIVE = ("queued", "running")

jobs, todo, lock = {}, queue.Queue(), threading.Lock()
timing = {"seconds_per_window": 34.0}      # measured on an M1 Pro; refined after every window


class Cancelled(Exception):
    pass


def save(job):
    path = JOBS_DIR / job["id"] / "job.json"
    if path.parent.exists():
        path.write_text(json.dumps(job, ensure_ascii=False))


def load_jobs():
    for path in JOBS_DIR.glob("*/job.json"):
        job = json.loads(path.read_text())
        if job["status"] in ACTIVE:
            job.update(status="error", error="The server stopped while this song was being processed.")
        for key, state in list(job.get("tasks", {}).items()):
            if state in ACTIVE:
                job["tasks"][key] = "error"
        jobs[job["id"]] = job


def decode(path):
    """Read any upload; formats libsndfile lacks (m4a, aac) go through macOS afconvert."""
    try:
        return read_audio(path)
    except sf.LibsndfileError:
        if not shutil.which("afconvert"):
            raise ValueError("This file could not be read. Use MP3, WAV, FLAC, OGG or AIFF.")
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "audio.wav"
        done = subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEF32", str(path), str(out)], capture_output=True)
        if done.returncode:
            raise ValueError("This file could not be read. Use MP3, M4A, WAV, FLAC, OGG or AIFF.")
        return read_audio(out)


def peaks(wav, rate):
    mono = wav.abs().amax(0).numpy()
    count = min(12000, max(800, int(len(mono) / rate * 60)))
    return [round(float(part.max()), 3) if len(part) else 0.0 for part in np.array_split(mono, count)]


def get_separator():
    if torch.cuda.is_available():
        return Separator(load_model(CHECKPOINT, "cuda"))
    if torch.backends.mps.is_available():
        return Separator(make_lean(load_model(CHECKPOINT, "mps"), torch.float16))
    return Separator(make_lean(load_model(CHECKPOINT, "cpu")))


def process(job, separator):
    folder = JOBS_DIR / job["id"]
    wav, rate = decode(next(folder.glob("source*")))
    wav = wav[:2]
    first = int(job["start"] * rate)
    wav = wav[:, first:first + int(job["length"] * rate)] if job["length"] else wav[:, first:]
    if wav.shape[-1] < rate // 10:
        raise ValueError("The start is after the end of the song. Choose an earlier start.")
    if wav.shape[0] == 1:
        wav = wav.repeat(2, 1)

    separator.overlap = job["overlap"]
    n_model = math.ceil(wav.shape[-1] * separator.cfg.sample_rate / rate)
    job.update(windows=len(separator._window_starts(max(n_model, separator.cfg.segment_samples))), done=0,
               duration=wav.shape[-1] / rate, rate=rate)
    last = time.time()

    def on_window(*_):
        nonlocal last
        now = time.time()
        job["done"] += 1
        timing["seconds_per_window"] = 0.5 * timing["seconds_per_window"] + 0.5 * (now - last)
        last = now
        if job.get("cancel"):
            raise Cancelled

    hook = separator.model.register_forward_hook(on_window)
    try:
        stems = separator.separate(wav, rate)
    finally:
        hook.remove()

    if not all(stem.isfinite().all() for stem in stems.values()):
        raise RuntimeError("The model returned broken audio. Try another part of the song.")
    write_audio(folder / "mix.flac", wav, rate, "PCM_24")
    job["stems"] = []
    for name, stem in stems.items():
        write_audio(folder / f"{name}.flac", stem, rate, "PCM_24")
        rms = float(stem.pow(2).mean().sqrt())
        job["stems"].append({"name": name, "db": round(20 * math.log10(rms + 1e-9), 1), "peaks": peaks(stem, rate)})


def run_task(job, task):
    """Detect the rhythm ("rhythm") or the notes of one stem ("notes:bass") in the notes environment."""
    folder, (kind, _, stem) = JOBS_DIR / job["id"], task.partition(":")
    target = folder / (f"notes-{stem}.json" if stem else "rhythm.json")
    fresh = target.with_suffix(".new")
    source = folder / f"{stem or 'mix'}.flac"
    command = [NOTES_HOME / ".venv" / "bin" / "python", Path(__file__).parent / "notes_tool.py", kind, source, fresh, stem]
    done = subprocess.run([str(part) for part in command], cwd=NOTES_HOME, capture_output=True, text=True, timeout=1800)
    if done.returncode:
        print(done.stderr[-2000:], flush=True)
        raise RuntimeError("detection failed")
    if stem == "drums":     # what the model heard stays apart from the notes, which the user edits
        shutil.copy(fresh, folder / "raw-drums.json")
    fresh.replace(target)


def request_task(job, task):
    if job.setdefault("tasks", {}).get(task) not in ACTIVE:
        job["tasks"][task] = "queued"
        todo.put((job["id"], task))


def worker():
    separator = None
    while True:
        job_id, task = todo.get()
        job = jobs.get(job_id)
        if job and task:
            job["tasks"][task] = "running"
            try:
                run_task(job, task)
                job["tasks"][task] = "done"
            except Exception:
                traceback.print_exc()
                job["tasks"][task] = "error"
            save(job)
            continue
        if job is None or job["status"] != "queued":
            continue
        job["status"] = "running"
        try:
            separator = separator or get_separator()
            process(job, separator)
            job["status"] = "done"
            if NOTES_HOME.exists():
                request_task(job, "rhythm")
        except Cancelled:
            job["status"] = "cancelled"
        except ValueError as e:
            job.update(status="error", error=str(e))
        except Exception as e:
            traceback.print_exc()
            job.update(status="error", error=f"Processing failed: {e}")
        save(job)


app = FastAPI()
# Only answer to local names, so a website cannot reach the server through DNS rebinding.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


def find(job_id):
    if job_id not in jobs:
        raise HTTPException(404, "Song not found")
    return jobs[job_id]


@app.get("/api/jobs")
def list_jobs():
    light = [{k: v for k, v in j.items() if k not in ("stems", "mix_peaks")} for j in list(jobs.values())]
    return {"jobs": sorted(light, key=lambda j: -j["created"]), **timing}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    return find(job_id)


@app.post("/api/jobs")
def create_job(file: UploadFile = File(...), start: float = Form(0, ge=0), length: float = Form(0, ge=0),
               overlap: float = Form(0.25, ge=0, le=0.75), rights: bool = Form(False)):
    if not rights:
        raise HTTPException(400, "Confirm that you are allowed to process this song")
    job_id, name = uuid.uuid4().hex, Path(file.filename or "song").name
    folder = JOBS_DIR / job_id
    folder.mkdir(parents=True)
    with open(folder / f"source{Path(name).suffix}", "wb") as out:
        shutil.copyfileobj(file.file, out)
    job = {"id": job_id, "name": name, "created": time.time(), "status": "queued", "start": start,
           "length": length, "overlap": overlap, "done": 0, "windows": 0,
           "rights": {"accepted": time.time(), "version": RIGHTS_VERSION}}
    jobs[job_id] = job
    save(job)
    todo.put((job_id, None))
    return job


@app.post("/api/jobs/{job_id}/retry")
def retry(job_id: str):
    """Process the stored upload again, so a failed or stopped song needs no second upload."""
    job = find(job_id)
    if job["status"] not in ("error", "cancelled"):
        raise HTTPException(409, "Only a failed or stopped song can be retried")
    job.update(status="queued", done=0, windows=0, created=time.time())
    job.pop("error", None)
    job.pop("cancel", None)
    save(job)
    todo.put((job_id, None))
    return job


def stem_of(job, name):
    if job["status"] != "done" or name not in [s["name"] for s in job["stems"]]:
        raise HTTPException(404, "Stem not found")
    return name


def read_json(path):
    return json.loads(path.read_text()) if path.exists() else None


def write_json(path, data):
    fresh = path.with_suffix(".new")
    fresh.write_text(json.dumps(data))
    fresh.replace(path)


class RhythmSettings(BaseModel):
    """What the user changed; the detected beats are never overwritten."""
    tempo: Literal[0.5, 1, 2] = 1
    bpm: float | None = Field(None, ge=30, le=300)
    meter: Literal["4/4", "3/4", "2/4", "6/8"] | None = None
    shift: int = Field(0, ge=-12, le=12)


class Note(BaseModel):
    id: int
    on: float = Field(ge=0)
    off: float = Field(gt=0)
    p: int = Field(ge=0, le=127)
    low: bool = False
    exact: bool = False
    triplet: bool = False


class Notes(BaseModel):
    notes: list[Note] = Field(max_length=20000)


@app.get("/api/jobs/{job_id}/rhythm")
def get_rhythm(job_id: str):
    find(job_id)
    folder = JOBS_DIR / job_id
    return {"detected": read_json(folder / "rhythm.json"), "settings": read_json(folder / "rhythm-settings.json")}


@app.put("/api/jobs/{job_id}/rhythm")
def put_rhythm(job_id: str, settings: RhythmSettings):
    find(job_id)
    write_json(JOBS_DIR / job_id / "rhythm-settings.json", settings.model_dump())
    return {}


@app.get("/api/jobs/{job_id}/notes")
def get_notes(job_id: str):
    find(job_id)
    paths = sorted((JOBS_DIR / job_id).glob("notes-*.json"))
    return {p.stem.removeprefix("notes-"): read_json(p)["notes"] for p in paths}


@app.put("/api/jobs/{job_id}/notes/{name}")
def put_notes(job_id: str, name: str, notes: Notes):
    stem_of(find(job_id), name)
    write_json(JOBS_DIR / job_id / f"notes-{name}.json", notes.model_dump())
    return {}


class DrumSettings(BaseModel):
    """Which playability rules are on, and the hits the user brought back."""
    rules: dict[Literal["repeat", "hat", "pedal", "hands"], bool]
    keep: list[int] = Field([], max_length=20000)


@app.get("/api/jobs/{job_id}/drums")
def get_drums(job_id: str):
    find(job_id)
    folder = JOBS_DIR / job_id
    raw = read_json(folder / "raw-drums.json")
    return {"raw": raw and raw["notes"], "settings": read_json(folder / "drum-settings.json")}


@app.put("/api/jobs/{job_id}/drums")
def put_drums(job_id: str, settings: DrumSettings):
    find(job_id)
    write_json(JOBS_DIR / job_id / "drum-settings.json", settings.model_dump())
    return {}


@app.post("/api/jobs/{job_id}/detect/{task}")
def detect(job_id: str, task: str):
    """Start "rhythm" or "notes:<stem>" in the background; its state is in the job's "tasks"."""
    job = find(job_id)
    if job["status"] != "done":
        raise HTTPException(409, "Split the song into stems first")
    kind, _, stem = task.partition(":")
    if kind == "notes":
        stem_of(job, stem)
    elif task != "rhythm":
        raise HTTPException(404)
    if not NOTES_HOME.exists():
        raise HTTPException(503, "Note detection is not installed on this computer")
    request_task(job, task)
    return job["tasks"]


@app.post("/api/jobs/{job_id}/cancel")
def cancel(job_id: str):
    job = find(job_id)
    job["cancel"] = True
    if job["status"] == "queued":
        job["status"] = "cancelled"
        save(job)
    return job


@app.delete("/api/jobs/{job_id}")
def delete(job_id: str):
    if find(job_id)["status"] in ACTIVE:
        raise HTTPException(409, "Stop the processing first")
    if any(state in ACTIVE for state in jobs[job_id].get("tasks", {}).values()):
        raise HTTPException(409, "Wait until the notes are ready")
    del jobs[job_id]
    shutil.rmtree(JOBS_DIR / job_id, ignore_errors=True)
    return {}


@app.get("/api/jobs/{job_id}/chunk/{index}")
def chunk(job_id: str, index: int):
    """All stems for one 4 s slice as int16 [stem][frame][channel], so the player stays sample-accurate."""
    job = find(job_id)
    if job["status"] != "done" or index < 0:
        raise HTTPException(404)
    size, parts = CHUNK_SECONDS * job["rate"], []
    for stem in job["stems"]:
        with sf.SoundFile(JOBS_DIR / job_id / f"{stem['name']}.flac") as f:
            if index * size >= f.frames:
                raise HTTPException(404)
            f.seek(index * size)
            parts.append(f.read(size, dtype="int16", always_2d=True))
    return Response(np.stack(parts).tobytes(), media_type="application/octet-stream")


@app.get("/api/jobs/{job_id}/download/{name}")
def download(job_id: str, name: str):
    job, folder = find(job_id), JOBS_DIR / job_id
    if job["status"] != "done":
        raise HTTPException(404)
    title, names = Path(job["name"]).stem, [s["name"] for s in job["stems"]]
    if name == "all":
        path = folder / "stems.zip"
        with lock:
            if not path.exists():
                with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:
                    for n in names:
                        z.write(folder / f"{n}.flac", f"{title}/{n}.flac")
        return FileResponse(path, filename=f"{title} stems.zip")
    if name not in names:
        raise HTTPException(404)
    return FileResponse(folder / f"{name}.flac", filename=f"{title} - {name}.flac")


app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True))

if __name__ == "__main__":
    if not CHECKPOINT.exists():
        raise SystemExit(f"Model file not found: {CHECKPOINT}")
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    load_jobs()
    threading.Thread(target=worker, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
