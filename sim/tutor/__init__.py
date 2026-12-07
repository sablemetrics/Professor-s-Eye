"""Professor's Eye's screen reader: read Pokémon Champions from a capture card and record games, for the turn log.
Records and reads only: no advice during a match.

capture.py   capture devices, HEVC recordings, single frames (ffmpeg + AVFoundation)
ocr.py       on-device text recognition (Apple Vision, `ocr.swift`)
frames.py    what a frame shows (move select, battle text, result, …) from its text
tracker.py   battle state (actives, shown moves, HP, field) and the turn-by-turn log
advice.py    BillBot's review of a recording (needs Sablemetrics; hidden in Professor's Eye)
live.py      frame stream (card / recording / folder / .jsonl) → tracker; the Match Recorder's detector (watch)
box.py       a team from the Box screen; share.py: a team summary (Battle Teams, Share Your Battle Teams)
"""
