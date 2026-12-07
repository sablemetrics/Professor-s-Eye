"""Reading a stream of frames (the capture card, a recording, a folder of the page's frames, or a synthetic
.jsonl of text lines) for the turn log, and the Match Recorder's detector (``watch``): tracks the match and serves
its state on 127.0.0.1. Records and reads only: nothing here gives advice (the Live Tutor was removed 2026-12).

ponytail: frames are sampled at ``FPS`` and OCR'd one at a time; a slow OCR just skips frames.
"""
from __future__ import annotations

import json
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable, Dict, Iterator, Optional

from . import capture
from .frames import classify, classify_lines
from .ocr import read
from .tracker import Tracker

FPS = 2


def frames_from(source: Optional[str], device: str = capture.DEFAULT_DEVICE) -> Iterator[Dict]:
    """classify() results, each with its time "t": from a .jsonl (one list of text lines, or a classify
    result, per line; t = line × 1/FPS), a folder of frames (the app's Switch screen posts them
    there; t = wall clock), a recording (.mp4 / .mov / .webm; t = seconds into the video), or the
    capture card (source None; t = wall clock)."""
    if source and Path(source).is_dir():
        yield from _frames_in(Path(source))
        return
    if source and source.endswith(".jsonl"):
        for i, line in enumerate(l for l in Path(source).read_text().splitlines() if l.strip()):
            x = json.loads(line)
            yield {**(classify_lines(x) if isinstance(x, list) else x), "t": i / FPS}
        return
    tmp = Path(tempfile.mkdtemp(prefix="tutor-"))
    inp = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", source] if source else capture._base(device, False, 30)
    proc = subprocess.Popen(inp + ["-vf", f"fps={FPS}", str(tmp / "f%06d.png")])
    n = 1
    try:
        while True:
            cur, nxt = tmp / f"f{n:06d}.png", tmp / f"f{n + 1:06d}.png"
            if nxt.exists() or (proc.poll() is not None and cur.exists()):  # cur is fully written
                yield _read(cur, (n - 1) / FPS if source else time.time())
                cur.unlink()
                n += 1
            elif proc.poll() is not None:
                return
            else:
                time.sleep(0.05)
    finally:
        proc.terminate()


def video_seconds(path: str) -> Optional[float]:
    """A recording's length in seconds (ffprobe), or None."""
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                             capture_output=True, text=True, timeout=30).stdout.strip()
        return float(out) if out else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def with_progress(frames: Iterator[Dict], path: Optional[str], every: float = 5.0) -> Iterator[Dict]:
    """The frames, printing "progress <seconds read>/<length> s" every ``every`` seconds of video (the app
    reads these lines to show how far it has got)."""
    total = video_seconds(path) if path and not path.endswith(".jsonl") and not Path(path).is_dir() else None
    last = -every
    for f in frames:
        t = float(f.get("t") or 0.0)
        if total and t - last >= every:
            print(f"progress {t:.0f}/{total:.0f} s", flush=True)
            last = t
        yield f
    if total:
        print(f"progress {total:.0f}/{total:.0f} s", flush=True)


def _read(image: Path, t: Optional[float]) -> Dict:
    """classify() one frame image, with its time; at team preview also their six from the icons."""
    from .box import frame_rgb, is_box, read_box
    from .preview import foe_options_cached, your_team_cached
    from .share import TOP_WHITE, is_share, is_stats, read_share
    texts = read(image)
    if is_box(texts):  # the Box screen: a team to import (box.py), not a battle
        return {"kind": "box", "box": read_box(texts, frame_rgb(image)), "t": t}
    if is_share(texts):  # a team summary (Battle Teams, Share Your Battle Teams): a team to import (share.py)
        top = [] if is_stats(texts) else read(image, white=TOP_WHITE)  # the first moves, on the cards' pale band
        return {"kind": "share", "share": read_share(texts, frame_rgb(image), top), "t": t}
    f = {**classify(texts), "t": t}
    if f["kind"] == "team_preview":
        options = foe_options_cached(image, t)
        f["fields"]["foe_options"] = options  # type: ignore[index]
        f["fields"]["foe"] = [row[0][0] for row in options if row]  # type: ignore[index]
        you = your_team_cached(image, texts, t)
        if you:
            f["fields"]["you"] = you  # type: ignore[index]
    return f


