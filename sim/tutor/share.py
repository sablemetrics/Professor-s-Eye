"""Pokémon Champions' battle team summary, read into a team: Battle Teams › a team, and Share Your Battle Teams'
"Share This Battle Team?" (the same six cards; the header shows the team's name, or "Team ID: -" while sharing).

Each card (two columns of three, 1920 × 1080): the Pokémon's name (a nickname, or its species) with its gender
and type badges, then on the Moves & More tab its ability, its held item (as text) and its four moves on the right;
on the Stats tab (R) its six stats, each with its stat points' bar and number, and a pink arrow by the stat its
nature raises, a blue one by the one it lowers. A nickname's species is worked out from its type badges' colours,
a Mega Stone, which Pokémon of those types learn its moves, and its ability (sim.db.game_data: the published
database when it's pulled), the way View Opponent's Team links a nickname. Stat points are worked back from the
stats (level 50, the nature, the species' base stats), the bars' orange length (within a point; a 1-point bar shows
no orange) picking between the stats read when a frame misread one; the numbers beside the bars read less surely than
either. With Tesseract the 36 stats are read again as digits only, cut out and stacked into one image (`stat_numbers`:
its sparse read of the whole screen loses narrow numbers like 111).

  is_share(texts)          a team summary, either tab: abilities, or stat names, where the cards keep them
  read_share(texts, image) one frame: the team name (when shown) and each card's name and types, and its ability,
                           item and moves (Moves & More) or its stats and nature arrows (Stats)
  ShareTeam                frames → the team (each field voted on across frames: OCR misses a different word
                           now and then); ``snapshot()`` is the same shape as box.BoxTeam's, paste included

ponytail: card geometry and badge colours measured on one team's frames (Windows, Tesseract). The type palette
is the game's usual one; Normal, Electric, Psychic, Grass, Fairy, Dragon and Flying were checked against frames,
the rest not yet. The Stats tab's arrows and numbers were checked on one team's frames (all six natures and
stat point spreads right).
"""
from __future__ import annotations

import difflib
import re
from collections import Counter
from typing import Dict, List, Optional, Sequence

import numpy as np

from .. import db
from . import ocr
from .box import NATURES, STATS, paste

ROW_Y = (0.263, 0.464, 0.665)        # each card's name line (top, fraction of the height)
BADGE_Y = (298, 516, 734)            # its badges' centre (px)
BADGE_X = ((553, 595), (1353, 1395))  # the two type badges' centres per column (px); the gender badge is left of them
BADGE_HALF = 14
INFO_X = ((0.10, 0.25), (0.52, 0.66))  # name / ability / item, per column
MOVES_X = (0.30, 0.72)                 # moves are right of this, per column
MOVE_PITCH = 0.0425
# The Stats tab: three stat lines per card (HP / Attack / Defense on the left, Sp. Atk / Sp. Def / Speed on the right).
STAT_DY = (0.0555, 0.0972, 0.1389)     # each line below the card's name line (fraction of the height)
VALUE_X = ((0.205, 0.24), (0.39, 0.42))  # the stat's number in the card's left / right half (column 0; column 1: + COL_DX)
COL_DX = 0.417
ARROW_X = (275, 625)                   # where a stat's name (and its arrow) starts, left / right half (px; column 1: + 801)
ARROW_W, ARROW_HALF, ARROW_MIN = 135, 11, 20
BAR_X, BAR_LEN = (457, 808), 47        # a stat's points bar: where it starts, left / right half (px; column 1: + 801), its length
BAR_TRUST = 2.5
NUM_X, NUM_W, NUM_HALF = (392, 745), 70, 17  # a stat's number: where its box starts, left / right half (px; column 1: + 801)
NUM_WHITE, NUM_SCALE = 160, 2                # the digit read's text mask, and how much the cells are enlarged
NEAR_PUBLISHED = 0.7                         # with the published database (complete), a read this close is that name                        # a stat read whose points are this far from the bar's is a misread
TOP_WHITE = 190  # the first move sits on the card's pale band, which the usual text mask keeps: read again whiter
MIN_MOVE_CONF = 0.4  # below this a move line is often two lines run together, placed between them
STAT_WORDS = ("attack", "defense", "speed", "sp atk", "sp def", "5p atk", "5p def", "5p det", "sp det")
TYPE_RGB = {
    "Normal": (159, 161, 159), "Fire": (230, 40, 41), "Water": (41, 128, 239), "Electric": (250, 192, 0),
    "Grass": (63, 161, 41), "Ice": (61, 206, 243), "Fighting": (255, 128, 0), "Poison": (145, 65, 203),
    "Ground": (145, 81, 33), "Flying": (129, 185, 239), "Psychic": (239, 65, 121), "Bug": (145, 161, 25),
    "Rock": (175, 169, 129), "Ghost": (112, 65, 112), "Dragon": (80, 96, 225), "Dark": (98, 77, 78),
    "Steel": (96, 161, 184), "Fairy": (239, 112, 239),
}


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", s.lower().replace("’", "'").replace("'", "")).strip()


