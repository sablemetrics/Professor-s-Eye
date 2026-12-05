"""Streamer Mode fingerprints: what the screens to hide look like, for the app's Switch screen to cover them
the moment they appear (team preview, the command / move / target screens, choosing a Pokémon).

From recorded matches: one frame a second, each labelled by the screen reader (frames.classify, plus the
"Communicating…" / "MOVE TIME" / "Battle Info" text those screens carry) and shrunk to 32×18; k-means
gives SIDE fingerprints of the screens to hide and SIDE of everything else. The page compares each video
frame's 32×18 thumbnail with both: nearer a hidden screen (by BIAS) → hide; far from everything seen
(beyond NOVEL, the 99.5th percentile of the recordings' own distances) → hide too (fail closed).
On the 2026-11-04 match (trained on even seconds, tested on odd): 2 of 87 sensitive frames missed per
frame, both covered by the page's reveal delay; at 10 frames a second no menu frame was visible.

Rebuilt from four matches (2026-11-04). Held out one match at a time: 54 of 790 frames to hide missed
(6.8%; 45 of them right after a safe frame, so briefly visible) and 353 of 1,286 safe frames hidden. A
larger BIAS trades viewing for privacy: 1.3 → 29 missed / 729 hidden, 1.5 → 1 / 946.

ponytail: four matches' arenas and menus; more recordings make it generalise (rebuild with
``sim tutor signatures <recordings…>``; leave out footage that isn't a battle, like the Box, so it stays
hidden as unseen). Upgrade path: masks of the menus' own pixels.
"""
from __future__ import annotations

import base64
import json
import re
import subprocess
import tempfile
from pathlib import Path
from typing import List

import numpy as np

from .frames import classify
from .ocr import read

W, H, SIDE, BIAS = 32, 18, 32, 1.15
OUT = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "streamerSignatures.json"


def sensitive(texts) -> bool:
    kind = classify(texts)["kind"]
    txt = " ".join(t["text"] for t in texts)
    return kind in ("team_preview", "move_select", "party", "waiting") or bool(re.search(r"communicating|move ?ti|battle in", txt, re.I))


def thumbs(video: Path, fps: int = 1) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(video), "-vf", f"fps={fps},scale={W}:{H}:flags=area",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, H * W * 3).astype(np.float32) / 255


def labels(video: Path, n: int) -> np.ndarray:
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(video), "-vf", "fps=1", f"{tmp}/f%05d.png"], check=True)
        files = sorted(Path(tmp).glob("f*.png"))[:n]
        return np.array([sensitive(read(f)) for f in files])


def kmeans(X: np.ndarray, k: int, seed: int = 0, iters: int = 40) -> np.ndarray:
    rng = np.random.default_rng(seed)
    C = X[rng.choice(len(X), min(k, len(X)), replace=False)]
    for _ in range(iters):
        a = np.abs(X[:, None] - C[None]).mean(axis=2).argmin(axis=1)
        C = np.array([X[a == j].mean(axis=0) if (a == j).any() else C[j] for j in range(len(C))])
    return C


def build(videos: List[Path], out: Path = OUT) -> dict:
    X, y = [], []
    for v in videos:
        t = thumbs(v)
        lab = labels(v, len(t))
        X.append(t[:len(lab)])
        y.append(lab)
    Xa, ya = np.concatenate(X), np.concatenate(y)
    hide, show = kmeans(Xa[ya], SIDE), kmeans(Xa[~ya], SIDE)
    near = lambda C: np.abs(Xa[:, None] - C[None]).mean(axis=2).min(axis=1)
    novel = float(np.quantile(np.minimum(near(hide), near(show)), 0.995))
    pack = lambda C: base64.b64encode(np.round(C * 255).astype(np.uint8).tobytes()).decode()
    sig = {"w": W, "h": H, "bias": BIAS, "novel": round(novel, 4), "hide": pack(hide), "show": pack(show),
           "frames": int(len(Xa)), "sensitive": int(ya.sum()),
           "from": [re.sub(r" vs .*", "", v.stem) for v in videos]}  # date / time only: no trainer names
    out.write_text(json.dumps(sig))
    return sig
