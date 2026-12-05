"""Self-check of the screen reader + tracker on a recorded Pokémon Champions ranked Doubles match
(fixtures/ranked-doubles-2026-11-04.jsonl: the OCR of its team preview, leads and first turns, and its
ending, one frame a second; trainer names replaced by "Me" / "Rival").

Run:  sim/.venv/bin/python -m sim.tutor.test_match
"""
import json
from pathlib import Path

import numpy as np

from .frames import classify
from .preview import BADGES_X, ROW_PITCH, ROW_TOP, TYPES, badge_types
from .tracker import Tracker

t = Tracker()
phases = []
for line in (Path(__file__).parent / "fixtures" / "ranked-doubles-2026-11-04.jsonl").read_text().splitlines():
    r = json.loads(line)
    before = (t.phase, t.done)
    t.feed({**classify(r["texts"]), "t": float(r["t"])})
    if (t.phase, t.done) != before:
        phases.append((r["t"], t.phase, t.done))
        if t.phase == "battle" and len(phases) == 2:  # the leads are out: check the start of the match
            assert t.preview["you"] == ["Arcanine", "Gholdengo", "Incineroar", "Rillaboom", "Raichu", "Staraptor"], t.preview
            assert (t.opponent, t.trainer) == ("Rival", "Me")
    if r["t"] == 131:  # during turn 2
        leads = [(e["type"], e.get("actor"), bool(e.get("foe"))) for e in t.log[0]["events"] if e["type"] == "switch_in"]
        assert leads == [("switch_in", "Pelipper", True), ("switch_in", "Sceptile", True),
                         ("switch_in", "Staraptor", False), ("switch_in", "Incineroar", False)], leads  # each once
        assert t.field["weather"] == "rain"
        assert t.field["weather_by"] == {"actor": "Pelipper", "foe": True, "how": "Drizzle"}, t.field["weather_by"]
        moves = {(e.get("actor"), e.get("move")) for x in t.log[1:] for e in x["events"] if e["type"] == "move_used"}
        assert {("Pelipper", "Protect"), ("Incineroar", "Fake Out"), ("Staraptor", "Tailwind")} <= moves, moves
        assert [x["turn"] for x in t.log] == [0, 1, 2], [x["turn"] for x in t.log]  # turn 2 is under way
        assert t.sides["foe"]["active"] == ["Incineroar", "Pelipper"] and t.sides["you"]["active"] == ["Staraptor", "Incineroar"]
        assert t.sides["foe"]["seen"]["Incineroar"]["hp"] == 100.0
        assert any(e["type"] == "mega" and e["actor"] == "Staraptor" for e in t.log[1]["events"])
        assert not any("Scepti" == e.get("actor") for x in t.log for e in x["events"])  # half-typed lines ignored
        # Intimidate names who it hit; the entry abilities' order gives Speed (Staraptor fired first).
        intim = [(e["actor"], [(x["actor"], x["foe"]) for x in e.get("targets", [])]) for x in t.log for e in x["events"]
                 if e["type"] == "ability" and e["ability"] == "Intimidate" and e.get("targets")]
        assert ("Incineroar", [("Pelipper", True), ("Sceptile", True)]) in intim, intim
        assert ("Incineroar", [("Staraptor", False), ("Incineroar", False)]) in intim, intim  # theirs, in turn 1
        clues = t.snapshot()["speed"]
        assert clues[0] == {"turn": 0, "how": "entry abilities", "order": [
            {"actor": "Staraptor", "foe": False, "what": "Intimidate"}, {"actor": "Pelipper", "foe": True, "what": "Drizzle"},
            {"actor": "Incineroar", "foe": False, "what": "Intimidate"}]}, clues
# The match: team preview at 0:00, battle from 0:38, "You defeated Rival!" at 8:26, and done (stop
# recording) at the fade to black after the WON / LOST screen, 8:34.
assert phases[0] == (0, "preview", False) and phases[1][1:] == ("battle", False), phases
assert (506, "ended", False) in phases and (514, "ended", True) in phases, phases
assert t.result == "won"

