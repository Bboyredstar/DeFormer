# Drum strip video: implementation plan

> **For agentic workers:** use superpowers:executing-plans to implement this plan task by task.

**Goal:** a drum recording goes in; corrected drum notation comes out as an MP4 strip with a moving cursor, and as a full score.

**Architecture:** a new "drum recording" kind of job skips separation and has one stem, `drums`, so the whole existing
editor works on it. The browser engraves the strip pages with Verovio and measures where every step stands; the server
draws the cursor over the pages and encodes the video with FFmpeg.

**Tech stack:** FastAPI, React, Verovio (all present), FFmpeg (new; from PATH or the `imageio-ffmpeg` package).

**Spec:** the design approved in the project on 2027-01-02; its decisions are repeated below.

## Global constraints

- Runs on macOS with Apple silicon, offline after setup.
- Strip: opaque white, MP4 (H.264, yuv420p), sound of the recording (AAC), as long as the recording.
- 16:9: 3840 x 520, 4 bars, clef. 9:16: 2160 x 616, 2 bars, no clef. Frame rates 25 (default), 30, 50, 60.
- Hands: stems up. Kick and pedal hi-hat: stems down. Cursor: translucent lilac, moves smoothly, follows the recorded tempo.
- Before the first hit the first page shows with the cursor at the left; after the last bar the last page stays.
- Full score: PDF and MusicXML with the same notes as the video.
- Interface in Russian by default, English still available.

## Review focus

- Lead silence before the first hit: pages start at the first bar with a hit.
- A last page with fewer bars: no invented empty bars.
- A bar with only feet, or with nothing: readable rests, no doubled ones.
- Dense sixteenths over four bars: notes stay inside the strip.
- A quiet recording: its only stem must not count as silent.
- Model file for separation missing: a drum recording still works.

## Tasks

1. **Two voices** (`lib/score.ts`, `test/voices.test.ts`). `musicXml` writes hands as voice 1 and feet (36, 44) as voice 2 after `<backup>`; rests of
   voice 2 are hidden, and rests of an empty hands voice too. `marks` holds each tick once, in order.
2. **Pages and cursor** (`lib/strip.ts`, `lib/engraving.ts`, `test/strip.test.ts`). `stripPages(chords, grid, perPage)`, `pageStops(bars)`,
   `cursorPath(...)` are pure; `drawStrip` engraves PNG pages at one common size.
3. **Encoding** (`webui/strip_video.py`, `test_strip_video.py`, `POST /api/jobs/{id}/video`). Test: decoded frames have the cursor where the plan says,
   and a click in the sound falls on the frame where the cursor reaches its note, at the start and at the end (one frame at most).
4. **Drum recordings** (`server.py`, `new-song.tsx`). `kind=drums`: no separator, no model file, rhythm and notes start by themselves.
5. **Pedal hi-hat** (`notes_tool.py`, `lib/pedal.ts`, `notes-view.tsx`). 44 stays 44 unless it doubles a 42 or 46;
   `pedalOnBeats(notes, grid, from, to, rules, nextId)` adds a pedal to every beat of the chosen bars that can take one.
6. **Export dialog**: video, full score PDF and MusicXML first for drums.
7. **Russian interface** (`lib/text.ts`, `text.ru.ts`), README, build of `static/`, full test run, check in a browser.
