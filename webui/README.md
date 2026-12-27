# Stemroom, a web interface for DeFormer

Splits a song into 12 stems, turns a stem into sheet music and helps you practise it. Everything runs on this computer.

Run from the repository root:

    .venv/bin/python webui/server.py

Open http://localhost:7860. Songs, stems and notes are kept in `data/webui/`.

## Install

    python3.10 -m venv .venv
    .venv/bin/python -m pip install -e . fastapi uvicorn python-multipart pytest
    curl -L --create-dirs -o checkpoints/deformer_s.pt https://huggingface.co/facebook/DeFormer/resolve/main/deformer_s.pt

Another model: `DEFORMER_CKPT=checkpoints/deformer_m.pt`. Another port: `PORT=8000`.

`lean.py` computes attention and stems in parts so that the model fits in the memory of a Mac.
`.venv/bin/python -m pytest webui/test_lean.py` checks that it matches the original `forward`.

## Beats and notes

`notes_tool.py` finds beats with [Beat This!](https://github.com/CPJKU/beat_this) and notes with
[Dettato](https://huggingface.co/kobimusic/dettato). They need their own Python environment, so the server starts them as a
separate process. `NOTES_HOME` points to a folder (default: `../notes-trial`) with:

- `.venv/`, a Python environment with the dependencies of both projects and `soundfile`
- `dettato/` and `beat_this/`, checkouts of the two repositories
- `weights/`, the Dettato weights and `beat_this-final0.ckpt`

Without this folder, splitting and playback still work.

## Interface

The source is in `frontend/` (React, Vite, Tailwind, shadcn/ui, Verovio); the build goes to `static/`:

    cd webui/frontend
    npm install
    npm run dev      # while server.py is running
    npm run build

All interface text is in `frontend/src/lib/text.ts`.

## Licenses

DeFormer and its weights are CC BY-NC 4.0, so this interface is for non-commercial use. Verovio is LGPL-3.0, the Onest font is
OFL-1.1, Beat This! is MIT and Dettato is Apache-2.0. Independent project, not affiliated with Meta.
