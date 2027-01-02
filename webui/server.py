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
from pydantic import BaseModel, Field, ValidationError, model_validator
from starlette.background import BackgroundTask
from starlette.middleware.trustedhost import TrustedHostMiddleware

from deformer import Separator, load_model, read_audio, write_audio
from lean import make_lean
from strip_video import VideoError, make_video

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


def describe(name, wav, rate):
    rms = float(wav.pow(2).mean().sqrt())
    return {"name": name, "db": round(20 * math.log10(rms + 1e-9), 1), "peaks": peaks(wav, rate)}


def process_drums(job):
    """A recording of drums alone: nothing to separate, the whole recording is the drum stem."""
    folder = JOBS_DIR / job["id"]
    wav, rate = decode(next(folder.glob("source*")))
    wav = wav[:2]
    if wav.shape[-1] < rate // 10:
        raise ValueError("The recording is empty")
    if wav.shape[0] == 1:
        wav = wav.repeat(2, 1)
    write_audio(folder / "drums.flac", wav, rate, "PCM_24")
    job.update(duration=wav.shape[-1] / rate, rate=rate, stems=[describe("drums", wav, rate)])


def get_separator():
    if not CHECKPOINT.exists():
        raise ValueError("The model that splits songs is not installed. Recordings of drums alone work without it.")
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
        job["stems"].append(describe(name, stem, rate))


