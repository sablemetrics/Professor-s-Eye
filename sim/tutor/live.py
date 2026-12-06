"""Live Tutor overlay (practice and casual play only, never ranked or official play): reads a stream
of frames (the capture card, a recording, or a synthetic .jsonl of text lines), tracks the battle,
and serves an always-updating page on 127.0.0.1 to keep in a window next to OBS.

Runs only with an explicit "practice / casual only" opt-in (``require_opt_in``); the page says so
on every screen.

ponytail: a browser page polling /state twice a second (the sim venv's Python has no Tk, and a page
needs no extra dependency). With ``team_id`` (your team in Sablemetrics), BillBot's own pick for your
actives is shown too (advice.BillBotAdvisor), recomputed when the position changes. Frames are sampled at ``FPS`` and OCR'd one at a time; a slow OCR just
skips frames.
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
OPT_IN_TEXT = ("The Live Tutor's advice is for practice and casual play only, never for ranked or official "
               "play. Re-run with --practice-only to confirm.")


def _key(name: str) -> str:
    return "".join(c for c in name.lower() if c.isalnum())


def require_opt_in(practice_only: bool) -> None:
    if not practice_only:
        raise SystemExit(OPT_IN_TEXT)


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
    texts = read(image)
    if is_box(texts):  # the Box screen: a team to import (box.py), not a battle
        return {"kind": "box", "box": read_box(texts, frame_rgb(image)), "t": t}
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


PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Live Tutor</title>
<style>
:root{--bg:#fff;--fg:#1b1b1f;--muted:#6b6b76;--line:#e3e3ea;--warn:#8a5a00;--warnbg:#fff4d6}
@media (prefers-color-scheme:dark){:root{--bg:#141418;--fg:#ececf1;--muted:#9a9aa6;--line:#2c2c34;--warn:#ffd27a;--warnbg:#3a2e10}}
body{margin:0;padding:12px 16px;background:var(--bg);color:var(--fg);font:14px/1.4 -apple-system,system-ui,sans-serif}
.banner{background:var(--warnbg);color:var(--warn);padding:6px 10px;border-radius:6px;font-weight:600;margin-bottom:10px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:14px 0 4px}
.card{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:6px 0}
.muted{color:var(--muted)} ol{margin:4px 0;padding-left:20px} pre{white-space:pre-wrap;margin:0;font:12px ui-monospace,monospace}
</style>
<div class=banner>Practice / casual only: never use this in ranked or official play.</div>
<div id=app class=muted>Waiting for the game…</div>
<script>
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const pct=x=>Math.round(x*100)+'%';
async function tick(){
  try{
    const s=await (await fetch('/state')).json(), a=s.advice||{}, f=s.state.field;
    const field=[f.weather,f.terrain&&f.terrain+' terrain',f.trick_room&&'Trick Room ('+f.trick_room+')',
      f.tailwind.you&&'your Tailwind',f.tailwind.foe&&'their Tailwind'].filter(Boolean).join(' · ')||'none';
    let h=`<div>Turn ${s.state.turn}${s.state.result?' · '+esc(s.state.result):''} · Field: ${esc(field)}</div>`;
    if(s.state.prompt) h+=`<div class=card>What will <b>${esc(s.state.prompt.actor)}</b> do? <span class=muted>${s.state.prompt.options.map(esc).join(' · ')}</span></div>`;
    if(s.billbot) h+='<h2>BillBot would</h2>'+s.billbot.slots.map(x=>`<div class=card><b>${esc(x.pokemon)}</b>: ${esc(x.chosen)}
      <div class=muted>Its policy's ranking: ${x.options.map(o=>esc(o.move)+' '+pct(o.p)).join(' · ')}</div></div>`).join('');
    h+='<h2>Their Pokémon</h2>'+((a.foes||[]).map(m=>`<div class=card><b>${esc(m.name)}</b>${m.hp!=null?' · '+esc(m.hp)+'%':''}
      <div>Shown: ${m.shown.map(esc).join(', ')||'<span class=muted>nothing yet</span>'}</div>
      ${m.likely?`<div class=muted>Usually: ${m.likely.move.map(x=>esc(x.name)+' '+pct(x.share)).join(', ')}<br>
      Item: ${m.likely.item.map(x=>esc(x.name)+' '+pct(x.share)).join(', ')} · Ability: ${m.likely.ability.map(x=>esc(x.name)+' '+pct(x.share)).join(', ')}</div>`:''}</div>`).join('')||'<div class=muted>none seen</div>');
    h+='<h2>Speed order (base Speed)</h2><ol>'+(a.speed_order||[]).map(x=>`<li>${x.side==='foe'?'Their ':'Your '}${esc(x.name)} <span class=muted>${x.base}</span></li>`).join('')+'</ol>';
    (a.notes||[]).forEach(n=>h+=`<div class=muted>${esc(n)}</div>`);
    h+='<h2>Turn log</h2><pre>'+esc(s.log)+'</pre>';
    document.getElementById('app').innerHTML=h;
  }catch(e){}
  setTimeout(tick,500);
}
tick();
</script>"""


