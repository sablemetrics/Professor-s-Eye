"""The names the screen reader checks text against (Pokémon, moves, items, abilities), as Sablemetrics'
`sim.db` serves them: `connect()` opens a read-only SQLite file with the same tables and columns the
reader queries (frames.known_names / known_moves / known_effects, preview.read_foe_team).

The file is sim/names.db, exported from Sablemetrics' database by `npm run names` (names and types only:
no usage, tournaments or sources). PROFEYE_NAMES_DB points at another one.
"""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

DB_PATH = Path(os.environ.get("PROFEYE_NAMES_DB") or Path(__file__).resolve().parent / "names.db")


def connect() -> sqlite3.Connection:
    """Open the names database read-only. Raises a friendly error if it is missing."""
    if not DB_PATH.exists():
        raise FileNotFoundError(f"The names database ({DB_PATH}) is missing: run `npm run names`.")
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn
