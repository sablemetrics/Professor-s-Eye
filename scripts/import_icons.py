"""Reference icons for reading team preview: PokeAPI's Pokémon HOME renders (the same 3D models the game's icons
show), one per Pokémon the reader knows (sim/names.db, no Megas: team preview never shows them), into sim/icons/
as 128 px PNGs with transparency. Official artwork stands in where HOME has none.

    python3 scripts/import_icons.py          (npm run icons)

sim/icons/ isn't committed (the images are PokeAPI's / The Pokémon Company's); the app ships whatever is there.
"""
from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "sim" / "icons"
NAMES = ROOT / "sim" / "names.db"
LIST = "https://pokeapi.co/api/v2/pokemon?limit=100000"
SPRITES = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon"
HEADERS = {"User-Agent": "professors-eye-icons/1.0"}


def get(url: str) -> bytes:
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            time.sleep(2 * (attempt + 1))
        except OSError:
            time.sleep(2 * (attempt + 1))
    raise OSError(f"couldn't fetch {url}")


def pokeapi_id(slug: str, index: dict) -> int | None:
    """Our slug → PokeAPI's number: the same name, "-female" for our "-f", else the species' first form
    (Toxtricity → toxtricity-amped, Indeedee → indeedee-male, Maushold → maushold-family-of-three)."""
    for name in (slug, slug[:-2] + "-female" if slug.endswith("-f") else None, slug + "-male"):
        if name and name in index:
            return index[name]
    forms = sorted((v, k) for k, v in index.items() if k.startswith(slug + "-"))
    return forms[0][0] if forms else None


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    index = {r["name"]: int(r["url"].rstrip("/").split("/")[-1]) for r in json.loads(get(LIST))["results"]}
    conn = sqlite3.connect(NAMES)
    slugs = [r[0] for r in conn.execute("SELECT slug FROM pokemon WHERE is_mega = 0 ORDER BY slug")]
    missing = []
    for i, slug in enumerate(slugs):
        out = OUT / f"{slug}.png"
        if out.exists():
            continue
        pid = pokeapi_id(slug, index)
        if pid is None:
            missing.append(slug)
            continue
        data = None
        for url in (f"{SPRITES}/other/home/{pid}.png", f"{SPRITES}/other/official-artwork/{pid}.png"):
            try:
                data = get(url)
                break
            except Exception:
                continue
        if data is None:
            missing.append(slug)
            continue
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", "-", "-vf", "scale=128:128", "-pix_fmt", "rgba", str(out)],
                       input=data, check=True)
        print(f"{i + 1}/{len(slugs)} {slug}", flush=True)
    print(f"{len(slugs) - len(missing)} icons in {OUT}" + (f"; none for {', '.join(missing)}" if missing else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
