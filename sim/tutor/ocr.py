"""On-device text recognition of a frame.

Two backends, the same results (lines of text with a confidence and a 0–1 box, origin top-left):

  vision      Apple Vision through the small `ocr.swift` helper (macOS; built on first use with swiftc,
              or shipped prebuilt next to this file in .build/). The default on a Mac.
  tesseract   the `tesseract` command (Windows and Linux; install it from the OS's packages or
              https://github.com/UB-Mannheim/tesseract/wiki). The default everywhere else.

`TUTOR_OCR=vision|tesseract` picks one (checks, or a Mac without Xcode's command-line tools).
Feature prints (team preview icons) are Vision's on a Mac; elsewhere a small colour thumbnail, which
tells far fewer Pokémon apart (the preview reader then leans on the type badges).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple, TypedDict

HERE = Path(__file__).resolve().parent
BIN = HERE / ".build" / "ocr"
TESSERACT_MIN_CONF = 30  # words tesseract is less sure of than this are mostly screen art


class Text(TypedDict):
    text: str
    conf: float
    x: float  # box, 0–1, origin top-left
    y: float
    w: float
    h: float


def backend() -> str:
    want = os.environ.get("TUTOR_OCR", "").strip().lower()
    if want in ("vision", "tesseract"):
        return want
    return "vision" if sys.platform == "darwin" else "tesseract"


def _binary() -> Path:
    src = HERE / "ocr.swift"
    if BIN.exists() and (not src.exists() or BIN.stat().st_mtime >= src.stat().st_mtime):
        return BIN
    if not shutil.which("swiftc"):
        if BIN.exists():
            return BIN
        raise RuntimeError("Reading the screen on a Mac needs Xcode's command-line tools (xcode-select --install), "
                           "or set TUTOR_OCR=tesseract.")
    BIN.parent.mkdir(exist_ok=True)
    subprocess.run(["swiftc", "-O", str(src), "-o", str(BIN)], check=True)
    return BIN


def _tesseract() -> str:
    exe = shutil.which("tesseract") or next(
        (p for p in (r"C:\Program Files\Tesseract-OCR\tesseract.exe", "/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract")
         if Path(p).exists()), None)
    if not exe:
        raise RuntimeError("Reading the screen needs Tesseract OCR: install it (Windows: the UB Mannheim installer; "
                           "Linux: your package manager's tesseract-ocr; macOS: brew install tesseract).")
    return exe


def _text_mask(image: Path, width: int = 1280, white: int = 140) -> bytes:
    """The frame's near-white pixels (the game's text) as black on white, `width` wide (PGM): tesseract
    can't find white text on the busy battle scenes, but reads it once everything else is gone. `white`: how light a
    pixel must be (a pale panel behind the text needs more)."""
    import numpy as np  # the tutor's one dependency, only needed here and in preview / streamer
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(image), "-vf", f"scale={width}:-2",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    im = np.frombuffer(raw, np.uint8).reshape(-1, width, 3).astype(np.int16)
    lo, hi = im.min(axis=2), im.max(axis=2)
    text = (lo > white) & (hi - lo < 60)  # 140: tuned on 81 recorded frames against Vision
    return f"P5 {width} {im.shape[0]} 255\n".encode() + np.where(text, 0, 255).astype(np.uint8).tobytes()


def _read_tesseract(image: Path, white: int = 140) -> List[Text]:
    """tesseract's words grouped back into its lines (sparse text: game screens are scattered panels)."""
    out = subprocess.run([_tesseract(), "stdin", "stdout", "--psm", "11", "tsv"], input=_text_mask(image, white=white),
                         capture_output=True, check=True).stdout.decode("utf-8", "replace")
    rows = [r.split("\t") for r in out.splitlines()]
    if not rows:
        return []
    col = {k: i for i, k in enumerate(rows[0])}
    page_w = page_h = 1.0
    lines: Dict[Tuple[str, str, str], List[List[str]]] = {}
    for r in rows[1:]:
        if len(r) < len(col):
            continue
        if r[col["level"]] == "1":
            page_w, page_h = float(r[col["width"]]) or 1.0, float(r[col["height"]]) or 1.0
        text = r[col["text"]].strip()
        if r[col["level"]] != "5" or not text or float(r[col["conf"]]) < TESSERACT_MIN_CONF:
            continue
        lines.setdefault((r[col["block_num"]], r[col["par_num"]], r[col["line_num"]]), []).append(r)
    found: List[Text] = []
    for words in lines.values():
        num = lambda r, k: float(r[col[k]])
        x0 = min(num(r, "left") for r in words)
        y0 = min(num(r, "top") for r in words)
        x1 = max(num(r, "left") + num(r, "width") for r in words)
        y1 = max(num(r, "top") + num(r, "height") for r in words)
        found.append({"text": " ".join(r[col["text"]].strip() for r in words),
                      "conf": round(sum(num(r, "conf") for r in words) / len(words) / 100, 3),
                      "x": x0 / page_w, "y": y0 / page_h, "w": (x1 - x0) / page_w, "h": (y1 - y0) / page_h})
    return found


def digits(cells: List[np.ndarray]) -> List[Optional[str]]:
    """Tesseract only: the number in each cell (small text masks, black on white, all the same size), read in one
    call as a stack, digits only. Each number goes to the cell its height falls in (None: nothing read there)."""
    import numpy as np
    h = cells[0].shape[0]
    sheet = np.vstack(cells).astype(np.uint8)
    out = subprocess.run([_tesseract(), "stdin", "stdout", "--psm", "6", "-c", "tessedit_char_whitelist=0123456789", "tsv"],
                         input=f"P5 {sheet.shape[1]} {sheet.shape[0]} 255\n".encode() + sheet.tobytes(),
                         capture_output=True, check=True).stdout.decode("utf-8", "replace")
    found: List[Optional[str]] = [None] * len(cells)
    rows = [r.split("\t") for r in out.splitlines()]
    col = {k: i for i, k in enumerate(rows[0])} if rows else {}
    for r in rows[1:]:
        if len(r) == len(col) and r[col["level"]] == "5" and r[col["text"]].strip().isdigit():
            i = (int(r[col["top"]]) + int(r[col["height"]]) // 2) // h
            if 0 <= i < len(cells):
                found[i] = (found[i] or "") + r[col["text"]].strip()
    return found


def read(image: Path, white: int = 140) -> List[Text]:
    """Every text line in the image with its confidence and box, top to bottom. `white` (Tesseract): see _text_mask."""
    if backend() == "tesseract":
        found = _read_tesseract(image, white)
    else:
        found = json.loads(subprocess.run([str(_binary()), "ocr", str(image)], capture_output=True, text=True, check=True).stdout)
    return sorted(found, key=lambda t: (round(t["y"], 2), t["x"]))


def render(path: Path, *lines: str) -> Path:
    """A test frame with these lines (self-checks without footage; the Vision helper draws it)."""
    subprocess.run([str(_binary()), "render", str(path), *lines], check=True)
    return path


def _thumbprint(image: Path, size: int = 12) -> List[float]:
    """A size×size colour thumbnail, centred and scaled to unit length (the non-Mac feature print)."""
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(image), "-vf", f"scale={size}:{size}",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    v = [b / 255 for b in raw]
    mean = sum(v) / len(v) if v else 0.0
    v = [x - mean for x in v]
    norm = sum(x * x for x in v) ** 0.5 or 1.0
    return [x / norm for x in v]


def feature_prints(images: List[Path]) -> List[List[float]]:
    """A feature print per image (similar-looking images are close in Euclidean distance)."""
    if backend() == "tesseract":
        return [_thumbprint(p) for p in images]
    out = subprocess.run([str(_binary()), "print", *map(str, images)], capture_output=True, text=True, check=True).stdout
    return json.loads(out)
