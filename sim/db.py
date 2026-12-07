"""The game data the screen reader checks text against (Pokémon, moves, items, abilities), as Sablemetrics'
`sim.db` serves them: `connect()` opens SQLite with the same tables and columns the reader queries
(frames.known_names / known_moves / known_effects, preview.read_foe_team), and `game_data()` gives each Pokémon's
types, base stats, abilities, Mega Stone and learnset (what sim/dex.json holds).

Where from, newest first:
  PROFEYE_GAME_DATA   the published database as the Pokedex app publishes it (github.com/sablemetrics/database's
                      data/ folder, the CSV files), pulled by the server (server/src/gameData.ts): read as it is
  PROFEYE_NAMES_DB    an SQLite file with these tables (the shared Database/sablemetrics.db, when Sablemetrics made one)
  sim/names.db, sim/dex.json   the snapshot the app ships (`npm run names`)
"""
from __future__ import annotations

import csv
import json
import os
import sqlite3
from pathlib import Path
from typing import Dict, Optional

HERE = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("PROFEYE_NAMES_DB") or HERE / "names.db")
DEX_PATH = HERE / "dex.json"


def published() -> Optional[Path]:
    """The pulled copy of the published database's folder, when there is one."""
    folder = os.environ.get("PROFEYE_GAME_DATA")
    return Path(folder) if folder and (Path(folder) / "pokemon.csv").exists() else None


def _rows(folder: Path, table: str):
    with open(folder / f"{table}.csv", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def _from_csv(folder: Path) -> sqlite3.Connection:
    """The published CSV files as tables (in memory): their own columns, plus the ids the reader joins on
    (pokemon.id, mega_base_id, mega_stone_item_id; items.id)."""
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    items = _rows(folder, "items")
    item_id = {r["name"]: i + 1 for i, r in enumerate(items)}
    mons = _rows(folder, "pokemon")
    mon_id = {r["slug"]: i + 1 for i, r in enumerate(mons)}
    for i, r in enumerate(mons):
        r.update(id=i + 1, mega_base_id=mon_id.get(r["mega_base"]), mega_stone_item_id=item_id.get(r["mega_stone"]),
                 is_mega=int(r["is_mega"] or 0), form=r["form"] or None, type2=r["type2"] or None)
    for i, r in enumerate(items):
        r["id"] = i + 1
    for table, rows in (("pokemon", mons), ("items", items), ("abilities", _rows(folder, "abilities")),
                        ("moves", _rows(folder, "moves"))):
        cols = list(rows[0])
        conn.execute(f"CREATE TABLE {table} ({', '.join(cols)})")
        conn.executemany(f"INSERT INTO {table} VALUES ({', '.join('?' * len(cols))})", [[r[c] for c in cols] for r in rows])
    return conn


def connect() -> sqlite3.Connection:
    """Open the names database (read-only). Raises a friendly error if there is none."""
    folder = published()
    if folder:
        return _from_csv(folder)
    if not DB_PATH.exists():
        raise FileNotFoundError(f"The names database ({DB_PATH}) is missing: run `npm run names`.")
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def game_data() -> Dict:
    """{"pokemon": [{slug, name, form, types, base, abilities, megaOf?, stone?}], "learnsets": {slug: [move]}}: from
    the published database when it's pulled, else sim/dex.json."""
    folder = published()
    if not folder:
        return json.loads(DEX_PATH.read_text(encoding="utf-8")) if DEX_PATH.exists() else {"pokemon": [], "learnsets": {}}
    abilities: Dict[str, list] = {}
    for r in _rows(folder, "pokemon_abilities"):
        abilities.setdefault(r["pokemon"], []).append(r["ability"])
    learnsets: Dict[str, list] = {}
    for r in _rows(folder, "learnsets"):
        learnsets.setdefault(r["pokemon"], []).append(r["move"])
    mons = []
    for r in _rows(folder, "pokemon"):
        m = {"slug": r["slug"], "name": r["name"], "form": r["form"] or None, "types": [t for t in (r["type1"], r["type2"]) if t],
             "base": {k: int(r[k]) for k in ("hp", "atk", "def", "spa", "spd", "spe")}, "abilities": abilities.get(r["slug"], [])}
        if r["is_mega"] == "1":
            m.update(megaOf=r["mega_base"], stone=r["mega_stone"])
        mons.append(m)
    return {"pokemon": mons, "learnsets": learnsets}
