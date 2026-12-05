"""Switch Live Tutor (Phase H6): read Pokémon Champions from a capture card, record games, and
(practice / casual play only, behind an explicit opt-in) show advice in an overlay.

capture.py   capture devices, HEVC recordings, single frames (ffmpeg + AVFoundation)
ocr.py       on-device text recognition (Apple Vision, `ocr.swift`)
frames.py    what a frame shows (move select, battle text, result, …) from its text
tracker.py   battle state (actives, shown moves, HP, field) and the turn-by-turn log
advice.py    the opposing Pokémon's usual sets and the speed order, from the meta data
live.py      frame stream (card / recording / .jsonl) → tracker → overlay page, opt-in gated
"""
