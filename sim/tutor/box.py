"""Pokémon Champions' Box screen, read into a team (Match Recorder › your teams, imported as you scroll).

The screen (1920 × 1080): on the left the team's name over its six slots (each slot's name, a nickname
or the species, with the Pokémon and its held item's icon); on the right the selected slot's build: its
nickname, then its species ("Arcanine Hisuian Form") and types, six stat rows (value, stat points, and a
pink / blue arrow on the stat its nature raises / lowers), four moves, its ability, and a "Mega" badge when
it holds its Mega Stone. Scrolling through the slots shows every build; an edit shows at once.

  read_box(texts, image)  one frame: the team name, the six slot names, the selected slot's build, and
                          each visible slot's item-icon colours
  BoxTeam                 frames → the team (votes on the name, fills each slot's build as it's shown,
                          keeps the latest edit); ``paste()`` is a Showdown paste of what's known

Items are only icons, in the game's own art. Each is matched to the item icons Sablemetrics imports from
Showdown (data/images/item-icons/) by colour, among the items that Pokémon is actually run with (usage),
so a look-alike rarely wins: on the user's recording every visible icon matched (18 of 18 across four
frames). A Mega badge pins it to the species' Mega Stone(s). Without usage data (Professor's Eye) every item
is a candidate and the match is weaker.
"""
from __future__ import annotations

import math
import re
import subprocess
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np

STATS = ["hp", "atk", "def", "spa", "spd", "spe"]
STAT_LABELS = {"hp": "hp", "attack": "atk", "defense": "def", "sp. atk": "spa", "sp. def": "spd", "speed": "spe"}
NATURES = {  # (raised, lowered) → nature
    ("atk", "def"): "Lonely", ("atk", "spa"): "Adamant", ("atk", "spd"): "Naughty", ("atk", "spe"): "Brave",
    ("def", "atk"): "Bold", ("def", "spa"): "Impish", ("def", "spd"): "Lax", ("def", "spe"): "Relaxed",
    ("spa", "atk"): "Modest", ("spa", "def"): "Mild", ("spa", "spd"): "Rash", ("spa", "spe"): "Quiet",
    ("spd", "atk"): "Calm", ("spd", "def"): "Gentle", ("spd", "spa"): "Careful", ("spd", "spe"): "Sassy",
    ("spe", "atk"): "Timid", ("spe", "def"): "Hasty", ("spe", "spa"): "Jolly", ("spe", "spd"): "Naive",
}
FORM_WORDS = {"hisuian": "Hisui", "alolan": "Alola", "galarian": "Galar", "paldean": "Paldea"}
# Where things are (fractions of the frame; the layout is fixed).
LEFT_X = 0.12            # slot names and the team name are left of this
SLOT_ICON = (258, 300, 120)   # item icon centre x, first slot's centre y, the slots' pitch (px at 1920 × 1080)
ICON_HALF = 24
ARROW_X = (1530, 1585)   # the nature arrows' column (px)
SP_X = 0.93              # stat points are right of this
MAX_SP_TOTAL = 66
ITEM_USAGE_WEIGHT = 0.2
CURSOR_PX = 150         # yellow pixels in an icon's box beyond which the cursor covers it (an icon alone: < 70)  # colour distance − this × log(usage share): tuned on the recording (0.1–0.3 all exact)


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 .]", "", s.lower()).strip()


def is_box(texts: List[dict]) -> bool:
    """The Box screen: "Auto Team Build" under the slots, and the build's "Ability" row."""
    words = {_norm(t["text"]) for t in texts}
    return any("auto team build" in w for w in words) and any(w == "ability" for w in words)


def frame_rgb(image: Path) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(image), "-vf", "scale=1920:1080",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(1080, 1920, 3).astype(int)


def colour_hist(px: np.ndarray) -> np.ndarray:
    """A colour histogram of an icon's own pixels: 12 hue bins for coloured pixels, 3 brightness bins for
    greys (white / grey / black), as shares."""
    if len(px) == 0:
        return np.zeros(15)
    r, g, b = (px[:, i] / 255 for i in range(3))
    mx, mn = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    s = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-9), 0)
    d = np.maximum(mx - mn, 1e-9)
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6
    bins = np.zeros(15)
    chrom = s > 0.25
    np.add.at(bins, (h[chrom] * 12).astype(int) % 12, 1)
    np.add.at(bins, 12 + np.minimum(2, (mx[~chrom] * 3).astype(int)), 1)
    return bins / max(1, bins.sum())


