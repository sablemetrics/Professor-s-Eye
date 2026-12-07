"""Self-check for the team summary reader (share.py), without footage: OCR lines where the real screen has them
(positions measured on frames, with the stray letters move icons read as), synthetic pixels for the type badges.

Run:  sim/.venv/bin/python -m sim.tutor.test_share   (Windows: sim\\.venv\\Scripts\\python.exe -m sim.tutor.test_share)
"""
import numpy as np

from .share import (ARROW_X, BADGE_X, BADGE_Y, BAR_LEN, BAR_X, ROW_Y, STAT_DY, TYPE_RGB, ShareTeam, is_share, is_stats,
                    read_share)


def T(text, x, y, conf=0.9):
    return {"text": text, "conf": conf, "x": x, "y": y, "w": 0.06, "h": 0.025}


def card(col, row, name, ability, item, moves):
    y = (0.263, 0.464, 0.665)[row]
    nx, mx = (0.141, 0.358) if col == 0 else (0.558, 0.775)
    out = [T(name, nx, y), T(ability, nx + 0.004, y + 0.047), T(item, nx + 0.004, y + 0.091)]
    return out + [T(m, mx, y + 0.006 + 0.0425 * i) for i, m in enumerate(moves) if m]


def frame(header="Team ID: -", first_moves=False):
    lines = [T("Share This Battle Team?", 0.403, 0.039), T(header, 0.334, 0.108), T("Me", 0.634, 0.106)]
    lines += card(0, 0, "Raichu", "Lightning Rod", "Raichunite X", ["Fake Out" if first_moves else None, "i Volt Switch", "Volt Tackle", "B Protect"])
    lines += card(1, 0, "Puff", "Prankster", "Focus Sash", ["Moonblast" if first_moves else None, "@ Encore", "# Tailwind", "Protect"])
    lines += card(0, 1, "Birdie", "Intimidate", "© Staraptite", ["Brave Bird", "3 Close Combat", "Roost", "[| Protect"])
    lines += [T("a", 0.530, 0.671)]  # a stray letter beside a name
    return lines


im = np.zeros((1080, 1920, 3), int) + (98, 80, 170)  # the cards' header purple


def badge(col, row, slot, kind):
    x, y = BADGE_X[col][slot], BADGE_Y[row]
    im[y - 15:y + 15, x - 15:x + 15] = TYPE_RGB[kind]
    im[y - 5:y + 5, x - 5:x + 5] = 255  # its white symbol


badge(0, 0, 0, "Electric")
badge(1, 0, 0, "Grass"), badge(1, 0, 1, "Fairy")
badge(0, 1, 0, "Normal"), badge(0, 1, 1, "Flying")

f = frame()
assert is_share(f) and not is_share([T("What will Raichu do?", 0.1, 0.8)])
r = read_share(f, im)
assert r["team"] is None, "while sharing the header is the Team ID, never the trainer"
raichu, puff, birdie = r["cards"][0], r["cards"][1], r["cards"][2]
assert raichu["types"] == ["Electric"] and puff["types"] == ["Grass", "Fairy"] and birdie["types"] == ["Normal", "Flying"], r
assert raichu["moves"] == [None, "Volt Switch", "Volt Tackle", "Protect"], raichu["moves"]
assert birdie["item"] == "Staraptite" and birdie["moves"][3] == "Protect" and birdie["name"] == "Birdie"

team = ShareTeam()
team.feed(r)
assert read_share(frame("Rain Team", first_moves=True), im)["team"] == "Rain Team"
team.feed(read_share(frame("Rain Team", first_moves=True), im))  # a later frame reads the first moves
snap = team.snapshot()
species = {s["name"]: s["species"] for s in snap["slots"]}
assert species == {"Raichu": "Raichu", "Puff": "Whimsicott", "Birdie": "Staraptor"}, species  # by name, types + moves, Mega Stone
assert snap["team"] == "Rain Team" and snap["slots"][1]["moves"] == ["Moonblast", "Encore", "Tailwind", "Protect"], snap
assert "Puff (Whimsicott) @ Focus Sash" in snap["paste"] and "Ability: Prankster" in snap["paste"]
assert team.same(read_share(frame(), im)) and not team.same({"team": None, "cards": [{"name": n} for n in "ABCDEF"]})
print("team summary self-check OK")

# A nickname whose types and moves fit several Pokémon: the ability tells them apart (dex.json's abilities; set here
# so the check doesn't hang on the bundled snapshot's age).
from .share import names  # noqa: E402

n = names()
mir = ("Mir", ["Normal", "Psychic"], "Sitrus Berry", ["Helping Hand", "Trick Room", "Protect"])
assert n.resolve(*mir) is None, "several Normal/Psychic Pokémon learn these"
n.abilities.update({"farigiraf": {"armor tail", "cud chew", "sap sipper"}, "oranguru": {"inner focus", "telepathy", "symbiosis"}})
assert n.resolve(*mir, "Armor Tail") == "Farigiraf", n.resolve(*mir, "Armor Tail")
print("team summary ability self-check OK")

# The first move on the cards' pale band, from the whiter second read.
first = read_share(frame(), im, [T("Fake Out", 0.358, 0.269)])
assert first["cards"][0]["moves"][0] == "Fake Out", first["cards"][0]["moves"]

