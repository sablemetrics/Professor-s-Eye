"""Self-check for the Live Tutor's reading pipeline (render → Vision OCR → classify; no footage needed).

Run:  sim/.venv/bin/python -m sim.tutor.test_tutor
"""
import tempfile
from pathlib import Path

from .frames import classify
from .ocr import read, render

tmp = Path(tempfile.mkdtemp())
f = classify(read(render(tmp / "a.png", "What will Gholdengo do?", "Make It Rain", "Shadow Ball", "Protect", "Nasty Plot")))
assert f["kind"] == "move_select" and f["fields"]["actor"] == "Gholdengo", f
assert f["fields"]["options"] == ["Make It Rain", "Shadow Ball", "Protect", "Nasty Plot"], f
f = classify(read(render(tmp / "b.png", "The opposing Kingambit used Sucker Punch!", "Arcanine fainted!")))
assert f["kind"] == "battle_text", f
assert f["events"] == [{"type": "move_used", "foe": True, "actor": "Kingambit", "move": "Sucker Punch"},
                       {"type": "fainted", "actor": "Arcanine"}], f["events"]
assert classify(read(render(tmp / "c.png", "You won the battle!")))["kind"] == "result"

# Frames posted by the app's Live Tutor screen: only the newest frame in the folder is read.
import shutil
from .live import frames_from
d = tmp / "frames"
d.mkdir()
shutil.copy(tmp / "a.png", d / "000001.png")
shutil.copy(tmp / "c.png", d / "000002.png")
f = next(frames_from(str(d)))
assert f["kind"] == "result" and not (d / "000001.png").exists(), f
print("live tutor reading self-check OK")
