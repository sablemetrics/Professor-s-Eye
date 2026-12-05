"""Professor's Eye's screen reader command line: `python -m sim tutor <action>`.

The same `tutor` command as Sablemetrics' sidecar (server/src/routes/tutor.ts runs it the same way), with
only what recording needs: no BillBot, so `live` (the Live Tutor's advice) isn't here, and `log --team`
(BillBot's review) is done by Sablemetrics when Professor's Eye finds it (server/src/sablemetrics.ts).

  devices          the capture devices ffmpeg sees
  read <image>     what a frame shows (screen kind, battle text events)
  log <video>      the turn-by-turn log of a recording (saved next to it as .log.json)
  watch <folder>   the match detector for auto recording (reads frames the app posts there)
  signatures <video>...  Streamer Mode's fingerprints of the screens to hide
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def cmd_tutor(args: argparse.Namespace) -> int:
    from .tutor import capture, frames, ocr
    if args.action == "devices":
        print(json.dumps(capture.devices(), indent=1))
    elif args.action == "read":
        if not args.path:
            print("read needs an image path")
            return 2
        print(json.dumps(frames.classify(ocr.read(Path(args.path))), indent=1, ensure_ascii=False))
    elif args.action == "log":
        from .tutor.live import frames_from, with_progress
        from .tutor.tracker import Tracker, turn_log
        if not args.path:
            print("log needs a recording (.mp4 / .mov / .webm) or a .jsonl stream")
            return 2
        t = Tracker()
        for f in with_progress(frames_from(args.path), args.path):
            t.feed(f)
        out = Path(args.path).with_suffix(".log.json")
        print(turn_log(t.log) or "No battle text found.")
        if args.team:
            print("\n(BillBot's review needs Sablemetrics: open Professor's Eye with Sablemetrics on this computer.)")
        out.write_text(json.dumps(t.snapshot(), indent=1, ensure_ascii=False, default=list))
        print(f"\n(saved {out})")
    elif args.action == "signatures":
        from .tutor.streamer import build
        videos = [Path(p) for p in [args.path, *(args.more or [])] if p]
        if not videos:
            print("signatures needs one or more recordings")
            return 2
        sig = build(videos)
        print(f"{sig['frames']} frames ({sig['sensitive']} to hide) → web/src/lib/streamerSignatures.json")
    elif args.action == "watch":
        from .tutor.live import watch
        watch(args.path, port=args.port, device=args.device)
    else:  # live
        print("The Live Tutor (BillBot's advice) is part of Sablemetrics, not Professor's Eye.")
        return 2
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="sim", description="Professor's Eye's screen reader")
    sub = p.add_subparsers(dest="cmd", required=True)
    sp = sub.add_parser("tutor", help="read the Switch screen: devices, read a frame, turn log, match detector")
    sp.add_argument("action", choices=["devices", "read", "log", "watch", "signatures", "live"])
    sp.add_argument("path", nargs="?", default=None)
    sp.add_argument("--more", nargs="*", default=None, help="signatures: more recordings to learn from")
    sp.add_argument("--team", type=int, default=None, help="log: your team in Sablemetrics (BillBot's review, done by Sablemetrics)")
    sp.add_argument("--format", type=int, default=None)
    sp.add_argument("--port", type=int, default=8795, help="watch: the detector's port on 127.0.0.1")
    sp.add_argument("--device", default="Hagibis")
    sp.add_argument("--practice-only", action="store_true")
    sp.set_defaults(fn=cmd_tutor)
    args = p.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