def icon_hist(im: np.ndarray, slot: int) -> Optional[List[float]]:
    """Slot ``slot``'s held-item icon (0–5, top to bottom) as a colour histogram; None when it's covered
    or empty (the cursor sits over the selected slot's icon at times)."""
    cx, cy0, pitch = SLOT_ICON
    cy = cy0 + pitch * slot
    box = im[cy - ICON_HALF:cy + ICON_HALF, cx - ICON_HALF:cx + ICON_HALF].reshape(-1, 3)
    # The selection cursor (a bright yellow arrow) passes over the icons: such a sample would mix it in.
    if int(((box[:, 0] > 190) & (box[:, 1] > 190) & (box[:, 2] < 110)).sum()) > CURSOR_PX:
        return None
    bg = np.median(im[cy - ICON_HALF:cy - ICON_HALF + 4, cx - ICON_HALF:cx + ICON_HALF].reshape(-1, 3), axis=0)
    px = box[np.linalg.norm(box - bg, axis=1) > 60]
    if len(px) < 40:
        return None
    return colour_hist(px).round(4).tolist()


def _arrow(im: np.ndarray, y: int) -> Optional[str]:
    """"up" (pink arrow: the nature raises this stat), "down" (blue: lowers it) or None, for a stat row at y."""
    band = im[max(0, y - 12):y + 12, ARROW_X[0]:ARROW_X[1]].reshape(-1, 3)
    r, g, b = band[:, 0], band[:, 1], band[:, 2]
    pink = int(((r > 200) & (g < 140) & (b > 110)).sum())
    blue = int(((b > 200) & (r < 160) & (g > 110) & (b - r > 60)).sum())
    if max(pink, blue) < 15:
        return None
    return "up" if pink > blue else "down"


def read_box(texts: List[dict], im: Optional[np.ndarray]) -> Dict:
    """One Box frame: team name, slot names (top to bottom), the selected slot's build, item-icon colours."""
    left = sorted((t for t in texts if t["x"] < LEFT_X), key=lambda t: t["y"])
    team = next((t["text"].strip() for t in left if 0.10 < t["y"] < 0.17), None)
    slots = [t["text"].strip() for t in left if 0.19 < t["y"] < 0.82][:6]
    right = [t for t in texts if t["x"] > 0.62]
    head = sorted((t for t in right if 0.09 < t["y"] < 0.2 and t["x"] < 0.8), key=lambda t: t["y"])
    nickname = head[0]["text"].strip() if head else None
    species_text = head[1]["text"].strip() if len(head) > 1 else nickname
    types = [t["text"].strip().upper() for t in right if 0.2 < t["y"] < 0.25 and t["text"].strip().isalpha()]
    rows = []  # (stat, y px)
    for t in right:
        key = STAT_LABELS.get(_norm(t["text"]).lstrip("* ").replace("deferise", "defense").replace("sp.def", "sp. def").replace("sp.atk", "sp. atk"))
        if key and 0.26 < t["y"] < 0.54 and t["x"] < 0.75:
            rows.append((key, t["y"] + t["h"] / 2))
    sps: Dict[str, Optional[int]] = {k: None for k in STATS}
    for key, y in rows:
        near = [t for t in right if t["x"] > SP_X and abs(t["y"] + t["h"] / 2 - y) < 0.016 and t["text"].strip().isdigit()]
        if near:
            sps[key] = int(near[0]["text"].strip())
    missing = [k for k in STATS if sps[k] is None]
    if len(missing) == 1 and sum(v for v in sps.values() if v is not None) == MAX_SP_TOTAL:
        sps[missing[0]] = 0  # the one unread row is the unspent one
    up = down = None
    if im is not None:
        for key, y in rows:
            a = _arrow(im, int(y * 1080))
            if a == "up":
                up = key
            elif a == "down":
                down = key
    moves = [t["text"].strip() for t in sorted(right, key=lambda t: t["y"]) if 0.56 < t["y"] < 0.77 and t["x"] < 0.8]
    ability = next((t["text"].strip() for t in right if 0.79 < t["y"] < 0.84 and t["x"] > 0.78), None)
    mega = any(re.search(r"\bmega\b", t["text"], re.I) for t in right if 0.85 < t["y"] < 0.9)
    return {
        "team": team,
        "slots": slots,
        "selected": {
            "nickname": nickname, "species": species_text, "types": types, "sp": sps,
            "nature": NATURES.get((up, down), "Serious") if (up or down or im is not None) else None,
            "moves": moves[:4], "ability": ability, "mega": mega,
        } if nickname else None,
        "icons": [icon_hist(im, i) for i in range(len(slots))] if im is not None else [],
    }


