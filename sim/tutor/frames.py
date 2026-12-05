"""What a frame shows, from its text (ocr.read) and where it sits: the screen kind and what it says.
Tuned on a recorded Pokémon Champions ranked Doubles match (2026-11-04, 1080p):

  team preview   "Select 4 Pokémon": your six as names (left), theirs as icons (preview.py reads
                 those), trainer names at the top (yours left, theirs right, y ≈ 0.10)
  command        each turn's menu ("FIGHT", "MOVE TIME", "Battle Info"): their actives' names top
                 right (y ≈ 0.05) with HP % below, yours bottom left (y ≈ 0.87) with HP "161/161";
                 the weather / field top left ("Rain", "Tailwind")
  battle text    one line in the box at (0.16, 0.74); it types out letter by letter, so only
                 complete lines (ending ! . ?) count. "LordHadron sent out Pelipper and Sceptile!",
                 "Go! Staraptor and Incineroar!", "LordHadron withdrew Sceptile!", "The opposing
                 Pelipper used Protect!", "Staraptor has Mega Evolved into Mega Staraptor!"
  ability popup  "Pelipper's" over "Drizzle" by the Pokémon's side (x < 0.5 yours), before its effect
  HP boxes       pop up during battle text whenever HP changes, animating to the new value (hp_boxes);
                 the text beside says why: "… was damaged by the recoil!", "… lost some of its HP!" (Life
                 Orb), "… had its HP restored." (Grassy Terrain, berries), "It's super effective on …"
  result         "You defeated LordHadron!" (or a forfeit line), then the WON / LOST screen (your side
                 on the left), a fade to black, then the rewards screen ("VP Earned")

  waiting        "Communicating..." after you've chosen (and as the command screen fades in): not a new turn
  replacement    after a faint, the party screen ("Moves & More", "Stats"); the command screen with one of
                 your actives at 0 HP is that screen fading in, not a new turn

Checked on four more matches (2026-11-04 evening: two wins, a loss, manual switches). ponytail: positions
are fractions of a 16:9 frame; trainer names in other scripts (e.g. Chinese) aren't read (the English
recognizer garbles them, so names that don't look like a name are dropped). Upgrade path: label more
recordings.
"""
from __future__ import annotations

import re
import unicodedata
from functools import lru_cache
from typing import Dict, List, Optional, Set

from .ocr import Text

