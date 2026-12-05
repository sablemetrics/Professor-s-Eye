"""Practice / casual advice from the tracked battle state and the meta data (read-only database):
what each opposing Pokémon on the field usually runs (moves, item, ability, from the format's usage),
what it has already shown, and the speed order on the field (Trick Room / Tailwind applied).

With your team (``BillBotAdvisor``): BillBot's own pick (policy + decision-time search) at the tracked
position, rebuilt as a poke-env battle (``rebuild``), and the post-game review (``review``): each
turn, what you did vs what BillBot would have done, and where its value estimate dropped most.

ponytail: base-Speed order (no stat points, natures, Choice Scarf or boosts) and usage-based sets.
"""
from __future__ import annotations

import sqlite3
from typing import Dict, List, Optional


def _pokemon(conn: sqlite3.Connection, name: str, mega: bool) -> Optional[sqlite3.Row]:
    """The pokemon row for a name as the game shows it ("Gholdengo", "Mega Charizard X")."""
    if name.lower().startswith("mega "):
        name, mega = name[5:], True
    base, _, suffix = name.partition(" ")
    rows = conn.execute("SELECT id, name, form, is_mega, spe FROM pokemon WHERE name IN (?, ?) ORDER BY is_mega",
                        (name, base)).fetchall()
    if mega:
        megas = [r for r in rows if r["is_mega"]]
        return next((r for r in megas if suffix and (r["form"] or "").endswith(suffix)), megas[0] if megas else None) \
            or (rows[0] if rows else None)
    return next((r for r in rows if r["name"] == name and not r["is_mega"]), rows[0] if rows else None)


def likely_set(conn: sqlite3.Connection, format_id: int, pokemon_id: int, top: int = 6) -> Dict[str, List[Dict]]:
    """{"move": [...], "item": [...], "ability": [...]}: the most-used of each, with their share."""
    out: Dict[str, List[Dict]] = {}
    for kind, table in (("move", "moves"), ("item", "items"), ("ability", "abilities")):
        out[kind] = [
            {"name": r["name"], "share": round(r["share"], 3)}
            for r in conn.execute(
                f"SELECT t.name, d.share FROM usage_detail d JOIN {table} t ON t.id = d.ref_id "
                "WHERE d.format_id = ? AND d.pokemon_id = ? AND d.kind = ? ORDER BY d.share DESC LIMIT ?",
                (format_id, pokemon_id, kind, top if kind == "move" else 3))
        ]
    return out


def advise(conn: sqlite3.Connection, format_id: int, state: Dict) -> Dict[str, object]:
    field = state["field"]
    foes = []
    speeds = []
    for side in ("you", "foe"):
        for name in state["sides"][side]["active"]:
            seen = state["sides"][side]["seen"].get(name, {})
            mega = seen.get("mega")
            row = _pokemon(conn, mega if isinstance(mega, str) else name, bool(mega))
            spe = int(row["spe"]) if row else None
            if spe is not None:
                speeds.append({"side": side, "name": name, "base": spe * (2 if field["tailwind"][side] else 1)})
            if side == "foe":
                foes.append({
                    "name": name, "hp": seen.get("hp"), "shown": seen.get("moves", []),
                    "likely": likely_set(conn, format_id, int(row["id"])) if row else None,
                })
    preview = (state.get("preview") or {}).get("foe") or []
    if not foes and preview:  # team preview: their six
        for name in preview:
            row = _pokemon(conn, name, False)
            foes.append({"name": name, "hp": None, "shown": [],
                         "likely": likely_set(conn, format_id, int(row["id"])) if row else None})
            if row:
                speeds.append({"side": "foe", "name": name, "base": int(row["spe"])})
    speeds.sort(key=lambda s: s["base"], reverse=not field["trick_room"])
    return {"foes": foes, "speed_order": speeds,
            "notes": [n for n in ("Trick Room: slower Pokémon move first" if field["trick_room"] else None,) if n]}


# ── BillBot's move choice for the tracked position ──
_WEATHER_ID = {"rain": "RainDance", "sun": "SunnyDay", "sand": "Sandstorm", "snow": "Snowscape"}
_NATURE = {"Lonely": ("atk", "def"), "Brave": ("atk", "spe"), "Adamant": ("atk", "spa"), "Naughty": ("atk", "spd"),
           "Bold": ("def", "atk"), "Relaxed": ("def", "spe"), "Impish": ("def", "spa"), "Lax": ("def", "spd"),
           "Timid": ("spe", "atk"), "Hasty": ("spe", "def"), "Jolly": ("spe", "spa"), "Naive": ("spe", "spd"),
           "Modest": ("spa", "atk"), "Mild": ("spa", "def"), "Quiet": ("spa", "spe"), "Rash": ("spa", "spd"),
           "Calm": ("spd", "atk"), "Gentle": ("spd", "def"), "Sassy": ("spd", "spe"), "Careful": ("spd", "spa")}
