# The web interface

What it does, setup and licences are in the [README of the repository](../README.md). This page is for changing the code.

    .venv/bin/python webui/server.py

Songs, stems and notes are kept in `data/webui/`. Another model: `DEFORMER_CKPT=checkpoints/deformer_m.pt`. Another port:
`PORT=8000`. Another folder for songs: `DEFORMER_JOBS=…`.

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

A recording of drums alone is first heard by `pads.py`, a small net that knows the pads of one electronic kit. It was trained on single
strokes of each pad, cut out and composed into random music; `pads.npz` holds its weights. When a recording does not sound like
this kit, the drum model is used instead, and `kit.py` corrects it by sound.

## Interface

The source is in `frontend/` (React, Vite, Tailwind, shadcn/ui, Verovio); the build goes to `static/`:

    cd webui/frontend
    npm install
    npm run dev      # while server.py is running
    npm run build

All interface text is in `frontend/src/lib/text.ru.ts` and `text.en.ts`.

## Video with notes

The browser engraves the pages and measures where each step stands (`lib/strip.ts`, `lib/engraving.ts`). `strip_video.py` draws the
cursor over them and runs FFmpeg. The sizes of the strip are in both places.

`static/` is committed so that the app runs without Node.js. Rebuild it together with the source.