_FOE = r"(?P<foe>the opposing )?"
# Complete battle-text lines (the box types out letter by letter: partial reads don't end in ! . ?).
_BATTLE = [
    ("mega", re.compile(rf"^{_FOE}(?P<actor>.+?) has mega evolved(?: into (?P<into>.+?))?[!.]$", re.I)),
    ("move_used", re.compile(rf"^{_FOE}(?P<actor>.+?) used (?P<move>.+?)!$", re.I)),
    ("fainted", re.compile(rf"^{_FOE}(?P<actor>.+?) fainted!$", re.I)),
    ("switch_in", re.compile(r"^(?:go! (?P<actors>.+?)|(?P<trainer>.+?) sent out (?P<actors2>.+?))!$", re.I)),
    ("switch_out", re.compile(r"^(?:(?P<actor>[^,]+?), come back!|(?P<trainer>.+?) withdrew (?P<actor2>.+?)!"
                              r"|(?P<actor3>.+?) went back to (?P<trainer2>.+?)!)$", re.I)),
    ("item", re.compile(rf"^{_FOE}(?P<actor>.+?) hung on using its (?P<item>.+?)!$|"
                        rf"^{_FOE.replace('foe', 'foe2')}(?P<actor2>[^']+?)'s (?P<item2>.+? (?:berry|sash|herb|orb|leftovers|band|scarf|specs)) ", re.I)),
    ("weather", re.compile(r"(?P<weather>started to rain|sunlight turned harsh|sandstorm kicked up|started to snow)!$", re.I)),
    ("weather_end", re.compile(r"(?P<weather>rain stopped|sunlight faded|sandstorm subsided|snow stopped)[!.]$", re.I)),
    ("terrain", re.compile(r"(?P<terrain>electricity ran|grass grew|mist swirled|battlefield got weird)", re.I)),
    ("trick_room", re.compile(r"(?P<trick_room>twisted the dimensions|twisted dimensions returned)", re.I)),
    ("tailwind", re.compile(r"tailwind (?:blew from behind|started blowing on) (?P<foe>the opposing )?(?:your )?(?:team|side)", re.I)),
    ("tailwind_end", re.compile(r"(?P<foe>the opposing )?(?:your )?side's tailwind petered out", re.I)),
    ("forfeit", re.compile(r"ended due to a forfeit", re.I)),
    # HP changes with a cause the HP box doesn't show (the box itself is read as hp_boxes)
    ("recoil", re.compile(rf"^{_FOE}(?P<actor>.+?) was damaged by the recoil!$", re.I)),
    ("hp_lost", re.compile(rf"^{_FOE}(?P<actor>.+?) lost some of its HP!$", re.I)),  # Life Orb
    ("healed", re.compile(rf"^{_FOE}(?P<actor>.+?) had its HP restored[!.]$|^{_FOE.replace('foe', 'foe2')}(?P<actor2>.+?) restored (?:a little )?HP", re.I)),
    # Champions words 4× and ¼× hits as "extremely effective" / "mostly ineffective".
    ("effective", re.compile(rf"^it's (?P<how>extremely effective|super effective|not very effective|mostly ineffective) "
                             rf"on {_FOE}(?P<actor>.+?)[!.]$", re.I)),
    ("crit", re.compile(rf"^a critical hit(?: on {_FOE}(?P<actor>.+?))?!$", re.I)),
    ("flinch", re.compile(rf"^{_FOE}(?P<actor>.+?) flinched and couldn't move!$", re.I)),
    ("failed", re.compile(r"^but it failed!$", re.I)),
    ("avoided", re.compile(rf"^{_FOE}(?P<actor>.+?) avoided the attack!$", re.I)),
    ("status", re.compile(rf"^{_FOE}(?P<actor>.+?) (?:is (?P<status>paralyzed)|became (?P<status2>confused))\b.*[!.]$", re.I)),
    ("terrain_end", re.compile(r"^the (?P<terrain>grass|electricity|mist|weirdness) disappeared from the battlefield[!.]$", re.I)),
    ("immune", re.compile(rf"^it doesn't affect {_FOE}(?P<actor>.+?)[!.]*$", re.I)),
    ("protected", re.compile(rf"^{_FOE}(?P<actor>.+?) protected itself!$", re.I)),
    # "The opposing Pelipper and the opposing Sceptile's Attack fell!", "Staraptor's Defense and Sp. Def rose!"
    ("stat", re.compile(r"^(?P<targets>.+?)'s (?P<stats>(?:attack|defense|sp\. atk|sp\. def|speed|accuracy|evasiveness)"
                        r"(?:(?:,| and) (?:attack|defense|sp\. atk|sp\. def|speed|accuracy|evasiveness))*) "
                        r"(?P<change>harshly fell|severely fell|fell|rose drastically|rose sharply|sharply rose|rose)!$", re.I)),
]
_WON = re.compile(r"^(?:you defeated (?P<opponent>.+?)|you won(?: the battle)?)!$", re.I)
_LOST = re.compile(r"^(?:you lost to (?P<opponent>.+?)|(?P<opponent2>.+?) defeated you|you were defeated by (?P<opponent3>.+?))!$", re.I)
_PROMPT = re.compile(r"what will (?P<actor>.+?) do\??$", re.I)  # other games' prompt (and the self-checks)
_COMMAND = re.compile(r"^(fight|move ?ti\w*|battle in\w*|pok[eé]mo[nń])$", re.I)
_STATUS = {"rain": "rain", "harsh sunlight": "sun", "sunlight": "sun", "sandstorm": "sand", "snow": "snow",
           "electric terrain": "electric", "grassy terrain": "grassy", "misty terrain": "misty",
           "psychic terrain": "psychic", "trick room": "trick_room", "tailwind": "tailwind"}


