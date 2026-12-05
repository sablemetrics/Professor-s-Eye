"""Self-check for reading team preview (no footage needed): rows settled by the battle, the preview bookmark,
badge colours, the gender rule for forms.

Run:  sim/.venv/bin/python -m sim.tutor.test_preview
"""
import numpy as np

from .preview import BADGES_X, ROW_PITCH, ROW_TOP, TYPES, badge_types
from .tracker import Tracker

# Their rows read from icons; the battle settles the rows whose Pokémon came out.
t = Tracker()
options = [[["Wyrdeer", "Wyrdeer"], ["Indeedee-F", "Indeedee"]], [["Castform", "Castform"], ["Maushold", "Maushold"]],
           [["Kommo-o", "Kommo-o"]]]
t.feed({"kind": "team_preview", "t": 3.0, "fields": {"foe_options": options, "foe": ["Wyrdeer", "Castform", "Kommo-o"]}})
t.sides["foe"]["seen"]["Indeedee"] = {"moves": [], "hp": None, "mega": False}
snap = t.snapshot()
assert snap["preview"]["foe"] == ["Indeedee-F", "Castform", "Kommo-o"], snap["preview"]
assert snap["preview_t"] == 3.0, snap["preview_t"]

# Badge colours as the game draws them (Fighting is lighter than the standard palette), a lone type on the right.
im = np.zeros((1080, 1920, 3), np.uint8)
im[:, :] = (88, 0, 40)  # the red panel
def badge(row: int, slot: int, hex_: str) -> None:
    top = int(ROW_TOP + ROW_PITCH * row)
    im[top + 14:top + 56, BADGES_X[slot] + 2:BADGES_X[slot] + 44] = [int(hex_[i:i + 2], 16) for i in (0, 2, 4)]
badge(0, 0, "5c5cc5")
badge(0, 1, TYPES["fighting"])
badge(1, 1, TYPES["fire"])
types = badge_types(im)
assert types[0] == ["dragon", "fighting"] and types[1] == ["fire"] and types[2] == [], types
print("team preview self-check OK")

# After You moves its target next, whatever its Speed: no Speed clue from the order after it.
from .tracker import speed_clues
turn = {"turn": 1, "events": [
    {"type": "move_used", "foe": True, "actor": "Slurpuff", "move": "After You"},
    {"type": "move_used", "foe": True, "actor": "Indeedee", "move": "Psychic"},
    {"type": "move_used", "actor": "Incineroar", "move": "Flare Blitz"}]}
assert [c for c in speed_clues([turn]) if c["how"] == "moves"] == [], speed_clues([turn])
print("order changers self-check OK")
