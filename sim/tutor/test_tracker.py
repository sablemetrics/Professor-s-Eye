"""Self-check for the Live Tutor's battle-state tracker, advice and overlay on a synthetic stream
(no capture card or footage needed).

Run:  sim/.venv/bin/python -m sim.tutor.test_tracker
"""
import json
import urllib.request

from .. import db
from .advice import advise
from .frames import classify_lines as c
from .live import require_opt_in, serve
from .tracker import Tracker, turn_log

STREAM = [
    ["Go! Gholdengo!", "Go! Incineroar!"],
    ["Rival sent out Kingambit!"],
    ["Rival sent out Charizard!"],
    ["What will Gholdengo do?", "Make It Rain", "Shadow Ball", "Protect", "Nasty Plot"],
    ["What will Gholdengo do?", "Make It Rain", "Shadow Ball", "Protect", "Nasty Plot"],  # repeated frame
    ["What will Incineroar do?", "Fake Out", "Flare Blitz", "Parting Shot", "Knock Off"],
    ["The opposing Charizard has Mega Evolved into Mega Charizard Y!"],
    ["The sunlight turned harsh!"],
    ["Incineroar used Fake Out!"],
    ["The opposing Kingambit used Sucker Punch!"],
    ["The opposing Kingambit used Sucker Punch!"],  # the same box read again
    ["Gholdengo fainted!"],
    ["Go! Sinistcha!"],
    ["What will Incineroar do?", "Fake Out", "Flare Blitz", "Parting Shot", "Knock Off"],
    ["The opposing Charizard used Heat Wave!"],
    ["Rival withdrew Kingambit!"],
    ["Rival sent out Farigiraf!"],
    ["The opposing Farigiraf used Trick Room!", "The opposing Farigiraf twisted the dimensions!"],
]
t = Tracker()
for lines in STREAM:
    t.feed(c(lines))
assert t.turn == 2, t.turn
assert t.sides["you"]["active"] == ["Incineroar", "Sinistcha"], t.sides["you"]
assert t.sides["you"]["fainted"] == ["Gholdengo"]
assert t.sides["foe"]["active"] == ["Charizard", "Farigiraf"], t.sides["foe"]
assert t.sides["foe"]["seen"]["Kingambit"]["moves"] == ["Sucker Punch"]  # logged once
assert t.sides["foe"]["seen"]["Charizard"]["mega"] == "Mega Charizard Y"
assert t.field["weather"] == "sun" and t.field["trick_room"] == 5, t.field
assert [e["type"] for e in t.log[1]["events"]].count("move_used") == 2
assert "the opposing Kingambit used Sucker Punch" in turn_log(t.log)
t.feed(c(["What will Incineroar do?", "Fake Out", "Flare Blitz", "Parting Shot", "Knock Off"]))
assert t.turn == 3 and t.field["trick_room"] == 4 and t.field["weather"] == "sun"
t.feed(c(["You won the battle!"]))
assert t.result

# Advice from the meta data: Mega Charizard Y's usual set, speed order flipped by Trick Room.
snap = json.loads(json.dumps(t.snapshot()))
conn = db.connect()
fid = int(conn.execute("SELECT id FROM formats WHERE name = 'National Dex'").fetchone()[0])
a = advise(conn, fid, snap)
assert [f["name"] for f in a["foes"]] == ["Charizard", "Farigiraf"], a["foes"]
assert a["foes"][0]["shown"] == ["Heat Wave"]
assert any(i["name"] == "Charizardite Y" for i in a["foes"][0]["likely"]["item"]), a["foes"][0]["likely"]
order = [s["base"] for s in a["speed_order"]]
assert order == sorted(order) and len(order) == 4, a["speed_order"]  # Trick Room: slowest first

# The overlay page serves the state, and live advice needs the explicit opt-in.
srv = serve(lambda: {"state": snap, "advice": a, "log": turn_log(snap["log"])}, 0)
port = srv.server_address[1]
assert json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/state"))["state"]["turn"] == 3
assert b"Practice / casual only" in urllib.request.urlopen(f"http://127.0.0.1:{port}/").read()
srv.shutdown()
try:
    require_opt_in(False)
    raise AssertionError("ran without the opt-in")
except SystemExit as e:
    assert "practice and casual play only" in str(e)