def _frames_in(folder: Path, idle: float = 0.05) -> Iterator[Dict]:
    """Frames dropped into ``folder`` (complete files, names sorting in time order), until stopped.
    Only the newest is read: frames that arrived while the last one was being read are dropped, so
    the tutor stays live."""
    while True:
        files = sorted(p for p in folder.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png"))
        if not files:
            time.sleep(idle)
            continue
        for old in files[:-1]:
            old.unlink(missing_ok=True)
        try:
            yield _read(files[-1], files[-1].stat().st_mtime)  # t: when the page sent it
        finally:
            files[-1].unlink(missing_ok=True)


def serve(get_state: Callable[[], Dict], port: int, set_preview: Optional[Callable[[list], None]] = None,
          page: str = "") -> ThreadingHTTPServer:
    """GET /state (and ``page`` at any other path) on 127.0.0.1:port, in a background thread; POST /preview
    {"foe": [six names]} sets their team preview by hand."""
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 4096)) or b"{}")
                foe = body.get("foe")
                ok = self.path == "/preview" and set_preview is not None and isinstance(foe, list) \
                    and len(foe) <= 6 and all(isinstance(x, str) and len(x) <= 40 for x in foe)
            except ValueError:
                ok = False
            if ok:
                set_preview(foe)  # type: ignore[misc]
            self.send_response(204 if ok else 400)
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            body, ctype = (json.dumps(get_state(), default=list).encode(), "application/json") if self.path == "/state" \
                else (page.encode(), "text/html; charset=utf-8")
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def watch(source: Optional[str], *, port: int, device: str = capture.DEFAULT_DEVICE) -> Tracker:
    """The Auto Match Recorder's detector: reads the screen only to tell when a match starts (team
    preview, or the first battle text) and ends (the result), with each turn's time for the
    recording's turn markers. No meta data, no BillBot, no advice; GET /state on 127.0.0.1:port."""
    from .box import BoxTeam, Resolver, _similar
    from .share import ShareTeam
    tracker = Tracker()
    lock = threading.Lock()
    # The Box screen: the team being read as the player scrolls (box.py), re-read on every edit. A team summary
    # (share.py) is imported the same way: whichever was read last is the "box" the page shows and saves.
    box: Dict[str, object] = {"team": None, "snap": None}
    resolver = Resolver()

    def state() -> Dict:
        with lock:
            snap = tracker.snapshot()
            keys = ("phase", "turn", "result", "started_t", "ended_t", "done", "opponent", "trainer", "preview", "log", "sides")
            return json.loads(json.dumps({**{k: snap[k] for k in keys}, "box": box["snap"]}))

    server = serve(state, port, page="<!doctype html><meta charset=utf-8><title>Match Recorder</title>"
                                     "<p>Match Recorder: detecting matches (GET /state).")
    print(f"Match Recorder detector on http://127.0.0.1:{port}/state", flush=True)
    try:
        for frame in frames_from(source, device):
            if frame.get("kind") == "share":
                read = frame["share"]
                team = box["team"]
                if not isinstance(team, ShareTeam) or not team.same(read):
                    team = box["team"] = ShareTeam()
                before = team.version
                team.feed(read)
                if team.version != before:
                    snap = team.snapshot()
                    with lock:
                        box["snap"] = snap
                continue
            if frame.get("kind") == "box":
                read = frame["box"]
                team = box["team"]
                # Another team opened: start it afresh.
                if not isinstance(team, BoxTeam) or (read.get("team") and team.team and _similar(read["team"], team.team) < 0.7):
                    team = box["team"] = BoxTeam()
                before = team.version
                team.feed(read)
                if team.version != before or box["snap"] is None:
                    snap = team.snapshot(resolver)
                    with lock:
                        box["snap"] = snap
                continue
            with lock:
                tracker.feed(frame)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
    return tracker