_STATS = ("hp", "atk", "def", "spa", "spd", "spe")


def _id(s: str) -> str:
    return "".join(c for c in (s or "").lower() if c.isalnum())


def stats(base: Dict[str, int], sp: Dict[str, int], nature: Optional[str]) -> Dict[str, int]:
    """Level-50 Champions stats (the local server's champions mod): HP = base + SP + 75, others
    (base + SP + 20) × nature."""
    up, down = _NATURE.get(nature or "", (None, None))
    out = {"hp": base["hp"] + sp.get("hp", 0) + 75}
    for k in _STATS[1:]:
        v = base[k] + sp.get(k, 0) + 20
        out[k] = v * 110 // 100 if k == up else v * 90 // 100 if k == down else v
    return out


def battle_tag(conn: sqlite3.Connection, format_id: int) -> str:
    """A battle tag predict.py reads the format from ("…regmc-1"; National Dex otherwise)."""
    name = conn.execute("SELECT name FROM formats WHERE id = ?", (format_id,)).fetchone()
    m = name and __import__("re").match(r"Regulation ([A-Z])-([A-Z])$", name["name"])
    return f"battle-gen9championsvgc2026reg{m.group(1).lower()}{m.group(2).lower()}-1" if m else "battle-tutor-1"


def rebuild(conn: sqlite3.Connection, state: Dict, team, tag: str):
    """A poke-env DoubleBattle at the tracked position, from your side: your team (a db.Team, its
    exact sets) with your actives first, their actives with the moves they've shown, HP, field, and
    their team-preview six (``|poke|``, so search can expect switches to the ones not seen yet). With
    no actives yet and their six known: the team-preview decision. None when an active of yours
    isn't on ``team``.

    ponytail: the position goes in as Showdown protocol lines and a request, as the server would
    send them; their seen bench / fainted Pokémon are switched in and out first so poke-env knows
    them; form names are the game's display names (a "Rotom" stays base Rotom)."""
    import logging
    from poke_env.battle.double_battle import DoubleBattle
    from poke_env.data import GenData
    from ..billbot.predict import mega_forms

    moves_dex = GenData.from_gen(9).moves
    you, foe = state["sides"]["you"], state["sides"]["foe"]
    by_id = {_id(s.species): s for s in team.slots}

    def slot_of(name: str):
        return by_id.get(_id(name)) or next((s for k, s in by_id.items() if k.startswith(_id(name))), None)

    preview = [n for n in (state.get("preview") or {}).get("foe") or [] if n]
    actives = [slot_of(n) for n in you["active"]]
    if None in actives or (not actives and not preview):
        return None
    order = actives + [s for s in team.slots if s not in actives]
    megas = mega_forms()
    mega_used = any(m.get("mega") for m in you["seen"].values())
    side, active_req = [], []
    turn = max(1, int(state.get("turn") or 1))
    first = lambda seen: seen.get("in_turn") is None or seen["in_turn"] >= turn - 1  # no action since it came in
    for i, s in enumerate(order):
        seen = next((v for k, v in you["seen"].items() if slot_of(k) is s), {})
        mega_form = megas.get(_id(s.item or "")) if seen.get("mega") else None  # Mega Evolved: by its stone
        mega_ab = (mega_form or {}).get("ability")
        row = conn.execute("SELECT id FROM pokemon WHERE slug = ?", (mega_form["slug"],)).fetchone() if mega_form \
            else _pokemon(conn, s.species, False)
        base = dict(conn.execute("SELECT hp, atk, def, spa, spd, spe FROM pokemon WHERE id = ?", (row["id"],)).fetchone()) \
            if row else {k: 80 for k in _STATS}
        st = stats(base, s.spread, s.nature)
        fainted = any(slot_of(n) is s for n in you["fainted"])
        hp = 0 if fainted else st["hp"] if seen.get("hp") is None else round(st["hp"] * float(seen["hp"]) / 100)
        side.append({
            "ident": f"p1: {s.species}", "details": f"{s.species}, L50", "active": i < len(actives),
            "condition": f"0/{st['hp']} fnt" if fainted else f"{hp}/{st['hp']}",  # max HP kept, as live
            "stats": {k: st[k] for k in _STATS[1:]},
            "moves": [_id(m) for m in s.moves], "baseAbility": _id(s.ability or ""), "ability": mega_ab or _id(s.ability or ""),
            "item": _id(s.item or ""), "pokeball": "pokeball",
        })
        if i < len(actives):
            active_req.append({
                "moves": [{"move": m, "id": _id(m), "pp": 16, "maxpp": 16,
                           "disabled": _id(m) in ("fakeout", "firstimpression") and not first(seen),
                           "target": moves_dex.get(_id(m), {}).get("target", "normal")} for m in s.moves],
                "canMegaEvo": not mega_used and _id(s.item or "") in megas,
            })
    b = DoubleBattle(tag, "you", logging.getLogger("tutor.rebuild"), gen=9)
    b.player_role = "p1"
    lines = [["", "player", "p1", "you", ""], ["", "player", "p2", "foe", ""], ["", "gametype", "doubles"]]
    lines += [["", "poke", "p2", f"{name}, L50", ""] for name in preview]
    if not actives:  # team preview
        for line in lines:
            b.parse_message(line)
        b.parse_request({"teamPreview": True, "side": {"name": "you", "id": "p1", "pokemon": side}, "rqid": 1})
        return b
    for name in [n for n in foe["seen"] if n not in foe["active"]]:  # their bench we've seen
        lines.append(["", "switch", f"p2a: {name}", f"{name}, L50", "100/100"])
        if name in foe["fainted"]:
            lines.append(["", "faint", f"p2a: {name}"])
    for i, name in enumerate(you["active"]):
        lines.append(["", "switch", f"p1{'ab'[i]}: {order[i].species}", f"{order[i].species}, L50",
                      side[i]["condition"]])
    for i, name in enumerate(foe["active"]):
        seen = foe["seen"].get(name, {})
        hp = 100 if seen.get("hp") is None else round(float(seen["hp"]))
        pos = f"p2{'ab'[i]}: {name}"
        lines.append(["", "switch", pos, f"{name}, L50", f"{hp}/100"])
        if isinstance(seen.get("mega"), str) or seen.get("mega"):
            lines.append(["", "-mega", pos, name, ""])
        for mv in seen.get("moves", []):
            lines.append(["", "move", pos, mv, f"p1a: {order[0].species}"])
    f = state["field"]
    if f.get("weather"):
        lines.append(["", "-weather", _WEATHER_ID[f["weather"]]])
    if f.get("terrain"):
        lines.append(["", "-fieldstart", f"move: {f['terrain'].title()} Terrain"])
    if f.get("trick_room"):
        lines.append(["", "-fieldstart", "move: Trick Room"])
    for who, n in f["tailwind"].items():
        if n:
            lines.append(["", "-sidestart", f"{'p1: you' if who == 'you' else 'p2: foe'}", "move: Tailwind"])
    lines.append(["", "turn", str(max(1, state["turn"]))])
    for line in lines:
        b.parse_message(line)
    b.parse_request({"active": active_req, "side": {"name": "you", "id": "p1", "pokemon": side}, "rqid": 1})
    b.speed_bounds = speed_bounds(state, {s.species: int(x["stats"]["spe"]) for s, x in zip(order, side)}, slot_of)
    # Out since an earlier turn: past its first turn (no Fake Out from it, on either side, in search).
    for mon, seen in [*zip(b.active_pokemon, [next((v for k, v in you["seen"].items() if slot_of(k) is s), {}) for s in order]),
                      *zip(b.opponent_active_pokemon, [foe["seen"].get(n, {}) for n in foe["active"]])]:
        if mon is not None:
            mon._active_turns = 1 if first(seen) else 2
    return b