# BillBot's pick at the tracked position: the battle rebuilt from your team's exact sets.
from .advice import BillBotAdvisor, rebuild, battle_tag, review
T = db.Team(0, "test", slots=[
    db.Slot("Basculegion", "Life Orb", "Adaptability", "Jolly", {"hp": 2, "atk": 24, "def": 12, "spa": 0, "spd": 0, "spe": 28},
            ["Wave Crash", "Last Respects", "Aqua Jet", "Protect"]),
    db.Slot("Pelipper", "Focus Sash", "Drizzle", "Bold", {"hp": 31, "atk": 0, "def": 0, "spa": 7, "spd": 17, "spe": 11},
            ["Weather Ball", "Hurricane", "Tailwind", "Protect"]),
    db.Slot("Archaludon", "Leftovers", "Stamina", "Calm", {"hp": 32, "spd": 32, "spe": 2},
            ["Electro Shot", "Dragon Pulse", "Flash Cannon", "Protect"]),
    db.Slot("Swampert", "Swampertite", "Damp", "Adamant", {"hp": 12, "atk": 32, "spe": 22},
            ["Wave Crash", "High Horsepower", "Ice Punch", "Protect"]),
])
t = Tracker()
for lines in [["Go! Basculegion!", "Go! Pelipper!"], ["Rival sent out Incineroar!"], ["Rival sent out Kingambit!"],
              ["The opposing Kingambit used Sucker Punch!"], ["It started to rain!"],
              ["What will Basculegion do?", "Wave Crash", "Last Respects", "Aqua Jet", "Protect"],
              ["Basculegion used Wave Crash!"], ["The opposing Incineroar used Fake Out!"],
              ["What will Basculegion do?", "Wave Crash", "Last Respects", "Aqua Jet", "Protect"],
              ["Pelipper used Protect!"], ["Basculegion fainted!"], ["Go! Swampert!"],
              ["What will Swampert do?", "Wave Crash", "High Horsepower", "Ice Punch", "Protect"]]:
    t.feed(c(lines))
