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

import numpy as np
import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from deformer import Separator, load_model, read_audio, write_audio
from lean import make_lean

ROOT = Path(__file__).resolve().parent.parent
CHECKPOINT = Path(os.environ.get("DEFORMER_CKPT", ROOT / "checkpoints" / "deformer_s.pt"))
JOBS_DIR = Path(os.environ.get("DEFORMER_JOBS", ROOT / "data" / "webui"))
PORT = int(os.environ.get("PORT", 7860))
CHUNK_SECONDS = 4
PEAKS = 800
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
            job.update(status="error", error="Сервер был остановлен во время обработки. Загрузите песню ещё раз.")
        jobs[job["id"]] = job


def decode(path):
    """Read any upload; formats libsndfile lacks (m4a, aac) go through macOS afconvert."""
    try:
        return read_audio(path)
    except sf.LibsndfileError:
        if not shutil.which("afconvert"):
            raise ValueError("Не удалось прочитать файл. Подойдут MP3, WAV, FLAC, OGG и AIFF.")
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "audio.wav"
        done = subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEF32", str(path), str(out)], capture_output=True)
        if done.returncode:
            raise ValueError("Не удалось прочитать файл. Подойдут MP3, M4A, WAV, FLAC, OGG и AIFF.")
        return read_audio(out)


def peaks(wav):
    mono = wav.abs().amax(0).numpy()
    return [round(float(part.max()), 3) if len(part) else 0.0 for part in np.array_split(mono, PEAKS)]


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
        raise ValueError("Начало фрагмента позже конца песни. Укажите более раннее начало.")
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
        raise RuntimeError("Модель вернула некорректный звук. Попробуйте другой фрагмент.")
    write_audio(folder / "mix.flac", wav, rate, "PCM_24")
    job["mix_peaks"], job["stems"] = peaks(wav), []
    for name, stem in stems.items():
        write_audio(folder / f"{name}.flac", stem, rate, "PCM_24")
        rms = float(stem.pow(2).mean().sqrt())
        job["stems"].append({"name": name, "db": round(20 * math.log10(rms + 1e-9), 1), "peaks": peaks(stem)})


def worker():
    separator = None
    while True:
        job = jobs.get(todo.get())
        if job is None or job["status"] != "queued":
            continue
        job["status"] = "running"
        try:
            separator = separator or get_separator()
            process(job, separator)
            job["status"] = "done"
        except Cancelled:
            job["status"] = "cancelled"
        except ValueError as e:
            job.update(status="error", error=str(e))
        except Exception as e:
            traceback.print_exc()
            job.update(status="error", error=f"Обработка не удалась: {e}")
        save(job)


app = FastAPI()
# Only answer to local names, so a website cannot reach the server through DNS rebinding.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


def find(job_id):
    if job_id not in jobs:
        raise HTTPException(404, "Песня не найдена")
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
               overlap: float = Form(0.25, ge=0, le=0.75)):
    job_id, name = uuid.uuid4().hex, Path(file.filename or "song").name
    folder = JOBS_DIR / job_id
    folder.mkdir(parents=True)
    with open(folder / f"source{Path(name).suffix}", "wb") as out:
        shutil.copyfileobj(file.file, out)
    job = {"id": job_id, "name": name, "created": time.time(), "status": "queued", "start": start,
           "length": length, "overlap": overlap, "done": 0, "windows": 0}
    jobs[job_id] = job
    save(job)
    todo.put(job_id)
    return job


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
        raise HTTPException(409, "Сначала остановите обработку")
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
        raise SystemExit(f"Нет файла модели: {CHECKPOINT}")
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    load_jobs()
    threading.Thread(target=worker, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
