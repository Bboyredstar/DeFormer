# Stemroom

*Working title.* A local web app that splits a song into 12 stems, turns a stem into sheet music and helps you practise it.

**Powered by [Meta DeFormer](README-DeFormer.md).** Independent project, not affiliated with Meta.

![Drum notes in the editor, with the ring menu open on a hit](webui/docs/notes.png)

<sub>Screenshots: "Flypaper" by [Josh Woodward](https://www.joshwoodward.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app made the stems and the sheet music from it.</sub>

## What it does

- **Drum recordings.** Add a recording of drums alone, for example from a drum module. It is not split: the notes are written straight away.
- **Video with notes.** Exports the drum notes as an MP4 strip with a cursor that follows the recording, to lay over a clip in a video editor: 4 bars for 16:9 (3840 × 520) or 2 bars for 9:16 (2160 × 616). It has the sound of the recording, so it can be lined up by ear.
- **Stems.** Splits a song into drums, bass, vocals, piano, acoustic and electric guitar, wind, pitched percussion, keys, sitar, sound effects and strings. Mute, solo, volume and pan for each.
- **Sheet music.** Writes the notes of a stem, drums included, and lets you correct them on the staff: drag, add, delete, change lengths and rests, add flams, rolls, slurs, slides and more.
- **Rules.** Drum rules hide what a drummer could not play; you set which drums never sound together, how many hits the hands can make at once, and which drums a recording does not have. You can add rules of your own for each song and stem, preview the result, and go back to earlier versions.
- **Practice.** The sheet follows the music. Slow the song down and loop the bars you are learning.
- **Metronome.** Follows the beat found in the song. Tempo, meter and the first beat can be corrected.
- **Export.** Mix (with or without the metronome), stems, metronome, PDF, MIDI and MusicXML.

| Stems | Practice |
|---|---|
| ![Stems](webui/docs/stems.png) | ![Practice](webui/docs/practice.png) |

## Limits

- Tested only on one Mac: Apple M1 Pro, 16 GB, in Chrome.
- Separation is slow there: about 34 seconds for each window. A 30-second clip has 10 windows and takes about 6 minutes; a song of three and a half minutes takes about 40 minutes at the default overlap, longer at a higher one.
- The mode for drum recordings and the video export were tried on that Mac with two songs played on a Yamaha module. Drums are recognised by a net trained on single strokes of that kit; neither song was used for the training. Compared with the written parts, it found 733 of 795 and 305 of 339 notes, and 89 and 31 were wrong. Other kits go through the general drum model, so expect less from them.
- The notes are a draft. The models miss notes, add wrong ones and mix up drums; expect to correct them. Drum notes are experimental. Flams are not detected, only added by hand.
- One user on one computer. There are no accounts, and the server listens only on `127.0.0.1`.
- Use songs that you have the right to process.

## How it works

```mermaid
flowchart LR
  song[Song file] --> sep[DeFormer<br>12 stems]
  song --> beats[Beat This!<br>beats and downbeats]
  sep --> notes[Dettato<br>notes of a stem]
  notes --> rules[Rules and your edits]
  beats --> grid[Bars and rhythm]
  rules --> sheet[Verovio<br>sheet music]
  grid --> sheet
  sheet --> practice[Practice]
  sheet --> files[PDF, MIDI, MusicXML]
  sep --> practice
  sep --> audio[Mix and stems]
```

`webui/server.py` (FastAPI) runs the separation and keeps the files. Beats and notes come from a second process with its own Python environment. The interface (React, TypeScript) draws the sheet, applies the rules and plays the sound in the browser. More in [webui/README.md](webui/README.md).

## Set up

You need macOS on Apple silicon, Python 3.10 and 3.12, git, and about 3 GB of free disk space. Node.js 22 is needed only to change the interface.

**1. The app and the separation model** (176 MB)

```bash
git clone <this repository> stemroom
cd stemroom
python3.10 -m venv .venv
.venv/bin/python -m pip install -e . fastapi uvicorn python-multipart imageio-ffmpeg
curl -L --create-dirs -o checkpoints/deformer_s.pt https://huggingface.co/facebook/DeFormer/resolve/main/deformer_s.pt
```

`imageio-ffmpeg` brings FFmpeg for the video export; one that is already installed is used first. For recordings of drums alone you can leave out the last command, the separation model.

**2. Beats and notes** (about 185 MB of weights). Without this step, splitting and playback still work.

```bash
mkdir notes-trial
cd notes-trial
git clone https://github.com/kobimusic/dettato
git -C dettato checkout 097b0bd3061ff367e36d4f9a1b9970aa0a62ae1a
git clone https://github.com/CPJKU/beat_this
git -C beat_this checkout b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c
python3.12 -m venv .venv
.venv/bin/python -m pip install ./dettato einops rotary-embedding-torch soxr soundfile torchaudio tqdm
for m in dettato dettato-evidence dettato-grouper dettato-drums; do
  .venv/bin/hf download kobimusic/$m --local-dir weights/$m
done
curl -L -o weights/beat_this-final0.ckpt https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt
cd ..
```

**3. Start**

```bash
NOTES_HOME="$PWD/notes-trial" .venv/bin/python webui/server.py
```

Or put an icon on the desktop once: `webui/make_mac_app.sh`. A double click on it starts the program on port 7861 and opens it in the browser; quitting Stemroom in the Dock stops it. If you move this folder, make the icon again.

Open <http://localhost:7860> and add a song. Songs, stems and notes stay in `data/webui/` on your computer.

The interface is in Russian; the link at the bottom right switches it to English.

## Tests

```bash
.venv/bin/python -m pip install pytest httpx
.venv/bin/python -m pytest webui
cd webui/frontend && npm ci && npm test
```

## Licences and credits

This repository is a fork of [facebookresearch/DeFormer](https://github.com/facebookresearch/DeFormer) and stays under its licence, [CC BY-NC 4.0](LICENSE): **non-commercial use only**. The same applies to the DeFormer weights.

**Changes to the original:** the folder `webui/` and this README were added, the original README was moved to [README-DeFormer.md](README-DeFormer.md) without changes, and lines were added to `.gitignore`. The DeFormer code itself is unchanged; `webui/lean.py` replaces parts of the model's computation while the app runs, to save memory.

| Used here | For | Licence |
|---|---|---|
| [DeFormer](https://github.com/facebookresearch/DeFormer), Meta | separating stems | CC BY-NC 4.0 |
| [Dettato](https://github.com/kobimusic/dettato) | notes | Apache-2.0 |
| [Beat This!](https://github.com/CPJKU/beat_this) | beats | MIT |
| [Verovio](https://www.verovio.org) 6.5.0 | drawing sheet music | LGPL-3.0 |
| [FFmpeg](https://ffmpeg.org) | making the video | LGPL or GPL, depending on the build |
| [Onest](https://github.com/googlefonts/onest) | font | OFL-1.1 |

Dettato, Beat This! and the weights are downloaded by you and are not part of this repository.