snap = json.loads(json.dumps(t.snapshot()))
b = rebuild(conn, t.starts[1], T, battle_tag(conn, fid))
assert [m.species for m in b.active_pokemon] == ["basculegion", "pelipper"], b.active_pokemon
assert b.active_pokemon[0].stats["spe"] == (78 + 28 + 20) * 110 // 100, b.active_pokemon[0].stats  # Jolly, 28 SP
assert list(b.opponent_active_pokemon[1].moves) == ["suckerpunch"] and b.weather
assert all(len(o) > 4 for o in b.valid_orders)
assert rebuild(conn, snap, T, battle_tag(conn, fid)).active_pokemon[1].species == "swampert"
# The tracker's speed clues bound their Speed in the rebuilt battle (BillBot's search clamps to them).
clue = {"turn": 1, "how": "moves", "order": [{"actor": "Basculegion", "foe": False}, {"actor": "Kingambit", "foe": True}]}
b2 = rebuild(conn, {**t.starts[1], "speed": [clue]}, T, battle_tag(conn, fid))
assert b2.speed_bounds == {"kingambit": [0.0, (78 + 28 + 20) * 110 // 100]}, b2.speed_bounds
assert rebuild(conn, {**snap, "sides": {**snap["sides"], "you": {"active": ["Gholdengo"], "seen": {}, "fainted": []}}},
               T, "battle-tutor-1") is None  # not on your team: no position to advise on
# Turn 3: Basculegion out since the leads (no Fake Out for it now, and not first-turn in search);
# Swampert came in last turn having Mega Evolved (the Mega's ability and stats).
st3 = json.loads(json.dumps(t.starts[1]))
st3["turn"] = 3
st3["sides"]["you"]["active"] = ["Basculegion", "Swampert"]
st3["sides"]["you"]["seen"]["Basculegion"]["in_turn"] = 0
st3["sides"]["you"]["seen"]["Swampert"] = {"moves": [], "hp": None, "mega": True, "in_turn": 2}
fo = db.Team(0, "fake out", slots=[db.Slot(T.slots[0].species, T.slots[0].item, T.slots[0].ability, T.slots[0].nature,
                                          T.slots[0].spread, ["Wave Crash", "Fake Out", "Aqua Jet", "Protect"]), *T.slots[1:]])
b3 = rebuild(conn, st3, fo, battle_tag(conn, fid))
assert not any(getattr(getattr(o, "order", None), "id", "") == "fakeout" for o in b3.valid_orders[0]), b3.valid_orders[0]
assert not b3.active_pokemon[0].first_turn and b3.active_pokemon[1].first_turn
from ..billbot.predict import mega_forms
assert b3.active_pokemon[1].ability == mega_forms()["swampertite"]["ability"], b3.active_pokemon[1].ability
assert b3.active_pokemon[1].stats["atk"] > rebuild(conn, t.starts[1], T, battle_tag(conn, fid)).team["p1: Swampert"].stats["atk"]
bot = BillBotAdvisor(T, fid)
adv = bot.advise(conn, snap)
assert adv and adv["searched"] and len(adv["slots"]) == 2 and all(s["chosen"] for s in adv["slots"]), adv
rows = review(bot, conn, t.starts, t.log)
assert [r["turn"] for r in rows] == [1, 2, 3], rows
assert rows[0]["slots"][0]["you"] == "Wave Crash" and rows[1]["slots"][1]["you"] == "Protect", rows

# Team preview: their six (read from the screen, or entered by hand), BillBot's leads, and search
# expecting switches to the ones it hasn't seen yet.
SIX = ["Kingambit", "Incineroar", "Sinistcha", "Charizard", "Farigiraf", "Gholdengo"]
t = Tracker()
t.feed({"kind": "team_preview", "fields": {"foe": SIX[:5]}, "events": [], "lines": ["a"]})
assert t.preview["foe"] == SIX[:5]
t.set_preview(SIX)
t.feed({"kind": "team_preview", "fields": {"foe": ["Pikachu"]}, "events": [], "lines": ["b"]})
assert t.preview["foe"] == SIX  # hand-entered: the screen reader doesn't overwrite it
snap = json.loads(json.dumps(t.snapshot()))
pre = bot.advise(conn, snap)
assert pre and len(pre["preview"]["leads"]) == 2 and len(pre["preview"]["back"]) == 2, pre
assert set(pre["preview"]["leads"] + pre["preview"]["back"]) <= {s.species for s in T.slots}
a = advise(conn, fid, snap)
assert [f["name"] for f in a["foes"]] == SIX and len(a["speed_order"]) == 6
for lines in [["Go! Basculegion!", "Go! Pelipper!"], ["Rival sent out Incineroar!"], ["Rival sent out Kingambit!"],
              ["What will Basculegion do?", "Wave Crash", "Last Respects", "Aqua Jet", "Protect"]]:
    t.feed(c(lines))
snap = json.loads(json.dumps(t.snapshot()))
b = rebuild(conn, snap, T, battle_tag(conn, fid))
assert len(b.teampreview_opponent_team) == 6
from ..billbot.search import Search
unseen = {m.species for m in Search(b)._unseen}
assert unseen == {"sinistcha", "charizard", "farigiraf", "gholdengo"}, unseen
assert bot.advise(conn, snap)["slots"]
t.feed({"kind": "team_preview", "fields": {}, "events": [], "lines": ["c"]})
assert t.turn == 0 and t.preview["foe"] == []  # a new game

# Match phases and turn times (the Auto Match Recorder and the replay's turn markers).
t = Tracker()
assert t.phase == "idle"
def at(sec, frame):
    t.feed({**frame, "t": sec})
at(10.0, {"kind": "team_preview", "fields": {}, "events": [], "lines": ["preview"]})
assert t.phase == "preview" and t.started_t == 10.0
at(40.0, c(["Go! Basculegion!", "Go! Pelipper!"]))
at(45.0, c(["What will Basculegion do?", "Wave Crash", "Last Respects", "Aqua Jet", "Protect"]))
at(60.0, c(["Basculegion used Wave Crash!"]))
at(80.0, c(["What will Basculegion do?", "Wave Crash", "Last Respects", "Aqua Jet", "Protect"]))
assert t.phase == "battle" and [(x["turn"], x["t"]) for x in t.log] == [(0, 40.0), (1, 45.0), (2, 80.0)], t.log
at(95.0, c(["You won the battle!"]))
assert t.phase == "ended" and t.ended_t == 95.0 and t.snapshot()["started_t"] == 10.0
at(300.0, c(["Go! Swampert!"]))  # the next game, its team preview missed: a fresh match
assert t.phase == "battle" and t.started_t == 300.0 and t.result is None and len(t.log) == 1
from .live import frames_from
import tempfile, pathlib
j = pathlib.Path(tempfile.mkdtemp()) / "s.jsonl"
j.write_text('["Go! Basculegion!"]\n["You won the battle!"]\n')
assert [f["t"] for f in frames_from(str(j))] == [0.0, 0.5]

# Speed from action order: same-priority moves, voluntary switches, Trick Room reversing it.
from .tracker import speed_clues
log = [{"turn": 1, "trick_room": False, "events": [
            {"type": "switch_out", "actor": "Sceptile", "foe": True}, {"type": "switch_out", "actor": "Gholdengo"},
            {"type": "move_used", "actor": "Incineroar", "move": "Fake Out"},  # +3: no clue with a 0
            {"type": "move_used", "actor": "Staraptor", "move": "Close Combat"},
            {"type": "move_used", "actor": "Pelipper", "foe": True, "move": "Hurricane"}]},
       {"turn": 2, "trick_room": True, "events": [
            {"type": "move_used", "actor": "Farigiraf", "foe": True, "move": "Psychic"},
            {"type": "move_used", "actor": "Staraptor", "move": "Close Combat"}]}]
got = [(c["how"], [w["actor"] for w in c["order"]]) for c in speed_clues(log)]
assert got == [("switches", ["Sceptile", "Gholdengo"]), ("moves", ["Staraptor", "Pelipper"]),
               ("moves", ["Staraptor", "Farigiraf"])], got  # Trick Room: Farigiraf moved first, so it's slower
print("live tutor tracker self-check OK")
