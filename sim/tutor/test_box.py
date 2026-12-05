"""Self-check for the Box screen reader (box.py), without footage: OCR lines laid out like the real screen
(positions measured on a recording), synthetic pixels for the nature arrows and item icons.

Run:  sim/.venv/bin/python -m sim.tutor.test_box
"""
import numpy as np

from .box import ARROW_X, SLOT_ICON, BoxTeam, Resolver, _ref_hist, colour_hist, icon_hist, is_box, paste, read_box


def T(text, x, y, w=0.05, h=0.03):
    return {"text": text, "conf": 1.0, "x": x, "y": y, "w": w, "h": h}


def frame(selected, species, types, sp, moves, ability, mega=False, team="Rain Team"):
    left = [T(team, 0.096, 0.140)] + [T(n, 0.05, 0.222 + 0.111 * i) for i, n in enumerate(
        ["Arcanine", "Goldie", "Raichu", "Rillaboom", "Gholdengo", "Staraptor"])]
    rows = [("HP", 0.287), ("* Attack", 0.328), ("Deferise", 0.377), ("Sp. Atk", 0.421), ("Sp.Def", 0.468), ("Speed", 0.512)]
    right = [T(selected, 0.699, 0.121), T(species, 0.673, 0.178)] + [T(t, 0.70 + 0.1 * i, 0.224) for i, t in enumerate(types)]
    for (label, y), v in zip(rows, sp):
        right.append(T(label, 0.69, y))
        if v is not None:
            right.append(T(str(v), 0.948, y + 0.004, 0.016))
    right += [T(m, 0.699, 0.579 + 0.056 * i) for i, m in enumerate(moves)]
    right += [T("Ability", 0.724, 0.811), T(ability, 0.826, 0.814), T("Auto Team Build", 0.083, 0.902)]
    if mega:
        right.append(T("* Mega", 0.67, 0.873))
    return left + right


# One frame: the team name, slots, the selected build (a missing "0" is inferred from the 66-point total).
f = frame("Goldie", "Gholdengo", ["STEEL", "GHOST"], [14, 0, None, 7, 31, 14], ["Make It Rain", "Shadow Ball", "Nasty Plot", "Protect"], "Good as Gold")
assert is_box(f) and not is_box([T("What will Gholdengo do?", 0.1, 0.8)])
b = read_box(f, None)
assert b["team"] == "Rain Team" and b["slots"][1] == "Goldie" and len(b["slots"]) == 6, b
sel = b["selected"]
assert sel["nickname"] == "Goldie" and sel["species"] == "Gholdengo" and sel["types"] == ["STEEL", "GHOST"]
assert sel["sp"] == {"hp": 14, "atk": 0, "def": 0, "spa": 7, "spd": 31, "spe": 14}, sel["sp"]
assert sel["moves"] == ["Make It Rain", "Shadow Ball", "Nasty Plot", "Protect"] and sel["ability"] == "Good as Gold"

# The nature from the arrows: pink beside the stat it raises, blue beside the one it lowers (Modest: SpA up, Atk down).
im = np.full((1080, 1920, 3), 120)
im[int(0.421 * 1080 + 0.015 * 1080) - 6:int(0.421 * 1080 + 0.015 * 1080) + 6, ARROW_X[0] + 10:ARROW_X[0] + 30] = (240, 90, 160)
im[int(0.328 * 1080 + 0.015 * 1080) - 6:int(0.328 * 1080 + 0.015 * 1080) + 6, ARROW_X[0] + 10:ARROW_X[0] + 30] = (110, 170, 245)
assert read_box(f, im)["selected"]["nature"] == "Modest"

# Item icons: a slot's icon colours, skipped while the cursor (bright yellow) covers it.
cx, cy, _ = SLOT_ICON
im[cy - 15:cy + 15, cx - 15:cx + 15] = (220, 40, 120)
assert icon_hist(im, 0) is not None
im[cy - 20:cy, cx - 20:cx] = (240, 230, 40)
assert icon_hist(im, 0) is None

# Frames → the team: each slot's build fills in as it's shown, an edit replaces it, the name is voted on.
team = BoxTeam()
team.feed(read_box(f, im))
team.feed(read_box(frame("Raichu", "Raichu", ["ELECTRIC"], [29, 0, 5, 0, 0, 32], ["Zap Cannon", "Focus Blast", "Feint", "Protect"], "Lightning Rod", mega=True), None))
v = team.version
team.feed(read_box(frame("Raichu", "Raichu", ["ELECTRIC"], [29, 0, 5, 0, 0, 32], ["Zap Cannon", "Focus Blast", "Feint", "Protect"], "Lightning Rod", mega=True), None))
assert team.version == v  # the same frame again changes nothing
team.feed(read_box(frame("Raichu", "Raichu", ["ELECTRIC"], [29, 0, 5, 0, 0, 32], ["Thunderbolt", "Focus Blast", "Feint", "Protect"], "Lightning Rod", mega=True, team="Rain Teamr"), None))
assert team.version == v + 1 and team.team == "Rain Team"  # an edit counts; one misread name doesn't win
snap = team.snapshot(Resolver())
by = {s["name"]: s for s in snap["slots"]}
assert by["Goldie"]["species"] == "Gholdengo" and by["Goldie"]["complete"] and snap["complete"] == 2, snap
assert by["Raichu"]["moves"][0] == "Thunderbolt"
p = snap["paste"]
assert "Goldie (Gholdengo)" in p and "EVs: 14 HP / 7 SpA / 31 SpD / 14 Spe" in p and "Modest Nature" in p, p
assert paste([{"species": None}]) == ""

# Names from the database: the form by its types, and a Mega Stone by its icon's colours when the badge shows.
r = Resolver()
if r._db() is not None:
    assert r.species("Arcanine Hisuian Form", ["FIRE", "ROCK"]) == "Arcanine-Hisui"
    assert r.species("Arcanine", ["FIRE"]) == "Arcanine"
    y, x = _ref_hist("raichunite-y"), _ref_hist("raichunite-x")
    if y is not None and x is not None:
        assert r.item("Raichu", [y.tolist()], True) == "Raichunite Y" and r.item("Raichu", [x.tolist()], True) == "Raichunite X"
    assert colour_hist(np.array([[255, 0, 0]])).argmax() == 0
print("Box screen self-check OK")