class Names:
    """The game's names and data (sim.db: the published database when it's pulled) the cards are checked against."""

    def __init__(self):
        conn = db.connect()
        self.lists = {t: [r[0] for r in conn.execute(f"SELECT name FROM {t}")] for t in ("abilities", "items", "moves")}
        self.exact = {t: {_norm(n): n for n in names} for t, names in self.lists.items()}
        self.pokemon = [dict(r) for r in conn.execute("SELECT name, slug, form, type1, type2 FROM pokemon WHERE is_mega = 0")]
        self.species = {_norm(p["name"]): p["name"] for p in self.pokemon}
        dex = db.game_data()
        self.learnsets = {k: {_norm(m) for m in v} for k, v in dex["learnsets"].items()}
        base = {p["slug"]: p["name"] for p in dex["pokemon"]}
        self.stone = {_norm(p["stone"]): base.get(p["megaOf"], p["name"]) for p in dex["pokemon"] if p.get("stone")}
        self.abilities = {p["slug"]: {_norm(a) for a in p.get("abilities", [])} for p in dex["pokemon"]}
        self.base = {(f"{p['name']}-{p['form']}" if p["form"] else p["name"]): p["base"] for p in dex["pokemon"] if not p.get("megaOf")}

    def snap(self, table: str, text: Optional[str], conf: float = 0.0) -> Optional[str]:
        """The name ``text`` reads as (icons in front of it read as stray letters: dropped). A name the
        database doesn't have (a newer one than its export) is kept as read when it was read surely and looks
        like words; otherwise None."""
        if not text:
            return None
        words = text.split()
        tails = [" ".join(words[i:]) for i in range(len(words))]
        for t in tails:
            if _norm(t) in self.exact[table]:
                return self.exact[table][_norm(t)]
        for cutoff in (0.85, NEAR_PUBLISHED) if db.published() else (0.85,):
            for t in tails:
                near = difflib.get_close_matches(_norm(t), list(self.exact[table]), n=1, cutoff=cutoff)
                if near:
                    return self.exact[table][near[0]]
        if db.published():
            return None  # the published names are complete: what's like none of them is a misread
        while words and (len(words[0]) <= 2 or not re.fullmatch(r"[A-Za-z][\w'’-]*", words[0])):
            words = words[1:]  # the icon's stray letters
        clean = " ".join(words)
        # A move kept as read needs two words: one alone is often the end of a longer one ("Meteor").
        ok = (conf >= 0.65 and len(words) >= (2 if table == "moves" else 1)
              and all(re.fullmatch(r"[A-Za-z][A-Za-z'’-]{2,}", w) for w in words))
        return clean if ok else None

    def resolve(self, name: Optional[str], types: Sequence[str], item: Optional[str], moves: Sequence[str],
                ability: Optional[str] = None) -> Optional[str]:
        """The species: the name itself when it's a Pokémon's (the form its types match), else a Mega Stone's
        Pokémon, else the one Pokémon of these types that learns all these moves (and, when several do, has this
        ability: Armor Tail tells Farigiraf from the other Normal/Psychic Trick Room users)."""
        want = {t.lower() for t in types}
        types_of = lambda p: {str(t).lower() for t in (p["type1"], p["type2"]) if t}
        label = lambda p: f"{p['name']}-{p['form']}" if p["form"] else p["name"]
        key = _norm(name or "")
        near = key in self.species and key or next(iter(difflib.get_close_matches(key, list(self.species), n=1, cutoff=0.85)), None)
        if near:
            forms = [p for p in self.pokemon if _norm(p["name"]) == near]
            return label(max(forms, key=lambda p: (types_of(p) == want, not p["form"])))
        if item and _norm(item) in self.stone:
            return self.stone[_norm(item)]
        if not want:
            return None
        known = {_norm(m) for m in moves if m}
        fits = [p for p in self.pokemon if types_of(p) == want and known <= self.learnsets.get(p["slug"], set())]
        if len(fits) > 1 and ability:
            fits = [p for p in fits if _norm(ability) in self.abilities.get(p["slug"], set())]
        return label(fits[0]) if len(fits) == 1 else None


