#!/usr/bin/env python3
"""Export the names Professor's Eye's screen reader needs from Sablemetrics' database into sim/names.db.

  python3 scripts/export_names.py [<a sablemetrics.db file>]   (default: the shared save folder's Database/sablemetrics.db)

Only names and types (pokemon: id, name, slug, form, type1, type2, is_mega; items, abilities, moves:
name, slug): the reader snaps OCR slips to them. Run it again when Sablemetrics adds Pokémon or moves.

Also sim/dex.json, the bundled snapshot of the game data View Opponent's Team works its calcs from: each
Pokémon's base stats and abilities, which stone makes which Mega (and its ability), and learnsets (to tell a nickname
by its moves and ability).

(The server reads the shared database directly for the pages and, when there is one, for View Opponent's Team:
server/src/sharedDb.ts. sim/dex.json is the snapshot bundled with the app for a computer without the database yet.)
"""
import json
import os
import sqlite3
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
OUT = HERE / "sim" / "names.db"
TABLES = {
    "pokemon": "id INTEGER PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL, form TEXT, type1 TEXT, type2 TEXT, is_mega INTEGER NOT NULL DEFAULT 0",
    "items": "name TEXT NOT NULL, slug TEXT NOT NULL",
    "abilities": "name TEXT NOT NULL, slug TEXT NOT NULL",
    "moves": "name TEXT NOT NULL, slug TEXT NOT NULL",
}


def shared_database():
    """The shared save folder's database (server/src/dataFolder.ts): SABLEMETRICS_DATA_ROOT, else the folder chosen in
    the apps (folders.json in the OS settings folder: Professor's Eye's own choice, else the shared one), else the default
    Documents/Sablemetrics."""
    home = Path.home()
    root = os.environ.get("SABLEMETRICS_DATA_ROOT")
    if not root:
        if sys.platform == "darwin":
            config = home / "Library" / "Application Support" / "Sablemetrics"
        elif sys.platform == "win32":
            config = Path(os.environ.get("APPDATA", home / "AppData" / "Roaming")) / "Sablemetrics"
        else:
            config = Path(os.environ.get("XDG_CONFIG_HOME", home / ".config")) / "sablemetrics"
        try:
            choices = json.loads((config / "folders.json").read_text())
            root = (choices.get("apps") or {}).get("professorseye") or choices.get("shared")
        except (OSError, ValueError):
            root = None
    return Path(root or home / "Documents" / "Sablemetrics") / "Database" / "sablemetrics.db"


def find(arg):
    home = Path.home()
    shared = shared_database()
    candidates = [arg, os.environ.get("SABLEMETRICS_DIR")]
    for t in candidates:
        if not t:
            continue
        p = Path(t)
        if p.is_file():
            return p
        if (p / "data" / "sablemetrics.db").is_file():
            return p / "data" / "sablemetrics.db"
    if shared.is_file():
        return shared
    # Sablemetrics' old place (its repo's data/), before the shared save folder.
    for d in ("Desktop", "Documents", "", "Projects", "code"):
        p = home / d / "Sablemetrics" / "data" / "sablemetrics.db"
        if p.is_file():
            return p
    sys.exit(f"The Sablemetrics database wasn't found (looked in {shared}): pass its file, or set SABLEMETRICS_DATA_ROOT.")


src = sqlite3.connect(f"file:{find(sys.argv[1] if len(sys.argv) > 1 else None)}?mode=ro", uri=True)
tmp = OUT.with_suffix(".part")
tmp.unlink(missing_ok=True)
out = sqlite3.connect(tmp)
for table, cols in TABLES.items():
    names = [c.split()[0] for c in cols.split(", ")]
    out.execute(f"CREATE TABLE {table} ({cols})")
    rows = src.execute(f"SELECT {', '.join(names)} FROM {table} ORDER BY {names[0]}").fetchall()
    out.executemany(f"INSERT INTO {table} VALUES ({', '.join('?' * len(names))})", rows)
    print(f"{table}: {len(rows)}")
out.commit()
out.execute("VACUUM")
out.close()
os.replace(tmp, OUT)
print(f"saved {OUT.relative_to(HERE)} ({OUT.stat().st_size // 1024} KB)")

src.row_factory = sqlite3.Row
abilities = {}
for r in src.execute("SELECT pa.pokemon_id, a.name FROM pokemon_abilities pa JOIN abilities a ON a.id = pa.ability_id ORDER BY a.name"):
    abilities.setdefault(r[0], []).append(r[1])
mons = []
for r in src.execute(
    """SELECT p.id, p.slug, p.name, p.form, p.type1, p.type2, p.hp, p.atk, p.def, p.spa, p.spd, p.spe, p.is_mega,
              b.slug AS base, i.name AS stone,
              (SELECT a.name FROM pokemon_abilities pa JOIN abilities a ON a.id = pa.ability_id WHERE pa.pokemon_id = p.id
                ORDER BY pa.slot = 'hidden', a.name LIMIT 1) AS ability
       FROM pokemon p LEFT JOIN pokemon b ON b.id = p.mega_base_id LEFT JOIN items i ON i.id = p.mega_stone_item_id
       ORDER BY p.id"""):
    m = {"slug": r["slug"], "name": r["name"], "form": r["form"], "types": [t for t in (r["type1"], r["type2"]) if t],
         "base": {k: r[k] for k in ("hp", "atk", "def", "spa", "spd", "spe")}, "abilities": abilities.get(r["id"], [])}
    if r["is_mega"]:
        m.update(megaOf=r["base"], stone=r["stone"], ability=r["ability"])
    mons.append(m)
learnsets = {}
for r in src.execute("SELECT p.slug, m.name FROM learnsets l JOIN pokemon p ON p.id = l.pokemon_id JOIN moves m ON m.id = l.move_id ORDER BY p.slug, m.name"):
    learnsets.setdefault(r["slug"], []).append(r["name"])
DEX = HERE / "sim" / "dex.json"
items = [r[0] for r in src.execute("SELECT name FROM items ORDER BY name")]
DEX.write_text(json.dumps({"pokemon": mons, "learnsets": learnsets, "items": items}, separators=(",", ":"), ensure_ascii=False))
print(f"saved {DEX.relative_to(HERE)} ({DEX.stat().st_size // 1024} KB: {len(mons)} Pokémon, {len(learnsets)} learnsets)")