class BoxTeam:
    """A Box team assembled from frames as the player scrolls (and re-read as they edit)."""

    def __init__(self):
        self.names: Dict[str, int] = {}
        self.slots: List[Dict] = [{} for _ in range(6)]
        self.version = 0

    @property
    def team(self) -> Optional[str]:
        return max(self.names, key=self.names.get) if self.names else None

    def feed(self, box: Dict) -> None:
        """One frame's read (``read_box``). A different team's name (most of a frame's slots differ) starts over."""
        before = self.snapshot_key()
        if box.get("team"):
            self.names[box["team"]] = self.names.get(box["team"], 0) + 1
        for i, name in enumerate(box.get("slots", [])[:6]):
            s = self.slots[i]
            if s.get("name") and s["name"] != name and _similar(s["name"], name) < 0.6:
                self.slots[i] = s = {}  # another Pokémon in this slot now
            s["name"] = name
            icons = box.get("icons") or []
            if i < len(icons) and icons[i] is not None:
                s.setdefault("icons", []).append(icons[i])
                s["icons"] = s["icons"][-8:]
        sel = box.get("selected")
        if sel and sel.get("nickname"):
            i = next((j for j, n in enumerate(box.get("slots", [])) if _similar(n, sel["nickname"]) > 0.8), None)
            if i is not None:
                s = self.slots[i]
                s["nickname"] = sel["nickname"]
                s["species_text"] = sel["species"]
                s["types"] = sel["types"] or s.get("types", [])
                s["mega"] = sel["mega"]
                if sel.get("nature"):
                    s["nature"] = sel["nature"]
                if sel["ability"]:
                    s["ability"] = sel["ability"]
                if len(sel["moves"]) == 4:
                    s["moves"] = sel["moves"]
                sp = s.get("sp", {k: None for k in STATS})
                for k, v in sel["sp"].items():
                    if v is not None:
                        sp[k] = v
                s["sp"] = sp
        if self.snapshot_key() != before:
            self.version += 1

    def snapshot_key(self) -> str:
        return repr([(s.get("name"), s.get("species_text"), s.get("nature"), s.get("ability"), s.get("moves"),
                      s.get("sp"), s.get("mega"), len(s.get("icons", [])) > 0) for s in self.slots]) + repr(self.team)

    def snapshot(self, resolve: Optional["Resolver"] = None) -> Dict:
        """The team as known so far: each slot's species, item, ability, nature, stat points and moves (what
        hasn't been shown yet is left out), how many builds are complete, and a Showdown paste."""
        resolve = resolve or Resolver()
        slots = []
        for s in self.slots:
            if not s.get("name"):
                continue
            species = resolve.species(s.get("species_text"), s.get("types", [])) if s.get("species_text") else None
            item = resolve.item(species, s.get("icons", []), bool(s.get("mega"))) if species else None
            slots.append({
                "name": s["name"], "nickname": s.get("nickname"), "species": species, "item": item,
                "ability": resolve.ability(s.get("ability")), "nature": s.get("nature"),
                "sp": s.get("sp"), "moves": [resolve.move(m) for m in s.get("moves", [])],
                "complete": bool(species and s.get("moves") and s.get("ability") and s.get("sp")
                                 and all(v is not None for v in s["sp"].values())),
            })
        return {"team": self.team, "version": self.version, "slots": slots,
                "complete": sum(1 for s in slots if s["complete"]), "paste": paste(slots)}


def _similar(a: str, b: str) -> float:
    import difflib
    return difflib.SequenceMatcher(None, _norm(a), _norm(b)).ratio()


def paste(slots: List[Dict]) -> str:
    """A Showdown paste of the slots whose species is known (Champions stat points on the "EVs:" line)."""
    blocks = []
    labels = {"hp": "HP", "atk": "Atk", "def": "Def", "spa": "SpA", "spd": "SpD", "spe": "Spe"}
    for s in slots:
        if not s.get("species"):
            continue
        nick = s.get("nickname")
        head = f"{nick} ({s['species']})" if nick and _norm(nick) != _norm(s["species"].split("-")[0]) else s["species"]
        lines = [head + (f" @ {s['item']}" if s.get("item") else "")]
        if s.get("ability"):
            lines.append(f"Ability: {s['ability']}")
        lines.append("Level: 50")
        sp = {k: v for k, v in (s.get("sp") or {}).items() if v}
        if sp:
            lines.append("EVs: " + " / ".join(f"{v} {labels[k]}" for k, v in sp.items()))
        if s.get("nature"):
            lines.append(f"{s['nature']} Nature")
        lines += [f"- {m}" for m in s.get("moves", []) if m]
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks) + ("\n" if blocks else "")