_NAMES: Optional[Names] = None


def names() -> Names:
    global _NAMES
    if _NAMES is None:
        _NAMES = Names()
    return _NAMES


def _place(t: dict):
    """(column, row, field) of an OCR line on the cards: field "name", "ability", "item" or a move index; or None."""
    col = 0 if t["x"] < 0.5 else 1
    row = max((r for r in range(3) if t["y"] >= ROW_Y[r] - 0.03), default=0)  # the card it's in (below its top)
    dy = t["y"] - ROW_Y[row]
    if not -0.03 <= dy < 0.16:
        return None
    if t["x"] >= MOVES_X[col]:
        k = round((dy - 0.006) / MOVE_PITCH)
        return (col, row, k) if 0 <= k <= 3 else None
    lo, hi = INFO_X[col]
    if not lo <= t["x"] < hi:
        return None
    field = "name" if dy < 0.025 else "ability" if dy < 0.07 else "item" if dy < 0.12 else None
    return (col, row, field) if field else None


def is_stats(texts: List[dict]) -> bool:
    """The summary's Stats tab: six or more stat names where the cards' stat lines are."""
    return sum(1 for t in texts if _stat_line(t) is not None and any(w in _norm(t["text"]) for w in STAT_WORDS)) >= 6


def is_share(texts: List[dict]) -> bool:
    """A team summary: three or more cards with an ability (read exactly) where the cards keep it, or its Stats tab."""
    abilities = names().exact["abilities"]
    return (sum(1 for t in texts if (_place(t) or (0, 0, ""))[2] == "ability" and _norm(t["text"]) in abilities) >= 3
            or is_stats(texts))


def _stat_line(t: dict):
    """(column, row, line) of an OCR line on a card's stat lines, or None."""
    col = 0 if t["x"] < 0.5 else 1
    for row, y in enumerate(ROW_Y):
        for k, dy in enumerate(STAT_DY):
            if abs(t["y"] - (y + dy)) < 0.015:
                return col, row, k
    return None


def nature_arrows(im: Optional[np.ndarray], col: int, row: int):
    """(raised, lowered) stat by the arrows beside the stat names: pink up, blue down (None for each not seen)."""
    up = down = None
    if im is None:
        return None
    for half in range(2):
        for k in range(3):
            y = round(1080 * (ROW_Y[row] + STAT_DY[k]))
            x = ARROW_X[half] + 801 * col
            reg = im[y - ARROW_HALF:y + ARROW_HALF, x:x + ARROW_W].astype(int)
            r, g, b = reg[..., 0], reg[..., 1], reg[..., 2]
            stat = STATS[half * 3 + k]
            if ((r - g > 45) & (r > 200)).sum() >= ARROW_MIN:
                up = stat
            elif ((g - r > 35) & (b > 190)).sum() >= ARROW_MIN:
                down = stat
    return up, down


def stat_bars(im: Optional[np.ndarray], col: int, row: int) -> Dict[str, float]:
    """Each stat's points as its bar shows them (the orange part of BAR_LEN px is points / 32): within a point."""
    if im is None:
        return {}
    out = {}
    for i, k in enumerate(STATS):
        half, line = divmod(i, 3)
        y, x = round(1080 * (ROW_Y[row] + STAT_DY[line])), BAR_X[half] + 801 * col
        seg = im[y - 2:y + 3, x - 4:x + BAR_LEN + 5].astype(int)
        out[k] = float(((seg[..., 0] > 170) & (seg[..., 2] < 110)).any(axis=0).sum()) / BAR_LEN * 32
    return out


def stat_numbers(im: Optional[np.ndarray]) -> List[Dict[str, int]]:
    """Each card's six stats read as digits only (Tesseract: one call for all 36; see ocr.digits); [] without it."""
    if im is None or ocr.backend() != "tesseract":
        return []
    cells = []
    for i in range(6):
        row, col = divmod(i, 2)
        for half in range(2):
            for k in range(3):
                y, x = round(1080 * (ROW_Y[row] + STAT_DY[k])), NUM_X[half] + 801 * col
                c = im[y - NUM_HALF:y + NUM_HALF, x:x + NUM_W].astype(int)
                lo, hi = c.min(axis=2), c.max(axis=2)
                mask = np.where((lo > NUM_WHITE) & (hi - lo < 60), 0, 255).astype(np.uint8)
                cells.append(np.pad(np.kron(mask, np.ones((NUM_SCALE, NUM_SCALE), np.uint8)), ((10, 10), (20, 20)),
                                    constant_values=255))
    read = ocr.digits(cells)
    # The cells' order per card: the left half's three (HP, Attack, Defense), then the right's: STATS' order.
    return [{k: int(n) for k, n in zip(STATS, read[i * 6:i * 6 + 6]) if n and 2 <= len(n) <= 3} for i in range(6)]