def run_task(job, task):
    """Detect the rhythm ("rhythm") or the notes of one stem ("notes:bass") in the notes environment."""
    folder, (kind, _, stem) = JOBS_DIR / job["id"], task.partition(":")
    target = folder / (f"notes-{stem}.json" if stem else "rhythm.json")
    fresh = target.with_suffix(".new")
    source = folder / f"{stem or ('drums' if job.get('kind') == 'drums' else 'mix')}.flac"
    command = [NOTES_HOME / ".venv" / "bin" / "python", Path(__file__).parent / "notes_tool.py", kind, source, fresh, stem]
    if stem:
        command.append(job.get("sensitivity", {}).get(stem, "normal"))
        command.append(job.get("kind", "song"))
    done = subprocess.run([str(part) for part in command], cwd=NOTES_HOME, capture_output=True, text=True, timeout=1800)
    if done.returncode:
        print(done.stderr[-2000:], flush=True)
        raise RuntimeError("detection failed")
    with lock:
        if stem and target.exists():    # never over notes the user may have edited: they look at the new ones first
            fresh.replace(folder / f"take-{stem}.json")
            return
        if stem:                        # what the model heard stays apart from the notes, which the user edits
            shutil.copy(fresh, folder / f"raw-{stem}.json")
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
            if job.get("kind") == "drums":
                process_drums(job)
            else:
                separator = separator or get_separator()
                process(job, separator)
            job["status"] = "done"
            if NOTES_HOME.exists():
                request_task(job, "rhythm")
                if job.get("kind") == "drums":
                    request_task(job, "notes:drums")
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
               overlap: float = Form(0.25, ge=0, le=0.75), rights: bool = Form(False), kind: Literal["song", "drums"] = Form("song")):
    if not rights:
        raise HTTPException(400, "Confirm that you are allowed to process this song")
    job_id, name = uuid.uuid4().hex, Path(file.filename or "song").name
    folder = JOBS_DIR / job_id
    folder.mkdir(parents=True)
    with open(folder / f"source{Path(name).suffix}", "wb") as out:
        shutil.copyfileobj(file.file, out)
    job = {"id": job_id, "name": name, "created": time.time(), "status": "queued", "kind": kind, "start": start,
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
    v: int | None = Field(None, ge=0, le=127)
    ring: float | None = None
    marks: list[Literal["flam", "drag", "ruff", "roll", "accent", "ghost", "staccato"]] = Field([], max_length=7)


class Link(BaseModel):
    """A slur, slide or similar between two notes, by their ids."""
    kind: Literal["slur", "slide", "hammer", "pull"]
    a: int
    b: int


class Notes(BaseModel):
    """The notes of a stem as the user sees and edits them. rev: the version these changes were made to."""
    notes: list[Note] = Field(max_length=20000)
    links: list[Link] = Field([], max_length=20000)
    rev: int | None = None


class StemRule(BaseModel):
    """One of the user's own rules; the browser applies them (frontend/src/lib/stem-rules.ts)."""
    id: int
    kind: Literal["voice", "apart", "gap", "range", "key", "single", "chord", "shortest", "snap"]
    on: bool = True
    bars: tuple[int, int] | None = None
    a: int | None = None
    b: int | None = None
    how: str | None = Field(None, max_length=20)


class StemRules(BaseModel):
    rules: list[StemRule] = Field(max_length=100)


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


def notes_doc(folder, name):
    """Notes with their version number. made: what the last run produced before the user's edits; None if that is the raw list."""
    doc = read_json(folder / f"notes-{name}.json")
    return doc and {"links": [], "rev": 0, "made": None, **doc}


@app.get("/api/jobs/{job_id}/notes")
def get_notes(job_id: str):
    find(job_id)
    folder, out = JOBS_DIR / job_id, {}
    for path in sorted(folder.glob("notes-*.json")):
        name = path.stem.removeprefix("notes-")
        rules = read_json(folder / f"rules-{name}.json")
        out[name] = {**notes_doc(folder, name), "raw": read_json(folder / f"raw-{name}.json"),
                     "take": read_json(folder / f"take-{name}.json"), "rules": rules["rules"] if rules else []}
    return out


def current(folder, name, rev):
    """The stored notes, unless they changed since the browser read them."""
    doc = notes_doc(folder, name)
    if doc is None:
        raise HTTPException(404, "This stem has no notes")
    if doc["rev"] != rev:
        raise HTTPException(409, "These notes were changed in another window. Reload the page")
    return doc


def slim(model):
    return model.model_dump(exclude_defaults=True)


@app.put("/api/jobs/{job_id}/notes/{name}")
def put_notes(job_id: str, name: str, notes: Notes):
    stem_of(find(job_id), name)
    folder = JOBS_DIR / job_id
    with lock:
        doc = current(folder, name, notes.rev)
        doc.update(notes=[slim(n) for n in notes.notes], links=[slim(x) for x in notes.links], rev=doc["rev"] + 1)
        write_json(folder / f"notes-{name}.json", doc)
    return {"rev": doc["rev"]}


@app.put("/api/jobs/{job_id}/rules/{name}")
def put_rules(job_id: str, name: str, rules: StemRules):
    stem_of(find(job_id), name)
    write_json(JOBS_DIR / job_id / f"rules-{name}.json", rules.model_dump())
    return {}


class DrumSettings(BaseModel):
    """What a drummer can play, as the user set it, and the hits the user brought back. See drum-rules.ts."""
    rules: dict[Literal["repeat", "hat", "pedal", "hands"], bool]
    sticks: int = Field(2, ge=1, le=4)
    apart: list[tuple[int, int]] = Field([(49, 42)], max_length=100)
    absent: list[int] = Field([], max_length=20)
    keep: list[int] = Field([], max_length=20000)


class Raw(BaseModel):
    notes: list[dict] = Field(max_length=20000)
    sensitivity: Literal["less", "normal", "more"] | None = None      # None: parts of two runs


class Regenerated(Notes):
    """New notes for a stem, made by the browser from what the model heard, the rules and the user's edits."""
    made: list[Note] = Field(max_length=20000)
    reason: Literal["rules", "listen"]
    raw: Raw | None = None              # set when a new run of the model was used
    keep: list[int] | None = Field(None, max_length=20000)       # drums: ids of the hits the user brought back


def stored(name):
    """The files that together are one version of a stem's notes."""
    return {"notes": f"notes-{name}.json", "raw": f"raw-{name}.json", "rules": f"rules-{name}.json",
            **({"drums": "drum-settings.json"} if name == "drums" else {})}


def versions_of(folder, name):
    found = [(int(p.stem.rpartition("-")[2]), p) for p in (folder / "versions").glob(f"{name}-*.json")]
    return sorted(found, reverse=True)


def keep_version(folder, name, reason):
    (folder / "versions").mkdir(exist_ok=True)
    number = max([n for n, _ in versions_of(folder, name)], default=0) + 1
    files = {key: read_json(folder / file) for key, file in stored(name).items()}
    write_json(folder / "versions" / f"{name}-{number}.json", {"time": time.time(), "reason": reason, "files": files})


@app.post("/api/jobs/{job_id}/regenerate/{name}")
def regenerate(job_id: str, name: str, new: Regenerated):
    """Replaces the notes after the user agreed to a preview. The notes until now stay in the list of versions."""
    stem_of(find(job_id), name)
    folder = JOBS_DIR / job_id
    with lock:
        doc = current(folder, name, new.rev)
        keep_version(folder, name, new.reason)
        if new.raw:
            write_json(folder / f"raw-{name}.json", new.raw.model_dump())
        if name == "drums" and new.keep is not None:
            settings = read_json(folder / "drum-settings.json") or {"rules": {}}
            write_json(folder / "drum-settings.json", {**settings, "keep": new.keep})
        write_json(folder / f"notes-{name}.json", {
            "notes": [slim(n) for n in new.notes], "links": [slim(x) for x in new.links], "rev": doc["rev"] + 1,
            "made": [slim(n) for n in new.made]})
        if new.raw:
            (folder / f"take-{name}.json").unlink(missing_ok=True)
    return {}


@app.delete("/api/jobs/{job_id}/take/{name}")
def discard(job_id: str, name: str):
    stem_of(find(job_id), name)
    (JOBS_DIR / job_id / f"take-{name}.json").unlink(missing_ok=True)
    return {}


@app.get("/api/jobs/{job_id}/versions/{name}")
def list_versions(job_id: str, name: str):
    stem_of(find(job_id), name)
    out = []
    for number, path in versions_of(JOBS_DIR / job_id, name):
        version = read_json(path)
        out.append({"number": number, "time": version["time"], "reason": version["reason"], "count": len(version["files"]["notes"]["notes"])})
    return out


class Restore(BaseModel):
    rev: int


@app.post("/api/jobs/{job_id}/versions/{name}/{number}")
def restore(job_id: str, name: str, number: int, body: Restore):
    """Brings a version back. The notes until now become a version too, so this can be undone."""
    stem_of(find(job_id), name)
    folder = JOBS_DIR / job_id
    with lock:
        doc = current(folder, name, body.rev)
        version = read_json(folder / "versions" / f"{name}-{number}.json")
        if version is None:
            raise HTTPException(404, "Version not found")
        keep_version(folder, name, "restore")
        files = version["files"]
        files["notes"]["rev"] = doc["rev"] + 1
        for key, file in stored(name).items():
            if files.get(key) is None:
                (folder / file).unlink(missing_ok=True)
            else:
                write_json(folder / file, files[key])
    return {}


@app.get("/api/jobs/{job_id}/drums")
def get_drums(job_id: str):
    find(job_id)
    folder = JOBS_DIR / job_id
    return {"settings": read_json(folder / "drum-settings.json")}


@app.put("/api/jobs/{job_id}/drums")
def put_drums(job_id: str, settings: DrumSettings):
    find(job_id)
    write_json(JOBS_DIR / job_id / "drum-settings.json", settings.model_dump())
    return {}


@app.post("/api/jobs/{job_id}/detect/{task}")
def detect(job_id: str, task: str, sensitivity: Literal["less", "normal", "more"] = "normal"):
    """Start "rhythm" or "notes:<stem>" in the background; its state is in the job's "tasks".

    A stem that already has notes gets a "take" next to them, which the user can look at and apply."""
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
    if stem and job.get("tasks", {}).get(task) not in ACTIVE:
        job.setdefault("sensitivity", {})[stem] = sensitivity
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


class StripPage(BaseModel):
    """start: when the page appears. stops: where the cursor is, as [second, pixel], in order."""
    start: float
    stops: list[tuple[float, float]] = Field(min_length=1, max_length=5000)

    @model_validator(mode="after")
    def in_order(self):
        if any(b[0] < a[0] for a, b in zip(self.stops, self.stops[1:])):
            raise ValueError("The stops of a page must be in order")
        return self


class StripPlan(BaseModel):
    shape: Literal["16:9", "9:16"]
    fps: Literal[25, 30, 50, 60] = 25
    pages: list[StripPage] = Field(min_length=1, max_length=900)


@app.post("/api/jobs/{job_id}/video")
def strip_video(job_id: str, plan: str = Form(), pages: list[UploadFile] = File()):
    """The drum notes as a video: the browser sends the drawn pages and the way of the cursor."""
    job = find(job_id)
    stem_of(job, "drums")
    try:
        plan = StripPlan.model_validate_json(plan)
    except ValidationError as e:
        raise HTTPException(422, e.errors(include_url=False, include_context=False, include_input=False))
    if len(pages) != len(plan.pages):
        raise HTTPException(422, "Every page needs a picture")
    folder = Path(tempfile.mkdtemp(prefix="strip-"))
    try:
        pictures = []
        for i, page in enumerate(pages):
            pictures.append(folder / f"{i}.png")
            with open(pictures[-1], "wb") as out:
                shutil.copyfileobj(page.file, out)
        make_video(pictures, [p.model_dump() for p in plan.pages], JOBS_DIR / job_id / "drums.flac", job["duration"], plan.shape, plan.fps, folder / "strip.mp4")
    except VideoError as e:
        shutil.rmtree(folder, ignore_errors=True)
        raise HTTPException(500, str(e))
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    name = f"{Path(job['name']).stem} - {plan.shape.replace(':', 'x')}.mp4"
    return FileResponse(folder / "strip.mp4", filename=name, media_type="video/mp4", background=BackgroundTask(shutil.rmtree, folder, ignore_errors=True))


app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True))

if __name__ == "__main__":
    if not CHECKPOINT.exists():
        print(f"Model file not found: {CHECKPOINT}. Songs cannot be split, recordings of drums work.", flush=True)
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    load_jobs()
    threading.Thread(target=worker, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