class Resolver:
    """Names as Sablemetrics writes them, from its database (sim.db; Professor's Eye: its names database)."""

    def __init__(self):
        self._conn = None

    def _db(self):
        if self._conn is None:
            from .. import db
            try:
                self._conn = db.connect()
            except Exception:
                self._conn = False
        return self._conn or None

    def species(self, text: str, types: List[str]) -> Optional[str]:
        """'Arcanine Hisuian Form' + types → 'Arcanine-Hisui' (the form whose types match)."""
        words = text.split()
        form = next((FORM_WORDS[w.lower()] for w in words if w.lower() in FORM_WORDS), None)
        base = words[0] if words else text
        conn = self._db()
        if conn is None:
            return f"{base}-{form}" if form else base
        rows = conn.execute("SELECT name, form, type1, type2 FROM pokemon WHERE lower(name) = ? AND is_mega = 0",
                            (base.lower(),)).fetchall()
        if not rows:
            from difflib import get_close_matches
            names = [r[0] for r in conn.execute("SELECT DISTINCT name FROM pokemon WHERE is_mega = 0")]
            near = get_close_matches(base, names, n=1, cutoff=0.8)
            if not near:
                return None
            rows = conn.execute("SELECT name, form, type1, type2 FROM pokemon WHERE name = ? AND is_mega = 0", (near[0],)).fetchall()
        want = {t.lower() for t in types}

        def score(r):
            got = {str(t).lower() for t in (r["type2"], r["type1"]) if t}
            return (got == want, (r["form"] or "").lower().startswith((form or "").lower()) if form else not r["form"])
        r = max(rows, key=score)
        return f"{r['name']}-{r['form']}" if r["form"] else r["name"]

    def _snap(self, table: str, text: Optional[str]) -> Optional[str]:
        if not text:
            return None
        conn = self._db()
        if conn is None:
            return text
        from difflib import get_close_matches
        names = [r[0] for r in conn.execute(f"SELECT name FROM {table}")]
        near = get_close_matches(text, names, n=1, cutoff=0.75)
        return near[0] if near else text

    def ability(self, text: Optional[str]) -> Optional[str]:
        return self._snap("abilities", text)

    def move(self, text: str) -> str:
        return self._snap("moves", text) or text

    def item(self, species: str, icons: List[List[float]], mega: bool) -> Optional[str]:
        """The held item from its icon's colours, among the items this Pokémon runs (its Mega Stones when it
        shows the Mega badge), weighted by how often (``ITEM_USAGE_WEIGHT``)."""
        conn = self._db()
        if conn is None or not icons:
            return None
        base = species.split("-")[0]
        # The exact form first ("Arcanine-Hisui" is not plain Arcanine), the base species only as a fallback.
        mon = conn.execute("SELECT id FROM pokemon WHERE (name || coalesce('-' || form, '')) = ? OR (name = ? AND form IS NULL AND is_mega = 0) "
                           "ORDER BY (name || coalesce('-' || form, '')) = ? DESC", (species, base, species)).fetchone()
        if mon is None:
            return None
        if mega:
            cands = {r[0]: 1.0 for r in conn.execute(
                "SELECT i.slug FROM pokemon m JOIN items i ON i.id = m.mega_stone_item_id WHERE m.mega_base_id = ?", (mon[0],))}
        else:
            try:
                cands = {r[0]: float(r[1]) for r in conn.execute(
                    """SELECT i.slug, max(u.share) FROM usage_detail u JOIN items i ON i.id = u.ref_id
                       WHERE u.pokemon_id = ? AND u.kind = 'item' GROUP BY i.slug ORDER BY 2 DESC LIMIT 12""", (mon[0],))}
            except Exception:  # no usage data (Professor's Eye's names database): every item, by colour alone
                cands = {}
            if not cands:
                cands = {r[0]: 1.0 for r in conn.execute("SELECT slug FROM items")}
        h = np.mean(np.array(icons), axis=0)
        best, best_score = None, math.inf
        for slug in cands:
            ref = _ref_hist(slug)
            if ref is None:
                continue
            score = float(np.abs(h - ref).sum()) - ITEM_USAGE_WEIGHT * math.log(cands[slug] + 1e-3)
            if score < best_score:
                best, best_score = slug, score
        if best is None:
            return None
        row = conn.execute("SELECT name FROM items WHERE slug = ?", (best,)).fetchone()
        return row[0] if row else None


_REFS: Dict[str, Optional[np.ndarray]] = {}
ICON_DIR = Path(__file__).resolve().parents[2] / "data" / "images" / "item-icons"


def _ref_hist(slug: str) -> Optional[np.ndarray]:
    """An item's reference colours, from its Showdown icon (Settings › Assets imports them)."""
    if slug not in _REFS:
        p = ICON_DIR / f"{slug}.png"
        if not p.exists():
            _REFS[slug] = None
        else:
            raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(p), "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
                                 capture_output=True, check=True).stdout
            a = np.frombuffer(raw, np.uint8).reshape(-1, 4).astype(int)
            _REFS[slug] = colour_hist(a[a[:, 3] > 128][:, :3])
    return _REFS[slug]