def speed_bounds(state: Dict, my_speed: Dict[str, int], slot_of) -> Dict[str, List[float]]:
    """Bounds on their Speed from the tracker's speed clues (fastest first) and your exact Speeds:
    BillBot's search clamps its guess of their Speed to them (as speedclues.py does in its own games)."""
    from ..billbot.dex import to_id
    bounds: Dict[str, List[float]] = {}
    for c in state.get("speed") or []:
        tw = set(c.get("tailwind") or [])
        order = c["order"]
        for i, a in enumerate(order):
            for b in order[i + 1:]:
                if a["foe"] == b["foe"]:
                    continue
                mine, theirs = (b, a) if a["foe"] else (a, b)
                slot = slot_of(mine["actor"])
                if slot is None or slot.species not in my_speed:
                    continue
                spe = my_speed[slot.species] * (2 if "you" in tw else 1) / (2 if "foe" in tw else 1)
                lo, hi = bounds.get(to_id(theirs["actor"]), [0.0, float("inf")])
                lo, hi = (max(lo, spe), hi) if a["foe"] else (lo, min(hi, spe))
                if lo <= hi:
                    bounds[to_id(theirs["actor"])] = [lo, hi]
    return bounds


class BillBotAdvisor:
    """BillBot (its policy + decision-time search) choosing your move at the tracked position."""

    def __init__(self, team, format_id: int):
        from .. import db
        from ..billbot.player import BillBotPlayer
        from ..billbot.train import DEFAULT_WEIGHTS
        self.team, self.format_id = team, format_id
        conn = db.connect()
        self.tag = battle_tag(conn, format_id)
        conn.close()
        self.player = BillBotPlayer(battle_format="gen9championsdoublescustomgame", team=None,
                                    weights_path=str(DEFAULT_WEIGHTS) if DEFAULT_WEIGHTS.exists() else None,
                                    start_listening=False, deterministic=True, record_experience=False, search=True)
        self.player.decision_log = {}

    def advise(self, conn: sqlite3.Connection, state: Dict) -> Optional[Dict]:
        """{"slots": [{"pokemon", "chosen", "options": [{"move", "p"}]}], "value"} or None (no position);
        at team preview (their six known, no one out yet) {"preview": {"bring", "leads"}} instead."""
        if not state["sides"]["you"]["active"] and not state["sides"]["foe"]["active"]:
            return self._preview(conn, state)
        if not state["sides"]["you"]["active"] or not state["sides"]["foe"]["active"]:
            return None
        battle = rebuild(conn, state, self.team, self.tag)
        if battle is None:
            return None
        before = self.player.n_fallbacks
        self.player.decision_log.clear()
        self.player.choose_move(battle)
        rec = (self.player.decision_log.get(battle.battle_tag) or [None])[-1]
        if rec is None or self.player.n_fallbacks > before:
            return None
        return {"value": round(rec["value"], 3), "searched": "search" in rec,
                "slots": [{k: s[k] for k in ("pokemon", "chosen", "options")} for s in rec["slots"]]}


    def _preview(self, conn: sqlite3.Connection, state: Dict) -> Optional[Dict]:
        """BillBot's four and its two leads against their six (obs.team_preview_order)."""
        from ..billbot.obs import team_preview_order
        battle = rebuild(conn, state, self.team, self.tag)
        if battle is None:
            return None
        names = [s.species for s in self.team.slots]
        picks = [names[i - 1] for i in team_preview_order(battle) if 0 < i <= len(names)]
        return {"value": None, "searched": False, "slots": [], "preview": {"leads": picks[:2], "back": picks[2:4]}}