def stat_points(species: Optional[str], nature: Optional[str], stats: Dict[str, Counter],
                bars: Dict[str, float]) -> Optional[Dict[str, Optional[int]]]:
    """Each stat's points (0-32) from the stats the card showed (votes across frames), at level 50: the one the bar
    agrees with (else the most read), or the bar's own when no read fits; None for a stat with neither."""
    base = names().base.get(species or "")
    if not base or not nature or not (stats or bars):
        return None
    up, down = next(((u, d) for (u, d), n in NATURES.items() if n == nature), (None, None))
    out: Dict[str, Optional[int]] = {}
    for k in STATS:
        core = (2 * base[k] + 31) * 50 // 100
        mult = 1.1 if k == up else 0.9 if k == down else 1.0
        calc = (lambda sp: core + 60 + sp) if k == "hp" else (lambda sp: int((core + 5 + sp) * mult))
        reads: Counter = Counter()
        for value, n in stats.get(k, Counter()).items():
            sp = next((sp for sp in range(33) if calc(sp) == value), None)
            if sp is not None:
                reads[sp] += n
        bar = bars.get(k)
        if bar is not None:
            near = [sp for sp in reads if abs(sp - bar) <= BAR_TRUST]
            out[k] = max(near, key=lambda sp: (reads[sp], -abs(sp - bar))) if near else min(32, round(bar))
        else:
            out[k] = reads.most_common(1)[0][0] if reads else None
    return out


def badge_types(im: Optional[np.ndarray], col: int, row: int) -> List[str]:
    """The card's type badges by colour (a badge has a white symbol; an empty slot is the header's purple)."""
    if im is None:
        return []
    out = []
    y = BADGE_Y[row]
    for x in BADGE_X[col]:
        b = im[y - BADGE_HALF:y + BADGE_HALF, x - BADGE_HALF:x + BADGE_HALF].reshape(-1, 3)
        white = b.min(axis=1) > 200
        if white.sum() < 30 or (~white).sum() < 30:
            continue
        c = np.median(b[~white], axis=0)
        out.append(min(TYPE_RGB, key=lambda k: float(np.linalg.norm(c - np.array(TYPE_RGB[k])))))
    return out


def read_share(texts: List[dict], im: Optional[np.ndarray], top: Sequence[dict] = ()) -> Dict:
    """One frame: the team's name (None while sharing: "Team ID") and the six cards, left column first. `top`: the
    frame read again with ``ocr.read(white=TOP_WHITE)``, for each card's first move."""
    n = names()
    head = next((t["text"].strip() for t in texts if 0.09 < t["y"] < 0.14 and 0.25 < t["x"] < 0.48), None)
    team = None if not head or _norm(head).startswith("team id") else head
    # The game numbers the cards across: 1 2 / 3 4 / 5 6.
    stats_tab = is_stats(texts)
    numbers = stat_numbers(im) if stats_tab else []
    cards = [{"name": None, "ability": None, "item": None, "moves": [None] * 4, "types": badge_types(im, c, r),
              "nature": nature_arrows(im, c, r) if stats_tab else None, "stats": {},
              "bars": stat_bars(im, c, r) if stats_tab else {}}
             for r in range(3) for c in (0, 1)]
    for t in texts:
        line = _stat_line(t) if stats_tab else None
        if line and re.fullmatch(r"\d{2,3}", t["text"].strip()):
            col, row, k = line
            for half, (lo, hi) in enumerate(VALUE_X):
                if lo + COL_DX * col <= t["x"] < hi + COL_DX * col:
                    cards[row * 2 + col]["stats"][STATS[half * 3 + k]] = int(t["text"])
            continue
        p = _place(t)
        if p is None:
            continue
        col, row, field = p
        if stats_tab and field != "name":
            continue  # the Stats tab has no ability, item or moves: its stat lines sit where they would be
        card = cards[row * 2 + col]
        conf = float(t.get("conf", 0))
        if isinstance(field, int):
            if conf >= MIN_MOVE_CONF:
                card["moves"][field] = n.snap("moves", t["text"], conf) or card["moves"][field]
        elif field == "name":
            name = re.sub(r"^\W*(\w{1,2}\s+)?", "", t["text"].strip())
            if len(re.sub(r"\W", "", name)) > len(re.sub(r"\W", "", card["name"] or "")):
                card["name"] = name  # the fullest text: a stray letter can sit beside the name
        else:
            card[field] = n.snap("abilities" if field == "ability" else "items", t["text"], conf) or card[field]
    for card, read in zip(cards, numbers):
        card["stats"].update(read)  # the digit read wins: it reads narrow numbers the screen's read loses
    for t in top:  # the whiter read: each card's first move (its pale band), and any move the first read missed
        p = _place(t)
        if p and isinstance(p[2], int) and (p[2] == 0 or cards[p[1] * 2 + p[0]]["moves"][p[2]] is None):
            moves = cards[p[1] * 2 + p[0]]["moves"]
            moves[p[2]] = n.snap("moves", t["text"], float(t.get("conf", 0))) or moves[p[2]]
    return {"team": team, "cards": cards}