# The Stats tab: each stat's number, and the nature's arrows (pink: raised, blue: lowered) beside the stat names.
def stats_card(col, row, name, values):
    dx = 0 if col == 0 else 0.417
    out = [T(name, 0.141 + dx, ROW_Y[row])]
    for k, (left, right) in enumerate(zip(("HP", "Attack", "Defense"), ("Sp. Atk", "Sp. Def", "Speed"))):
        y = ROW_Y[row] + STAT_DY[k] - 0.01
        out += [T(left, 0.144 + dx, y), T(str(values[k]), 0.216 + dx, y), T("0", 0.265 + dx, y),
                T(right, 0.326 + dx, y), T(str(values[k + 3]), 0.399 + dx, y), T("0", 0.448 + dx, y)]
    return out


stats_im = np.zeros((1080, 1920, 3), int) + (128, 112, 180)  # the cards' purple


def arrow(col, row, stat, rgb):
    half, k = divmod(["hp", "atk", "def", "spa", "spd", "spe"].index(stat), 3)
    y, x = round(1080 * (ROW_Y[row] + STAT_DY[k])), ARROW_X[half] + 801 * col + 90
    stats_im[y - 4:y + 4, x:x + 6] = rgb


arrow(0, 0, "spe", (250, 150, 230)), arrow(0, 0, "spa", (130, 230, 250))  # Jolly


def bar(col, row, stat, sp):
    half, k = divmod(["hp", "atk", "def", "spa", "spd", "spe"].index(stat), 3)
    y, x = round(1080 * (ROW_Y[row] + STAT_DY[k])), BAR_X[half] + 801 * col
    stats_im[y - 2:y + 3, x:x + round(sp / 32 * BAR_LEN)] = (205, 120, 44)  # the bar's orange


for stat, sp in (("atk", 9), ("def", 25), ("spe", 32)):
    bar(0, 0, stat, sp)
stats = stats_card(0, 0, "Raichu", (135, 119, 100, 99, 100, 178)) + stats_card(1, 0, "Puff", (130, 70, 105, 97, 95, 136))
assert is_stats(stats) and is_share(stats) and not is_stats(frame())
read = read_share(stats, stats_im)
assert read["cards"][0]["nature"] == ("spe", "spa") and read["cards"][1]["nature"] == (None, None), read["cards"][1]["nature"]
assert read["cards"][0]["stats"] == {"hp": 135, "atk": 119, "def": 100, "spa": 99, "spd": 100, "spe": 178}, read["cards"][0]["stats"]
assert read["cards"][0]["ability"] is None and read["cards"][0]["moves"] == [None] * 4, "no stat line read as a move"
team.feed(read)
misread = read_share(stats, stats_im)
misread["cards"][0]["stats"]["def"] = 104  # 4 points more: more frames read it so than not, but the bar shows 25
team.feed(misread), team.feed(misread)
raichu = team.snapshot()["slots"][0]
assert raichu["nature"] == "Jolly" and raichu["sp"] == {"hp": 0, "atk": 9, "def": 25, "spa": 0, "spd": 0, "spe": 32}, raichu
assert "EVs: 9 Atk / 25 Def / 32 Spe" in team.snapshot()["paste"] and "Jolly Nature" in team.snapshot()["paste"]
misnamed = ShareTeam()
misnamed.feed(read_share([t if t["text"] != "Raichu" else T("Raichv", t["x"], t["y"]) for t in frame()], im))
assert misnamed.snapshot()["slots"][0]["name"] == "Raichu", "a species' name misread is no nickname"
assert misnamed.snapshot()["paste"].startswith("Raichu @"), misnamed.snapshot()["paste"]
print("team summary Stats tab self-check OK")

# The published database (github.com/sablemetrics/database data/), read as it is.
import os, tempfile  # noqa: E401,E402
from pathlib import Path  # noqa: E402
from .. import db  # noqa: E402

folder = Path(tempfile.mkdtemp())
CSV = {
    "pokemon": ["dex_no,name,form,slug,type1,type2,hp,atk,def,spa,spd,spe,is_mega,mega_base,mega_stone",
                "398,Staraptor,,staraptor,Normal,Flying,85,120,70,50,60,100,0,,",
                "398,Staraptor,Mega,staraptor-mega,Fighting,Flying,85,140,100,60,90,110,1,staraptor,Staraptite"],
    "items": ["name,slug", "Staraptite,staraptite"],
    "abilities": ["name,slug,effect_text", 'Intimidate,intimidate,"Lowers Attack, a little."'],
    "moves": ["name,slug", "Brave Bird,brave-bird"],
    "pokemon_abilities": ["pokemon,ability,slot", "staraptor,Intimidate,normal"],
    "learnsets": ["pokemon,move", "staraptor,Brave Bird"],
}
for table, rows in CSV.items():
    (folder / f"{table}.csv").write_text("\n".join(rows) + "\n", encoding="utf-8")
os.environ["PROFEYE_GAME_DATA"] = str(folder)
conn = db.connect()
assert [tuple(r) for r in conn.execute("SELECT name, form, type1, type2 FROM pokemon WHERE is_mega = 0")] == [("Staraptor", None, "Normal", "Flying")]
assert conn.execute("SELECT i.name FROM pokemon m JOIN items i ON i.id = m.mega_stone_item_id WHERE m.mega_base_id = 1").fetchone()[0] == "Staraptite"
data = db.game_data()
assert data["learnsets"] == {"staraptor": ["Brave Bird"]} and data["pokemon"][0]["abilities"] == ["Intimidate"]
assert data["pokemon"][1]["stone"] == "Staraptite" and data["pokemon"][0]["base"]["spe"] == 100
del os.environ["PROFEYE_GAME_DATA"]
print("published database self-check OK")
