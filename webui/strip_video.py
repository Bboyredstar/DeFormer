"""Turns strip pages (pictures of a few bars) into a video: a cursor moves over them in time with the recording."""
import math
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np

SIZES = {"16:9": (3840, 520), "9:16": (2160, 616)}      # the browser draws the pages in these sizes, see frontend/src/lib/strip.ts
CURSOR = (86, 76, 200)                                  # lilac, as in the school's earlier videos
OPACITY = 0.45
CURSOR_WIDTH = 0.0125                                   # of the width of a 16:9 strip


class VideoError(Exception):
    """A message for the user."""


def find_ffmpeg():
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        raise VideoError("FFmpeg is not installed on this computer")


def to_yuv(rgb):
    """BT.709, limited range, as the video is tagged."""
    r, g, b = (c / 255 for c in rgb)
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return 16 + 219 * y, 128 + 224 * (b - y) / 1.8556, 128 + 224 * (r - y) / 1.5748


def read_page(ffmpeg, picture, target, width, height):
    done = subprocess.run([ffmpeg, "-v", "error", "-y", "-i", str(picture), "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-pix_fmt", "yuv420p",
                           "-f", "rawvideo", str(target)], capture_output=True)
    if done.returncode or target.stat().st_size != width * height * 3 // 2:
        raise VideoError("A page of the strip has the wrong size")


def cover(center, width, size):
    """How much of each pixel column the cursor covers, 0 to 1, so that it moves in steps finer than a pixel."""
    left, right = center - width / 2, center + width / 2
    first, last = max(0, math.floor(left)), min(size, math.ceil(right))
    columns = np.arange(first, max(first, last))
    return first, np.clip(np.minimum(columns + 1, right) - np.maximum(columns, left), 0, 1)


def draw(page, center, width, height, cursor, color):
    """One frame: the page, a flat yuv420p array, with the cursor over it."""
    frame = page.copy()
    luma = width * height
    planes = [(frame[:luma].reshape(height, width), 1, color[0]),
              (frame[luma:luma * 5 // 4].reshape(height // 2, width // 2), 2, color[1]),
              (frame[luma * 5 // 4:].reshape(height // 2, width // 2), 2, color[2])]
    for plane, step, value in planes:
        first, part = cover(center / step, cursor / step, plane.shape[1])
        if len(part):
            area = plane[:, first:first + len(part)]
            area[:] = np.rint(area + (value - area) * (part * OPACITY)).astype(np.uint8)
    return frame


def make_video(pictures, plan, sound, duration, shape, fps, target):
    """pictures: one file for each page. plan: for each page its start in seconds and the cursor's stops, [second, x]."""
    ffmpeg = find_ffmpeg()
    width, height = SIZES[shape]
    cursor, color = CURSOR_WIDTH * SIZES["16:9"][0], to_yuv(CURSOR)
    starts = [page["start"] for page in plan]
    with tempfile.TemporaryDirectory() as tmp:
        raw = [Path(tmp) / f"{i}.yuv" for i in range(len(pictures))]
        for picture, out in zip(pictures, raw):
            read_page(ffmpeg, picture, out, width, height)
        command = [ffmpeg, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", f"{width}x{height}", "-r", str(fps), "-i", "-",
                   "-i", str(sound), "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-g", str(fps),
                   "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                   "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-movflags", "+faststart", str(target)]
        with open(Path(tmp) / "log", "w+b") as log:
            encoder = subprocess.Popen(command, stdin=subprocess.PIPE, stderr=log)
            try:
                number, page = -1, None
                for i in range(math.ceil(duration * fps)):
                    now = (i + 0.5) / fps        # the middle of the time the frame is on the screen
                    wanted = max(0, int(np.searchsorted(starts, now, side="right")) - 1)
                    if wanted != number:
                        number, page = wanted, np.fromfile(raw[wanted], np.uint8)
                        times, places = np.array(plan[number]["stops"], float).T
                    encoder.stdin.write(draw(page, float(np.interp(now, times, places)), width, height, cursor, color))
                encoder.stdin.close()
            except BrokenPipeError:
                pass                             # the encoder stopped; its exit code says so
            except BaseException:
                encoder.kill()
                raise
            finally:
                encoder.wait()
            if encoder.returncode:
                log.seek(0)
                print(log.read().decode(errors="replace")[-2000:], flush=True)
                raise VideoError("The video could not be encoded")