@lru_cache(maxsize=1)
def known_names() -> Optional[Set[str]]:
    """Every Pokémon name in Sablemetrics (lower case), to tell names from other text; None without a database."""
    try:
        from .. import db
        conn = db.connect()
        try:
            return {str(r[0]).lower() for r in conn.execute("SELECT DISTINCT name FROM pokemon")}
        finally:
            conn.close()
    except Exception:
        return None


@lru_cache(maxsize=1)
def known_effects() -> Optional[Dict[str, str]]:
    """Ability and item names (lower case → "ability" / "item"), for popups; None without a database."""
    try:
        from .. import db
        conn = db.connect()
        try:
            out = {str(r[0]).lower(): "item" for r in conn.execute("SELECT name FROM items")}
            out.update({str(r[0]).lower(): "ability" for r in conn.execute("SELECT name FROM abilities")})
            return out
        finally:
            conn.close()
    except Exception:
        return None


@lru_cache(maxsize=1)
def known_moves() -> Optional[Dict[str, str]]:
    """Move names (lower case → as written), to fix OCR slips in "X used Y!"; None without a database."""
    try:
        from .. import db
        conn = db.connect()
        try:
            return {str(r[0]).lower(): str(r[0]) for r in conn.execute("SELECT name FROM moves")}
        finally:
            conn.close()
    except Exception:
        return None


def fix_move(text: str) -> str:
    """An OCR'd move name snapped to the known move it's a slip of ("Wood Hammen" → "Wood Hammer",
    "Protect!" → "Protect", "Focus Blastl" → "Focus Blast"), so a re-read of the same line counts
    once; unknown text unchanged."""
    import difflib
    moves = known_moves()
    t = text.strip().rstrip("!.").strip()
    if moves is None or not t:
        return t or text.strip()
    for c in (t, t[:-1] if t.endswith("l") else None):  # "!" is sometimes read as "l"
        if c and c.lower() in moves:
            return moves[c.lower()]
    close = difflib.get_close_matches(t.lower(), list(moves), n=1, cutoff=0.85)
    return moves[close[0]] if close else t


def plausible_trainer(text: str) -> Optional[str]:
    """A trainer name as read, or None when it can't be one: a name in a script the English recognizer
    garbles comes back as a mix of scripts and symbols ("#3HЯ" for 神奇寶貝)."""
    t = text.strip()
    letters = [c for c in t if c.isalnum()]
    script = lambda c: "LATIN" if c.isascii() else unicodedata.name(c, "?").split(" ")[0]
    if len(letters) < 2 or len(letters) < 0.7 * len(t.replace(" ", "")) or len({script(c) for c in letters}) > 1:
        return None
    return t


def _is_name(text: str) -> bool:
    names = known_names()
    t = text.strip().rstrip(".").lower()
    return t in names if names is not None else bool(re.fullmatch(r"[a-z][a-z .'-]{2,}", t))


def _fields(m: re.Match) -> Dict[str, object]:
    g = {k: v for k, v in m.groupdict().items() if v}
    for k in ("actor2", "actor3", "actors2", "opponent2", "opponent3", "trainer2", "item2", "foe2", "status2"):
        if k in g:
            g[k.rstrip("23")] = g.pop(k)
    if "foe" in g:
        g["foe"] = True
    for k in ("actor", "actors"):
        if k in g:
            g[k] = fix_name(str(g[k]))
    if "move" in g:
        g["move"] = fix_move(str(g["move"]))
    if "opponent" in g and not plausible_trainer(str(g["opponent"])):
        del g["opponent"]
    return g