# Team preview type badges (standard palette): a synthetic frame with Bug / Poison, a single Grass, …
im = np.zeros((1080, 1920, 3), np.uint8) + np.array([110, 10, 50], np.uint8)  # the magenta panel
rgb = lambda h: [int(h[i:i + 2], 16) for i in (0, 2, 4)]
want = [["bug", "poison"], ["grass"], ["water", "flying"], ["fire", "dark"], ["grass"], ["steel", "dragon"]]
for i, types in enumerate(want):
    top = int(ROW_TOP + ROW_PITCH * i)
    for x0, ty in zip(BADGES_X[-len(types):], types):  # a single type sits in the right slot
        im[top + 12:top + 58, x0:x0 + 46] = rgb(TYPES[ty])
        im[top + 30:top + 36, x0 + 18:x0 + 26] = 255  # its white symbol
assert badge_types(im) == want, badge_types(im)

# A faint and its replacement (fixtures/faint-replacement-2026-11-04.jsonl, from a lost match, 2 frames a
# second): the party screen, a "Communicating..." frame that shows "Battle Info" / "MOVE TIME" with the
# fainted Raichu at 0 HP, then the real command screen. Only that one starts a turn; the replacement and
# its Intimidate stay in the turn they happened in, and "Wood Hammen" re-read as "Wood Hammer" counts once.
t = Tracker()
for line in (Path(__file__).parent / "fixtures" / "faint-replacement-2026-11-04.jsonl").read_text().splitlines():
    r = json.loads(line)
    t.feed({**classify(r["texts"]), "t": float(r["t"])})
assert [x.get("t") for x in t.log] == [395.0, 418.5], [(x["turn"], x.get("t")) for x in t.log]
first = [(e["type"], e.get("actor")) for e in t.log[0]["events"] if e["type"] not in ("hp", "healed")]
assert first[:3] == [("fainted", "Raichu"), ("switch_in", "Incineroar"), ("ability", "Incineroar")], first
moves = [(e["actor"], e["move"]) for e in t.log[1]["events"] if e["type"] == "move_used"]
assert moves == [("Incineroar", "Fake Out"), ("Raichu", "Focus Blast"), ("Rillaboom", "Wood Hammer")], moves
for misread in ("Communicating...", "Çommunicating...", "Fake Cutimunicating."):  # as OCR'd from the recordings
    assert classify([{"text": misread, "conf": 1, "x": 0.4, "y": 0.5, "w": 0.2, "h": 0.04},
                     {"text": "MOVE TIME", "conf": 1, "x": 0.8, "y": 0.9, "w": 0.1, "h": 0.03}])["kind"] == "waiting", misread

# Trainer names: a name in a script the English recognizer garbles is dropped, not used to name files.
from .frames import fix_move, plausible_trainer
assert [plausible_trainer(n) for n in ("#3HЯ", "rivalname", "Léa", "x")] == [None, "rivalname", "Léa", None]
assert [fix_move(m) for m in ("Wood Hammen", "Zap Cahnon", "Protect!", "Focus Blastl", "Hail")] == \
    ["Wood Hammer", "Zap Cannon", "Protect", "Focus Blast", "Hail"]
# Titled Pokémon (2026-11-05 match): "Rival sent out Hatterene the Sleepy and Musharna the Sociable!" are
# the same Pokémon as "The opposing Hatterene used Protect!" later.
from .frames import classify_lines
ev = classify_lines(["Rival sent out Hatterene the Sleepy and Musharna the Sociable!"])["events"]
assert [e["actor"] for e in ev] == ["Hatterene", "Musharna"], ev
assert classify_lines(["The opposing Primarina the Great used Moonblast!"])["events"][0]["actor"] == "Primarina"
# HP (fixtures/hp-2026-11-05.jsonl, a won match, 2 frames a second): the HP boxes that pop up during battle
# text become one "hp" event per change (the animation's in-between values merged), next to the text
# that says why: Life Orb ("lost some of its HP"), recoil, Grassy Terrain / Sitrus Berry ("had its HP
# restored"). A misread name ("Ghaldengo") or "202/202" read as "2021202" still finds its Pokémon.
t = Tracker()
for line in (Path(__file__).parent / "fixtures" / "hp-2026-11-05.jsonl").read_text().splitlines():
    r = json.loads(line)
    t.feed({**classify(r["texts"]), "t": float(r["t"])})