class ShareTeam:
    """A team summary assembled from frames: every field is the value most frames read."""

    def __init__(self):
        self.teams: Counter = Counter()
        self.votes = [{"name": Counter(), "ability": Counter(), "item": Counter(), "types": Counter(),
                       "moves": [Counter() for _ in range(4)], "nature": Counter(),
                       "stats": {k: Counter() for k in STATS}, "bars": {k: [] for k in STATS}} for _ in range(6)]
        self.version = 0
        self._key = None

    def same(self, read: Dict) -> bool:
        """Is this frame's team this one (most cards' names alike)? A different team starts a new ShareTeam."""
        mine = [self._best(v["name"]) for v in self.votes]
        pairs = [(a, c["name"]) for a, c in zip(mine, read["cards"]) if a and c["name"]]
        return not pairs or sum(difflib.SequenceMatcher(None, _norm(a), _norm(b)).ratio() > 0.7 for a, b in pairs) * 2 >= len(pairs)

    @staticmethod
    def _best(c: Counter):
        return c.most_common(1)[0][0] if c else None

    def feed(self, read: Dict) -> None:
        if read.get("team"):
            self.teams[read["team"]] += 1
        for v, card in zip(self.votes, read["cards"]):
            for f in ("name", "ability", "item"):
                if card[f]:
                    v[f][card[f]] += 1
            if card["types"]:
                v["types"][tuple(card["types"])] += 1
            for c, m in zip(v["moves"], card["moves"]):
                if m:
                    c[m] += 1
            if card.get("nature"):
                v["nature"][card["nature"]] += 1
            for k, n in card.get("stats", {}).items():
                v["stats"][k][n] += 1
            for k, b in card.get("bars", {}).items():
                v["bars"][k].append(b)
        key = repr(self._fields())
        if key != self._key:
            self._key, self.version = key, self.version + 1

    def _fields(self) -> List[Dict]:
        return [{"name": self._best(v["name"]), "ability": self._best(v["ability"]), "item": self._best(v["item"]),
                 "types": list(self._best(v["types"]) or ()), "moves": [self._best(c) for c in v["moves"]],
                 "nature": self._best(v["nature"]), "stats": {k: self._best(c) for k, c in v["stats"].items() if c}}
                for v in self.votes]

    def snapshot(self) -> Dict:
        """The team as box.BoxTeam.snapshot() gives it: each card's species, item, ability, moves, and a paste.
        Natures and stat points once the Stats tab was shown; the team's name when the header showed it, else its
        first names."""
        n = names()
        slots = []
        for f, v in zip(self._fields(), self.votes):
            if not f["name"] or not (f["ability"] or f["item"] or any(f["moves"]) or f["stats"]):
                continue  # an empty card (a stray letter isn't a Pokémon)
            moves = [m for m in f["moves"] if m]
            species = n.resolve(f["name"], f["types"], f["item"], moves, f["ability"])
            base = (species or "").split("-")[0]
            if species and difflib.SequenceMatcher(None, _norm(f["name"]), _norm(base)).ratio() >= 0.8:
                f["name"] = base  # the species' name, misread ("Incineroat"): not a nickname
            nature = NATURES.get(f["nature"], "Serious") if f["nature"] else None
            slots.append({"name": f["name"], "nickname": f["name"], "species": species, "item": f["item"],
                          "ability": f["ability"], "nature": nature, "sp": stat_points(species, nature, v["stats"], {k: float(np.median(b)) for k, b in v["bars"].items() if b}),
                          "moves": moves, "complete": False})
        team = self._best(self.teams) or ("Shared team - " + " ".join(s["name"] for s in slots[:3]) if slots else None)
        return {"team": team, "version": self.version, "slots": slots, "complete": 0, "paste": paste(slots)}