def fix_name(text: str) -> str:
    """An OCR'd Pokémon name with stray accents / dots fixed when that makes it a known name
    ("Gholdengó" → "Gholdengo") and its title dropped ("Hatterene the Sleepy" → "Hatterene");
    other text unchanged."""
    import unicodedata
    names = known_names()
    t = text.strip().rstrip(".")
    titled = re.fullmatch(r"(.+?) the [A-Z][\w'-]*", t)  # a titled Pokémon: "Hatterene the Sleepy"
    if titled and names is not None and " and " not in t and fix_name(titled.group(1)).lower() in names:
        return fix_name(titled.group(1))
    if names is None or t.lower() in names or " and " in t:
        return t
    fold = lambda s: "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower()
    match = next((n for n in names if fold(n) == fold(t)), None)
    return match.title() if match else t


def _cur_max(text: str) -> Optional[tuple]:
    """Your HP box "64/201" as (64, 201); also when the slash is misread: as a 1 or a 7 ("2021202",
    "1597176" = 159/176), l / I / | / m, with a stray space ("173 1176"). The max is always 3 digits
    (100–400 at level 50); the tracker also rejects a max that isn't the Pokémon's known one."""
    t = text.strip()
    m = re.fullmatch(r"(\d{1,3})\s*/\s*(\d{2,3})", t)
    if m:
        cur, mx = int(m.group(1)), int(m.group(2))
        return (cur, mx) if mx and cur <= mx else None
    m = re.fullmatch(r"(\d{1,3})[17lI|m](\d{3})", t.replace(" ", ""))
    if m:
        cur, mx = int(m.group(1)), int(m.group(2))
        return (cur, mx) if 100 <= mx <= 400 and cur <= mx else None
    return None


def hp_boxes(kept: List[Text]) -> List[Dict[str, object]]:
    """The HP boxes on screen: theirs "53%" under their name (top right, y ≈ 0.12 / 0.06), yours
    "64/201" under yours (bottom left, y ≈ 0.93 / 0.87). They show on the command screen and pop up
    during battle text whenever a Pokémon's HP changes (animating to the new value). Each is
    {"side", "x", "name" (as read, may be garbled; None if unread), "hp" (%), and yours "cur", "max"}."""
    out: List[Dict[str, object]] = []
    cx = lambda t: t["x"] + t["w"] / 2
    cy = lambda t: t["y"] + t["h"] / 2
    word = lambda t: re.fullmatch(r"[A-Za-zÀ-ÿ][\w .'-]{2,}", t["text"].strip()) is not None
    for t in kept:
        txt = t["text"].strip()
        if cx(t) >= 0.5 and 0.09 <= cy(t) < 0.15 and re.fullmatch(r"\d{1,3}\s*%\W*", txt):
            hp, side, names = float(re.match(r"\d+", txt).group()), "foe", [u for u in kept if cx(u) >= 0.5 and cy(u) < 0.09 and word(u)]
            extra: Dict[str, object] = {}
        elif cx(t) < 0.5 and 0.9 <= cy(t) < 0.97 and (split := _cur_max(txt)):
            cur, mx = split
            hp, side, names = round(100 * cur / mx, 1), "you", [u for u in kept if cx(u) < 0.5 and 0.83 <= cy(u) < 0.9 and word(u)]
            extra = {"cur": cur, "max": mx}
        else:
            continue
        if hp > 100:
            continue
        near = min(names, key=lambda n: abs(n["x"] - t["x"]), default=None)
        name = near["text"].strip().rstrip(".") if near is not None and abs(near["x"] - t["x"]) < 0.12 else None
        out.append({"side": side, "x": round(t["x"], 3), "name": name, "hp": hp, **extra})
    return out