hp = lambda turn: [(e["actor"], e["from"], e["hp"]) for e in t.log[turn]["events"] if e["type"] == "hp"]
assert hp(1)[:2] == [("Musharna", 100.0, 53.0), ("Gholdengo", 100.0, 90.3)], hp(1)  # Make It Rain, then Life Orb
kinds = [e["type"] for e in t.log[1]["events"]]
assert kinds.index("hp_lost") == kinds.index("item") + 2 and "recoil" in kinds and kinds.count("healed") == 2, kinds
assert ("Rillaboom", 80.1, 86.1) in hp(1)  # Grassy Terrain at the end of the turn
assert hp(2)[:2] == [("Rillaboom", 86.1, 31.8), ("Gholdengo", 96.6, 73.9)], hp(2)  # Hyper Voice hits both
assert ("Incineroar", 49.0, 73.8) in hp(4), hp(4)  # Sitrus Berry
assert t.log[4]["hp"]["you:Incineroar"] == 100.0 and t.log[4]["hp"]["you:Gholdengo"] == 71.0, t.log[4]["hp"]
assert t.result == "won"
from .frames import _cur_max
assert [_cur_max(x) for x in ("64 /201", "2021202", "159/776", "148/76", "1597176", "173 1176", "1761176", "176m76", "991201")] == \
    [(64, 201), (202, 202), (159, 776), None, (159, 176), (173, 176), (176, 176), None, (99, 201)]
# More of Champions' battle text (2026-11-04 recordings): 4× / ¼× wording, crits, flinch, misses, failures,
# status, terrain ending (which also clears the tracker's field).
one = lambda line: classify_lines([line])["events"]
assert one("It's mostly ineffective on Arcanine.")[0] == {"type": "effective", "how": "mostly ineffective", "actor": "Arcanine"}
assert one("It's extremely effective on the opposing Arcanine!")[0]["how"] == "extremely effective"
assert one("A critical hit on Arcanine!")[0] == {"type": "crit", "actor": "Arcanine"} and one("A critical hit!")[0] == {"type": "crit"}
assert one("The opposing Raichu flinched and couldn't move!")[0] == {"type": "flinch", "foe": True, "actor": "Raichu"}
assert one("But it failed!")[0] == {"type": "failed"}
assert one("Gholdengo avoided the attack!")[0] == {"type": "avoided", "actor": "Gholdengo"}
assert one("The opposing Rillaboom is paralyzed, so it may be unable to move!")[0] == {"type": "status", "foe": True, "actor": "Rillaboom", "status": "paralyzed"}
assert one("Staraptor became confused!")[0] == {"type": "status", "actor": "Staraptor", "status": "confused"}
assert one("The grass disappeared from the battlefield.")[0] == {"type": "terrain_end", "terrain": "grass"}
t = Tracker()
t.feed({**classify_lines(["Grass grew to cover the battlefield!"]), "t": 1.0})
t.feed({**classify_lines(["The grass disappeared from the battlefield."]), "t": 2.0})
assert t.field["terrain"] is None

# The turn-start HP keeps filling in while the command screen is up (a box read a frame later counts).
box = lambda name, x, cur: [{"text": name, "conf": 1, "x": x - 0.05, "y": 0.86, "w": 0.1, "h": 0.02},
                            {"text": f"{cur}/176", "conf": 1, "x": x, "y": 0.92, "w": 0.06, "h": 0.03}]
cmd = [{"text": "FIGHT", "conf": 1, "x": 0.8, "y": 0.8, "w": 0.1, "h": 0.03}]
t = Tracker()
t.feed({**classify_lines(["Go! Gholdengo!"]), "t": 1.0})
t.feed({**classify(cmd), "t": 2.0})
t.feed({**classify(cmd + box("Gholdengo", 0.34, 159)), "t": 2.5})
assert t.log[-1]["hp"].get("you:Gholdengo") == 90.3, t.log[-1]["hp"]
print("live tutor match self-check OK")