def serve(get_state: Callable[[], Dict], port: int, set_preview: Optional[Callable[[list], None]] = None,
          page: str = PAGE) -> ThreadingHTTPServer:
    """The overlay page on 127.0.0.1:port (in a background thread); POST /preview {"foe": [six names]}
    sets their team preview by hand."""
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
    tracker = Tracker()
    lock = threading.Lock()
    # The Box screen: the team being read as the player scrolls (box.py), re-read on every edit.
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
            if frame.get("kind") == "box":
                read = frame["box"]
                team = box["team"]
                # Another team opened: start it afresh.
                if team is None or (read.get("team") and team.team and _similar(read["team"], team.team) < 0.7):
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


def run(source: Optional[str], *, practice_only: bool, format_id: Optional[int], port: int,
        device: str = capture.DEFAULT_DEVICE, delay: float = 0.0, team_id: Optional[int] = None) -> Tracker:
    """Track the stream and serve the overlay until the stream ends (or Ctrl+C)."""
    require_opt_in(practice_only)
    from .. import db
    from .advice import BillBotAdvisor, advise
    from .tracker import turn_log
    tracker = Tracker()
    conn = db.connect()
    fid = format_id or int(conn.execute("SELECT max(id) FROM formats").fetchone()[0])
    advisor = BillBotAdvisor(db.load_team_any(conn, team_id), fid) if team_id else None
    lock = threading.Lock()
    cache: Dict[str, object] = {}

    def state() -> Dict:
        with lock:
            snap = json.loads(json.dumps(tracker.snapshot(), default=list))
            key = json.dumps([snap["sides"], snap["field"], snap["turn"], snap["preview"]])
            # sqlite connections stay on their thread: a fresh read-only one per request
            c = db.connect()
            try:
                if cache.get("key") != key:  # BillBot thinks once per new position (~70 ms)
                    cache.update(key=key, billbot=advisor.advise(c, snap) if advisor else None)
                return {"state": snap, "advice": advise(c, fid, snap), "billbot": cache["billbot"],
                        "log": turn_log(snap["log"])}
            finally:
                c.close()

    names = {_key(r["name"]): r["name"] for r in conn.execute("SELECT DISTINCT name FROM pokemon")}

    def set_preview(foe: list) -> None:
        with lock:
            tracker.set_preview([names.get(_key(n), n) for n in foe])

    server = serve(state, port, set_preview)
    print(f"Live Tutor (practice / casual only): open http://127.0.0.1:{port}/ next to the game")
    try:
        for frame in frames_from(source, device):
            if frame["kind"] == "team_preview":  # your six: the names on the left (theirs: preview.py's icons)
                f = frame["fields"]
                f["you"] = [names[_key(x)] for x in f.get("left", []) if _key(x) in names]
            with lock:
                tracker.feed(frame)
            if delay:
                time.sleep(delay)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        conn.close()
    return tracker