def classify(texts: List[Text], min_conf: float = 0.5) -> Dict[str, object]:
    """{"kind": team_preview | move_select | party | battle_text | result | final | after | blank | unknown,
    "events": [...], "fields": {...}, "lines": [...]}. move_select is the command screen (a new turn)."""
    kept = [t for t in texts if t["conf"] >= min_conf and t["text"].strip()]
    lines = [t["text"].strip() for t in kept]
    events: List[Dict[str, object]] = []
    fields: Dict[str, object] = {}
    kind: Optional[str] = None
    if not kept:
        return {"kind": "blank", "events": [], "fields": {}, "lines": []}

    def at(x0: float, x1: float, y0: float, y1: float) -> List[Text]:
        return [t for t in kept if x0 <= t["x"] + t["w"] / 2 < x1 and y0 <= t["y"] + t["h"] / 2 < y1]

    low = " ".join(lines).lower()
    if re.search(r"(choose|select) (\d|four) pok[eé]mon|team preview", low):
        kind = "team_preview"
        fields["left"] = [t["text"].strip() for t in kept if t["x"] + t["w"] / 2 < 0.5]
        fields["right"] = [t["text"].strip() for t in kept if t["x"] + t["w"] / 2 >= 0.5]
        fields["you"] = [fix_name(x) for x in fields["left"] if _is_name(fix_name(x))][:6]  # your six's names
        top = at(0, 1, 0.06, 0.15)
        foe = [t["text"].strip() for t in top if t["x"] > 0.6]
        mine = [t["text"].strip() for t in top if t["x"] + t["w"] < 0.4 and not re.fullmatch(r"[\d:]+", t["text"].strip())]
        if foe and plausible_trainer(foe[0]):
            fields["opponent"] = foe[0]
        if mine:
            fields["trainer"] = mine[0]
    elif any(re.fullmatch(r"moves & more|stats", l, re.I) for l in lines):
        kind = "party"  # choosing a Pokémon / its summary: not a new turn
    elif re.search(r"mmunicat|municating", unicodedata.normalize("NFKD", low)):  # "Çommunicating", "Cutimunicating"
        kind = "waiting"  # your choice is in (or the command screen is fading in): not a new turn
    elif any(_COMMAND.match(l) for l in lines):
        kind = "move_select"
        foe_names = sorted((t for t in at(0.5, 1, 0, 0.09) if _is_name(t["text"])), key=lambda t: t["x"])
        foe_hp = sorted((t for t in at(0.5, 1, 0.09, 0.15) if re.fullmatch(r"\d{1,3}\s*%\W*", t["text"].strip())), key=lambda t: t["x"])
        my_names = sorted((t for t in at(0, 0.5, 0.83, 0.9) if _is_name(t["text"])), key=lambda t: t["x"])
        my_hp = sorted((t for t in at(0, 0.5, 0.9, 0.97) if re.fullmatch(r"\d{1,3}\s*/\s*\d{2,3}", t["text"].strip())), key=lambda t: t["x"])
        fields["foe_active"] = [t["text"].strip().rstrip(".") for t in foe_names][:2]
        fields["you_active"] = [t["text"].strip().rstrip(".") for t in my_names][:2]
        hp: Dict[str, float] = {}
        for t in foe_hp:  # each HP % sits under its Pokémon's name
            near = min(foe_names, key=lambda n: abs(n["x"] - t["x"]), default=None)
            if near is not None and abs(near["x"] - t["x"]) < 0.12:
                hp["foe:" + near["text"].strip().rstrip(".")] = float(re.match(r"\d+", t["text"].strip()).group())
        for t in my_hp:
            near = min(my_names, key=lambda n: abs(n["x"] - t["x"]), default=None)
            cur, mx = (int(v) for v in re.findall(r"\d+", t["text"]))
            if near is not None and abs(near["x"] - t["x"]) < 0.12 and mx and cur <= mx:
                hp["you:" + near["text"].strip().rstrip(".")] = round(100 * cur / mx, 1)
        fields["hp"] = hp
        if any(re.match(r"0\s*/", t["text"].strip()) for t in my_hp):
            kind = "party"  # one of your actives at 0 HP: the replacement screen fading in, not a new turn
        fields["status"] = sorted({_STATUS[k] for t in at(0, 0.35, 0, 0.1) for k in _STATUS
                                   if t["text"].strip().rstrip(".:").lower() == k})
        m = next((_PROMPT.search(l) for l in lines if _PROMPT.search(l)), None)
        if m:  # the self-checks' "What will X do?" prompt: its four options follow
            fields["actor"] = m.group("actor")
            i = next(i for i, l in enumerate(lines) if _PROMPT.search(l))
            fields["options"] = lines[i + 1:i + 5]
    elif any(_PROMPT.search(l) for l in lines):
        kind = "move_select"
        i = next(i for i, l in enumerate(lines) if _PROMPT.search(l))
        fields["actor"] = _PROMPT.search(lines[i]).group("actor")
        fields["options"] = lines[i + 1:i + 5]
    elif re.search(r"vp earned|performance bonus|win streak", low):
        kind = "after"  # the rewards screen after a match
    else:
        big = at(0, 1, 0.45, 0.7)
        won = [t for t in big if re.fullmatch(r"W?ON\W*|WONI", t["text"].strip())]
        lost = [t for t in big if re.match(r"LOST", t["text"].strip())]
        if won or lost:  # the WON / LOST screen: your side is on the left
            kind = "final"
            mine_won = any(t["x"] < 0.5 for t in won) or any(t["x"] >= 0.5 for t in lost)
            fields["result"] = "won" if mine_won else "lost"

    if kind not in ("team_preview", "party"):
        fields["hp_boxes"] = hp_boxes(kept)

    # Ability popups: "Pelipper's" over "Drizzle", on the Pokémon's side.
    for t in kept:
        if t["text"].strip().endswith("'s") and 0.3 < t["y"] < 0.4:
            below = [u for u in kept if 0.02 < u["y"] - t["y"] < 0.08 and abs(u["x"] - t["x"]) < 0.06]
            what = below[0]["text"].strip() if below else ""
            effects = known_effects()
            kind_ = effects.get(what.lower()) if effects is not None else "ability"
            if kind_:  # a known ability or item (a half-drawn popup isn't)
                events.append({"type": kind_, "actor": fix_name(t["text"].strip()[:-2]), kind_: what,
                               **({"foe": True} if t["x"] > 0.5 else {})})

    for line in lines:
        if not re.search(r"[!.?]$", line):
            continue  # still typing out
        m = _WON.match(line) or _LOST.match(line)
        if m:
            kind = kind or "result"
            fields["result"] = "won" if m.re is _WON else "lost"
            fields.update({k: v for k, v in _fields(m).items() if k == "opponent"})
            continue
        for name, pat in _BATTLE:
            m = pat.search(line)
            if not m:
                continue
            f = _fields(m)
            if name == "switch_in":
                foe = "trainer" in f  # "<trainer> sent out …" is theirs, "Go! …" yours
                for actor in re.split(r",\s*|\s+and\s+", str(f.pop("actors"))):
                    events.append({"type": name, "actor": fix_name(actor), **({"foe": True} if foe else {})})
            elif name == "stat":
                change = str(f["change"]).lower()
                n = 3 if "drastic" in change or "severe" in change else 2 if "harsh" in change or "sharp" in change else 1
                events.append({"type": "stat", "change": -n if "fell" in change else n,
                               "stats": [x.strip() for x in re.split(r",| and ", str(f["stats"])) if x.strip()],
                               "targets": [{"actor": fix_name(re.sub(r"^the opposing ", "", x.strip(), flags=re.I)),
                                            "foe": x.strip().lower().startswith("the opposing ")}
                                           for x in re.split(r"\s+and\s+", str(f["targets"]))]})
            elif name == "switch_out":  # "withdrew" / "went back to <trainer>": the tracker knows whose name it is
                events.append({"type": name, "actor": f["actor"], **({"trainer": f["trainer"]} if "trainer" in f else {})})
            else:
                events.append({"type": name, **f})
            break
    battle_events = [e for e in events if e["type"] not in ("ability", "item")]
    return {"kind": kind or ("battle_text" if battle_events else "unknown"), "events": events, "fields": fields, "lines": lines}


def classify_lines(lines: List[str]) -> Dict[str, object]:
    """classify() for plain text lines (synthetic streams and tests)."""
    return classify([{"text": l, "conf": 1.0, "x": 0.0, "y": i / 10, "w": 1.0, "h": 0.1} for i, l in enumerate(lines)])