def review(advisor: BillBotAdvisor, conn: sqlite3.Connection, starts: Dict[int, Dict], log: List[Dict]) -> List[Dict]:
    """Post-game report: each turn, what you did vs BillBot's pick from the position at the start of
    that turn, and its value estimate; the biggest drop in value marks the turning point."""
    out = []
    for t in log:
        start = starts.get(t["turn"])
        adv = advisor.advise(conn, start) if start else None
        if adv is None:
            continue
        did = {str(e["actor"]): str(e["move"])
               for e in t["events"] if not e.get("foe") and e["type"] == "move_used"}
        slots = []
        for s in adv["slots"]:
            mine = next((v for k, v in did.items() if _id(k) and _id(s["pokemon"] or "").startswith(_id(k))), None)
            slots.append({**s, "you": mine, "agree": bool(mine) and str(s["chosen"]).startswith(mine)})
        out.append({"turn": t["turn"], "value": adv["value"], "slots": slots})
    drops = [(out[i - 1]["value"] - out[i]["value"], i) for i in range(1, len(out))]
    if drops and max(drops)[0] > 0.1:
        out[max(drops)[1] - 1]["turning_point"] = True  # the turn whose result lost the most
    return out


def review_text(rows: List[Dict]) -> str:
    lines = []
    for r in rows:
        lines.append(f"Turn {r['turn']}  (BillBot's value {r['value']:+.2f})" + ("  ← turning point" if r.get("turning_point") else ""))
        for s in r["slots"]:
            mark = "✓" if s["agree"] else "·"
            lines.append(f"  {mark} {s['pokemon']}: you {s['you'] or '?'}; BillBot {s['chosen']}")
    return "\n".join(lines)
