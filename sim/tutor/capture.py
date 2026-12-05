"""Capture card plumbing through ffmpeg's AVFoundation input (the Hagibis card works with OBS on
this Mac; ffmpeg uses the same system device).

Recordings are HEVC from the Mac's hardware encoder (VideoToolbox) with AAC audio in an .mp4, about
6 Mbit/s at 1080p (~2.7 GB an hour; the card's raw stream is ~1.5 Gbit/s).
"""
from __future__ import annotations

import re
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional

REC_DIR = Path(__file__).resolve().parents[2] / "data" / "recordings"
DEFAULT_DEVICE = "Hagibis"


def devices() -> Dict[str, List[str]]:
    """{"video": [...], "audio": [...]} as AVFoundation lists them (index = position)."""
    out = subprocess.run(["ffmpeg", "-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
                         capture_output=True, text=True).stderr
    found: Dict[str, List[str]] = {"video": [], "audio": []}
    kind = None
    for line in out.splitlines():
        if "video devices" in line:
            kind = "video"
        elif "audio devices" in line:
            kind = "audio"
        elif kind and (m := re.search(r"\] \[(\d+)\] (.+)$", line)):
            found[kind].append(m.group(2).strip())
    return found


def _input(name: str, audio: bool) -> str:
    d = devices()
    if name not in d["video"]:
        raise SystemExit(f"No capture device named {name!r} (found: {', '.join(d['video']) or 'none'})")
    a = str(d["audio"].index(name)) if audio and name in d["audio"] else "none"
    return f"{d['video'].index(name)}:{a}"


def _base(name: str, audio: bool, fps: int) -> List[str]:
    # The card offers uyvy422 / yuyv422 / nv12 / 0rgb / bgr0 (not ffmpeg's default yuv420p).
    return ["ffmpeg", "-hide_banner", "-loglevel", "warning", "-f", "avfoundation", "-pixel_format", "nv12",
            "-framerate", str(fps), "-video_size", "1920x1080", "-i", _input(name, audio)]


def record_command(name: str = DEFAULT_DEVICE, seconds: Optional[int] = None, out: Optional[Path] = None,
                   fps: int = 60) -> List[str]:
    out = out or REC_DIR / f"{datetime.now():%Y-%m-%d %H-%M-%S}.mp4"
    cmd = _base(name, True, fps) + ["-c:v", "hevc_videotoolbox", "-b:v", "6M", "-tag:v", "hvc1",
                                    "-c:a", "aac", "-b:a", "128k"]
    if seconds:
        cmd += ["-t", str(seconds)]
    return cmd + ["-y", str(out)]


def grab(path: Path, name: str = DEFAULT_DEVICE, timeout: int = 20) -> Path:
    """One frame from the card as a PNG. No frame in ``timeout`` s: no HDMI signal (console off or
    asleep) or this app lacks camera permission (System Settings › Privacy & Security › Camera)."""
    try:
        subprocess.run(_base(name, False, 30) + ["-frames:v", "1", "-y", str(path)], timeout=timeout,
                       capture_output=True, check=True)
    except subprocess.TimeoutExpired:
        raise SystemExit(f"No frame from {name} in {timeout} s: is the Switch on and showing a picture, and does "
                         "this terminal / app have camera permission?")
    return path
