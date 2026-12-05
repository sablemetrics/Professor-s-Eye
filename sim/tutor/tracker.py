"""Battle state from the frame stream (frames.classify output): who's active on each side, what
they've shown, HP, the field, and a turn-by-turn log.

Frames arrive a few times a second, so the same text box is read many times: a frame whose lines
match the previous frame's is skipped, and an event equal to the one just logged is dropped.

ponytail: battle text alone doesn't say which slot a switch-in replaces or exact HP; switch-ins
fill a free / fainted slot (else the oldest), and HP comes only from "hp" events (the HP-bar
template matcher, once tuned on recorded clips, emits them). Durations are the usual 5 turns
(weather / terrain from abilities, Trick Room, Tailwind 4); items like Damp Rock aren't seen.
"""
from __future__ import annotations

import json
from functools import lru_cache
from typing import Dict, List, Optional

_WEATHER = {"started to rain": "rain", "sunlight turned harsh": "sun", "sandstorm kicked up": "sand",
            "started to snow": "snow"}
_TERRAIN = {"electricity ran": "electric", "grass grew": "grassy", "mist swirled": "misty",
            "battlefield got weird": "psychic"}


def _side() -> Dict[str, object]:
    return {"active": [], "fainted": [], "seen": {}}


class Tracker:
    def __init__(self) -> None:
        self.turn = 0
        self.sides: Dict[str, Dict] = {"you": _side(), "foe": _side()}
        self.field: Dict[str, object] = {"weather": None, "weather_by": None, "terrain": None, "trick_room": 0,
                                         "tailwind": {"you": 0, "foe": 0}}
        self.result: Optional[str] = None
        self.log: List[Dict[str, object]] = []
        self.prompt: Optional[Dict[str, object]] = None  # the current move-select screen, if any
        self._last_lines: Optional[List[str]] = None
        self._events_since_prompt = True
        self._turns_left: Dict[str, int] = {}
        self.starts: Dict[int, Dict] = {}  # the position at the start of each turn (the post-game review)
        self.preview: Dict[str, List[str]] = {"you": [], "foe": []}  # team preview: the six on each side
        self._preview_manual = False  # entered by hand: screen reads don't overwrite it
        # Their six as read from the icons: each row's options, likeliest first ([display name, species name]).
        self.preview_options: List[List[List[str]]] = []
        self.preview_t: Optional[float] = None  # when team preview first showed (the replay's Team Preview bookmark)
        self.t: Optional[float] = None  # the current frame's time (seconds; video time or wall clock)
        self.started_t: Optional[float] = None  # when the match started (team preview or the first battle text)
        self.ended_t: Optional[float] = None  # when the result showed
        self.final_seen = False  # the WON / LOST screen showed
        self.done = False  # the match is over and its screens are past (fade to black / rewards): stop recording
        self._recent: List[tuple] = []  # (t, event) of the last few seconds, to drop re-reads
        self.opponent: Optional[str] = None  # their trainer name (team preview / the result line)
        self.trainer: Optional[str] = None  # yours
        # HP boxes (frames.hp_boxes): your Pokémon's max HP (to reject misreads like "159/776"), where
        # each one's box sits (to place a box whose name is misread), and a reading waiting to settle.
        self._max: Dict[str, int] = {}
        self._box_x: Dict[str, Dict[str, float]] = {"you": {}, "foe": {}}
        self._pending: Dict[tuple, float] = {}

    # ── feeding ──
    def feed(self, frame: Dict[str, object]) -> None:
        lines = frame.get("lines")
        if lines is not None and lines == self._last_lines:
            return
        self._last_lines = lines  # type: ignore[assignment]
        kind = frame["kind"]
        if kind == "box":  # the Box screen (box.py): a team being read, not a battle
            return
        if self.result and (kind in ("move_select", "team_preview") or frame.get("events")):
            self.__init__()  # the next game, even when its team preview wasn't recognised
        self.t = frame.get("t")  # type: ignore[assignment]
        f = frame.get("fields") or {}
        if kind == "move_select":
            if self._events_since_prompt:  # the command screen after battle text: a new turn
                self._new_turn()
            self.prompt = {"actor": f.get("actor"), "options": f.get("options", [])}  # type: ignore[union-attr]
            if f.get("actor"):
                self._mon("you", str(f["actor"]))
            self._command(f)  # type: ignore[arg-type]
        elif kind in ("result", "final"):
            if not self.result:
                self.ended_t = self.t
            self.result = str(f.get("result"))  # type: ignore[union-attr]
            self.opponent = f.get("opponent") or self.opponent  # type: ignore[assignment]
            self.final_seen = self.final_seen or kind == "final"
        elif self.result and (kind == "after" or (kind == "blank" and self.final_seen)):
            self.done = True  # past the WON / LOST screen: the fade to black, or the rewards screen
        if self.result and self.t is not None and self.ended_t is not None and self.t - self.ended_t > 30:
            self.done = True  # the end screens weren't recognised: stop anyway
        elif kind == "team_preview":
            if self.turn or self.log or self.result:
                self.__init__()  # a new game
                self.t = frame.get("t")  # type: ignore[assignment]
            if self.started_t is None:
                self.started_t = self.t
            if self.preview_t is None:
                self.preview_t = self.t
            if f.get("foe_options") and not self._preview_manual:
                self.preview_options = [[list(o) for o in row] for row in f["foe_options"]][:6]  # type: ignore[union-attr]
            self.opponent = f.get("opponent") or self.opponent  # type: ignore[assignment]
            self.trainer = f.get("trainer") or self.trainer  # type: ignore[assignment]
            if f.get("foe") and not self._preview_manual:  # names already matched to Pokémon (live.py)
                self.preview["foe"] = list(f["foe"])[:6]  # type: ignore[call-overload]
            if f.get("you"):
                self.preview["you"] = list(f["you"])[:6]  # type: ignore[call-overload]
        if f.get("hp_boxes") is not None:
            self._boxes(f["hp_boxes"], quiet=kind in ("move_select", "waiting"))  # type: ignore[arg-type]
        if kind == "move_select" and self.log and "hp" not in self.log[-1]:
            self.log[-1]["hp"] = {f"{side}:{n}": m["hp"] for side in ("you", "foe")  # HP at the start of the turn
                                  for n, m in self.sides[side]["seen"].items() if m.get("hp") is not None}
        for e in frame.get("events", []):  # type: ignore[union-attr]
            self.event(e)

    def event(self, e: Dict[str, object]) -> None:
        if self.log and self.log[-1]["events"] and self.log[-1]["events"][-1] == e:  # type: ignore[index]
            return
        if self.t is not None and any(e == x and self.t - at <= 5 for at, x in self._recent):
            return  # the same text read again a moment later (the box stays up for a few frames)
        if self.t is not None:  # a copy: the logged event may be annotated later (Intimidate's targets)
            self._recent = [(at, x) for at, x in self._recent if self.t - at <= 5] + [(self.t, dict(e))]
        if e["type"] == "switch_out" and "trainer" in e:  # whose: "<trainer> withdrew …" / "… went back to <trainer>"
            who = str(e["trainer"]).lower()
            e = {k: v for k, v in e.items() if k != "trainer"}
            if not (self.trainer and self.trainer.lower() == who):
                e["foe"] = True
        if not self.log:  # leads coming out before the first move select
            self.log.append({"turn": 0, "events": [], "t": self.t, "trick_room": False})
        if e["type"] == "stat":
            for tg in e["targets"]:  # type: ignore[union-attr]
                boosts = self._mon("foe" if tg["foe"] else "you", tg["actor"]).setdefault("boosts", {})
                for st in e["stats"]:  # type: ignore[union-attr]
                    boosts[st] = max(-6, min(6, boosts.get(st, 0) + int(e["change"])))  # type: ignore[union-attr]
            # "Staraptor and Incineroar's Attack fell!" right after an Intimidate: who it hit
            intim = next((x for x in reversed(self.log[-1]["events"][-4:]) if x["type"] == "ability"  # type: ignore[index]
                          and str(x.get("ability", "")).lower() == "intimidate" and "targets" not in x), None)
            if intim is not None and e["stats"] == ["Attack"] and e["change"] == -1:
                intim["targets"] = e["targets"]
                return
        if self.started_t is None:
            self.started_t = self.t
        self.log[-1]["events"].append(e)  # type: ignore[union-attr]
        self._events_since_prompt = True
        self.prompt = None
        side = "foe" if e.get("foe") else "you"
        actor = str(e.get("actor", ""))
        t = e["type"]
        if t == "move_used":
            moves = self._mon(side, actor)["moves"]
            if e["move"] not in moves:
                moves.append(e["move"])  # type: ignore[union-attr]
            if str(e["move"]).lower() == "tailwind":  # its own line ("A tailwind started blowing…") can be missed
                self.field["tailwind"][side] = 4  # type: ignore[index]
        elif t == "mega":
            self._mon(side, actor)["mega"] = e.get("into") or True  # "Mega Charizard Y" when shown
        elif t == "switch_in":
            self._switch_in(side, actor)
            self._mon(side, actor)["boosts"] = {}  # stat changes go when it leaves
        elif t == "switch_out":
            s = self.sides[side]
            if actor in s["active"]:
                s["active"].remove(actor)
            if actor in s["seen"]:
                s["seen"][actor]["boosts"] = {}
        elif t == "fainted":
            s = self.sides[side]
            self._mon(side, actor)["hp"] = 0
            if actor in s["active"]:
                s["active"].remove(actor)
            if actor not in s["fainted"]:
                s["fainted"].append(actor)
        elif t == "hp":
            self._mon(side, actor)["hp"] = float(e["hp"])  # type: ignore[arg-type]
        elif t == "weather":
            self.field["weather"] = next(v for k, v in _WEATHER.items() if k in str(e["weather"]).lower())
            self._turns_left["weather"] = 5
            # who set it: the ability popup (Drizzle …) or the move (Rain Dance …) just before
            by = next((x for x in reversed(self.log[-1]["events"][:-1]) if x["type"] in ("ability", "move_used")), None)  # type: ignore[index]
            self.field["weather_by"] = None if by is None else {"actor": by.get("actor"), "foe": bool(by.get("foe")),
                                                                 "how": by.get("ability") or by.get("move")}
        elif t == "tailwind_end":
            self.field["tailwind"][side] = 0  # type: ignore[index]
        elif t == "item":
            self._mon(side, actor)["item"] = e.get("item")
        elif t == "weather_end":
            self.field["weather"] = None
            self.field["weather_by"] = None
        elif t == "terrain_end":
            self.field["terrain"] = None
            self._turns_left.pop("terrain", None)
        elif t == "terrain":
            self.field["terrain"] = next(v for k, v in _TERRAIN.items() if k in str(e["terrain"]).lower())
            self._turns_left["terrain"] = 5
        elif t == "trick_room":
            self.field["trick_room"] = 0 if "returned" in str(e["trick_room"]).lower() else 5
        elif t == "tailwind":
            self.field["tailwind"][side] = 4  # type: ignore[index]

    def _command(self, f: Dict) -> None:
        """The command screen shows who is out on each side, HP, and the weather / field: trust it."""
        for side, key in (("you", "you_active"), ("foe", "foe_active")):
            names = [n for n in f.get(key) or [] if n]
            if names:
                for n in names:
                    self.sides[side]["seen"].setdefault(n, {"moves": [], "hp": None, "mega": False})
                    if n in self.sides[side]["fainted"]:
                        self.sides[side]["fainted"].remove(n)
                for n in names:  # newly out (a switch the battle text didn't show): it came in this turn
                    if n not in self.sides[side]["active"]:
                        self.sides[side]["seen"][n]["in_turn"] = self.turn
                self.sides[side]["active"] = names[:2]
        for key, hp in ({} if f.get("hp_boxes") is not None else f.get("hp") or {}).items():  # else _boxes does it
            side, name = key.split(":", 1)
            if name in self.sides[side]["seen"]:
                self.sides[side]["seen"][name]["hp"] = hp
        # The top-left indicator cycles through what's active ("Rain", then "Tailwind", …), so it can set
        # the field but not clear it; endings come from the battle text ("The rain stopped.").
        for st in f.get("status") or []:
            if st in ("rain", "sun", "sand", "snow") and self.field["weather"] != st:
                self.field["weather"], self.field["weather_by"] = st, None
            elif st in ("electric", "grassy", "misty", "psychic"):
                self.field["terrain"] = st
            elif st == "trick_room" and not self.field["trick_room"]:
                self.field["trick_room"] = 5

    def _boxes(self, boxes: List[Dict], quiet: bool) -> None:
        """HP boxes. On the command screen (quiet) they set HP; during battle text a box animates to
        the new value, so a reading counts once it repeats or the box goes, and one change of one
        Pokémon's HP becomes a single "hp" event {"from", "hp"} (the log's damage / healing)."""
        now = set()
        for b in boxes:
            side = str(b["side"])
            name = self._box_name(b)
            if name is None:
                continue
            if "max" in b:
                known = self._max.get(name)
                if known is not None and known != b["max"]:
                    continue  # a misread ("159/776")
                if quiet and known is None:
                    self._max[name] = int(b["max"])
            key = (side, name)
            now.add(key)
            hp = float(b["hp"])
            if quiet:
                self._box_x[side][name] = float(b["x"])
                self._pending.pop(key, None)
                self.sides[side]["seen"].setdefault(name, {"moves": [], "hp": None, "mega": False})["hp"] = hp
                if self.log and not self._events_since_prompt and "hp" in self.log[-1]:
                    # still this turn's command screen: a box read a frame later belongs to its start
                    self.log[-1]["hp"][f"{side}:{name}"] = hp  # type: ignore[index]
            elif self._pending.get(key) == hp:
                self._commit(key, self._pending.pop(key))
            else:
                self._pending[key] = hp
        for key in [k for k in self._pending if k not in now]:
            self._commit(key, self._pending.pop(key))

    def _box_name(self, b: Dict) -> Optional[str]:
        """Whose box: its name read (snapped to a Pokémon out on that side), else where it sits."""
        import difflib
        from .frames import fix_name
        side = str(b["side"])
        out = list(self.sides[side]["active"]) or list(self.sides[side]["seen"])
        if b.get("name"):
            n = fix_name(str(b["name"]))
            if n in out or n in self.sides[side]["seen"]:
                return n
            close = difflib.get_close_matches(n.lower(), [o.lower() for o in out], n=1, cutoff=0.5)
            if close:
                return next(o for o in out if o.lower() == close[0])
        xs = {n: x for n, x in self._box_x[side].items() if n in out}
        near = min(xs, key=lambda n: abs(xs[n] - float(b["x"])), default=None)
        return near if near is not None and abs(xs[near] - float(b["x"])) < 0.06 else None

    def _commit(self, key: tuple, hp: float) -> None:
        side, name = key
        mon = self.sides[side]["seen"].setdefault(name, {"moves": [], "hp": None, "mega": False})
        cur = 100.0 if mon.get("hp") is None else float(mon["hp"])
        if abs(hp - cur) < 0.5 or not self.log:
            mon["hp"] = hp if self.log else mon.get("hp")
            return
        mon["hp"] = hp
        events = self.log[-1]["events"]  # type: ignore[index]
        for e in reversed(events):  # the same change still animating: update it
            if e["type"] != "hp":
                break
            if e["actor"] == name and bool(e.get("foe")) == (side == "foe"):
                e["hp"] = hp
                return
        events.append({"type": "hp", "actor": name, **({"foe": True} if side == "foe" else {}), "from": cur, "hp": hp})

    def set_preview(self, foe: List[str]) -> None:
        """Their six, entered by hand (until the screen reader can see them)."""
        self.preview["foe"] = [n for n in foe if n][:6]
        self._preview_manual = bool(self.preview["foe"])

    # ── helpers ──
    def _mon(self, side: str, name: str) -> Dict[str, object]:
        s = self.sides[side]
        mon = s["seen"].setdefault(name, {"moves": [], "hp": None, "mega": False})
        if name not in s["active"] and name not in s["fainted"]:
            self._switch_in(side, name)
        return mon

    def _switch_in(self, side: str, name: str) -> None:
        s = self.sides[side]
        s["seen"].setdefault(name, {"moves": [], "hp": None, "mega": False})
        if name in s["active"]:
            return
        if len(s["active"]) >= 2:
            s["active"].pop(0)  # unknown which slot: replace the one in longest
        s["active"].append(name)
        s["seen"][name]["in_turn"] = self.turn  # Fake Out works on its first turn out: the next turn

    def _new_turn(self) -> None:
        if self.turn:  # end of the previous turn: field timers tick down
            for k in ("weather", "terrain"):
                if self.field[k] and k in self._turns_left:
                    self._turns_left[k] -= 1
                    if self._turns_left[k] <= 0:
                        self.field[k] = None
            self.field["trick_room"] = max(0, int(self.field["trick_room"]) - 1)  # type: ignore[arg-type]
            tw = self.field["tailwind"]
            for k in tw:  # type: ignore[union-attr]
                tw[k] = max(0, tw[k] - 1)  # type: ignore[index]
        self.turn += 1
        self.log.append({"turn": self.turn, "events": [], "t": self.t, "trick_room": bool(self.field["trick_room"]),
                         "tailwind": {k: bool(v) for k, v in self.field["tailwind"].items()}})  # type: ignore[union-attr]
        if self.started_t is None:
            self.started_t = self.t
        self.starts[self.turn] = json.loads(json.dumps({"turn": self.turn, "sides": self.sides, "field": self.field,
                                                        "preview": self.preview}))
        self._events_since_prompt = False

    def settled_preview(self) -> Dict[str, List[str]]:
        """Team preview with their rows settled by the battle: a row whose options include a Pokémon that came out
        (its battle-text name is one of the row's species) is that Pokémon; other rows keep their likeliest read."""
        if self._preview_manual or not self.preview_options:
            return self.preview
        seen = [n.lower() for n in self.sides["foe"]["seen"]]
        rows = [row[0][0] if row else "" for row in self.preview_options]
        taken = set()
        for name in seen:
            for i, row in enumerate(self.preview_options):
                hit = next((o for o in row if name in (o[0].lower(), o[1].lower())), None)
                if hit and i not in taken:
                    rows[i] = hit[0]
                    taken.add(i)
                    break
        return {"you": self.preview["you"], "foe": [r for r in rows if r]}

    def snapshot(self) -> Dict[str, object]:
        return {"turn": self.turn, "sides": self.sides, "field": self.field, "result": self.result,
                "prompt": self.prompt, "log": self.log, "preview": self.settled_preview(), "phase": self.phase,
                "preview_options": self.preview_options, "preview_t": self.preview_t,
                "started_t": self.started_t, "ended_t": self.ended_t, "done": self.done,
                "opponent": self.opponent, "trainer": self.trainer, "speed": speed_clues(self.log)}

    @property
    def phase(self) -> str:
        """idle (no match yet) | preview (team preview) | battle | ended (the result showed)."""
        if self.result:
            return "ended"
        if self.log:
            return "battle"
        return "preview" if self.started_t is not None else "idle"


# Abilities that announce themselves as the Pokémon comes in (they fire fastest first).
ENTRY_ABILITIES = {
    "intimidate", "drizzle", "drought", "sand stream", "snow warning", "electric surge", "grassy surge", "misty surge",
    "psychic surge", "pressure", "unnerve", "frisk", "download", "trace", "screen cleaner", "mold breaker", "air lock",
    "cloud nine", "intrepid sword", "dauntless shield", "supersweet syrup", "hospitality", "orichalcum pulse",
    "hadron engine", "protosynthesis", "quark drive", "teravolt", "turboblaze", "anticipation", "forewarn",
    "costar", "commander", "embody aspect", "zero to hero", "curious medicine", "pastel veil", "neutralizing gas",
}
_SPEED_STATS = {"speed"}


def _who(e: Dict) -> tuple:
    return (str(e.get("actor", "")), bool(e.get("foe")))


@lru_cache(maxsize=1)
def _priorities() -> Dict[str, int]:
    try:
        from poke_env.data import GenData
        return {k: int(v.get("priority", 0)) for k, v in GenData.from_gen(9).moves.items()}
    except Exception:
        return {}


# Moves after which the rest of a turn's order isn't Speed order: Speed changes (Tailwind, Trick Room) and moves that
# move another Pokémon's turn (After You: next, whatever its Speed; Quash: last; Instruct: again).
ORDER_CHANGERS = ("tailwind", "trick room", "after you", "quash", "instruct")


def speed_clues(log: List[Dict[str, object]]) -> List[Dict[str, object]]:
    """What the order of actions says about Speed, fastest first in each clue:

      entry abilities   several Pokémon coming in at once: their abilities (Intimidate, Drizzle, …) fire
                        fastest first, whichever side they're on
      switches          voluntary switches at the start of a turn happen fastest first
      Mega Evolution    Megas at the start of a turn evolve fastest first
      moves             two moves of the same priority: the faster Pokémon moves first

    Under Trick Room the order is reversed (the slower goes first), so the clue is flipped back; a
    clue taken while a Tailwind blew is marked (it compares Speed after Tailwind). Move-order clues
    stop for the rest of a turn once Speed changes mid-turn (Tailwind, Trick Room, a Speed drop) or a move
    reorders it (After You, Quash, Instruct).

    ponytail: speed ties, Quick Claw, Prankster / Gale Wings / Triage and Stall aren't detected, and an
    unknown move counts as priority 0 only if the database knows it."""
    pri = _priorities()
    key = lambda m: "".join(c for c in str(m).lower() if c.isalnum())
    out: List[Dict[str, object]] = []

    def add(order: List[tuple], how: str, turn: Dict) -> None:
        """order: (actor, foe, what it did) in the order seen; what is the ability or move behind the clue."""
        seen: List[tuple] = []
        for w in order:
            if w[:2] not in [x[:2] for x in seen] and w[0]:
                seen.append(w)
        if len(seen) < 2:
            return
        if turn.get("trick_room"):
            seen.reverse()
        clue: Dict[str, object] = {"turn": turn["turn"], "how": how,
                                   "order": [{"actor": a, "foe": f, **({"what": w} if w else {})} for a, f, w in seen]}
        tw = {k: v for k, v in (turn.get("tailwind") or {}).items() if v}  # type: ignore[union-attr]
        if tw:
            clue["tailwind"] = sorted(tw)
        if turn.get("trick_room"):
            clue["trick_room"] = True
        out.append(clue)

    for turn in log:
        ev = list(turn["events"])  # type: ignore[arg-type]
        # entry abilities: a run of entry-ability popups after Pokémon came in (other popups, stat
        # changes and weather in between don't break it)
        i = 0
        while i < len(ev):
            if ev[i]["type"] == "ability" and str(ev[i].get("ability", "")).lower() in ENTRY_ABILITIES:
                run, j = [], i
                while j < len(ev) and ev[j]["type"] in ("ability", "item", "stat", "weather", "terrain"):
                    if ev[j]["type"] == "ability" and str(ev[j].get("ability", "")).lower() in ENTRY_ABILITIES:
                        run.append(_who(ev[j]) + (str(ev[j].get("ability", "")),))
                    j += 1
                add(run, "entry abilities", turn)
                i = j
            else:
                i += 1
        if not turn["turn"]:
            continue
        first_move = next((k for k, e in enumerate(ev) if e["type"] == "move_used"), len(ev))
        add([_who(e) + ("switched out",) for e in ev[:first_move] if e["type"] == "switch_out"], "switches", turn)
        add([_who(e) + ("Mega Evolved",) for e in ev[:first_move] if e["type"] == "mega"], "Mega Evolution", turn)
        last = None
        for e in ev:
            if e["type"] in ("tailwind", "trick_room") or (e["type"] == "stat" and _SPEED_STATS & {s.lower() for s in e["stats"]}) \
                    or (last is not None and str(last[2]).lower() in ORDER_CHANGERS):
                break  # Speed or the order changed mid-turn: later order may not match the turn's Speed
            if e["type"] in ("switch_in", "fainted"):
                last = None
            if e["type"] != "move_used":
                continue
            p = pri.get(key(e.get("move")))
            if last is not None and p is not None and p == last[1] and _who(e) != last[0]:
                add([last[0] + (str(last[2] or ""),), _who(e) + (str(e.get("move") or ""),)], "moves", turn)
            last = (_who(e), p, e.get("move"))
    return out


def describe_clue(c: Dict[str, object]) -> str:
    names = " > ".join(("the opposing " if w["foe"] else "") + w["actor"] for w in c["order"])  # type: ignore[union-attr]
    notes = [str(c["how"])] + (["Trick Room, so reversed"] if c.get("trick_room") else []) + \
        ([f"with {' and '.join('their' if s == 'foe' else 'your' for s in c['tailwind'])} Tailwind"] if c.get("tailwind") else [])  # type: ignore[union-attr]
    return f"speed: {names} ({', '.join(notes)})"


def turn_log(log: List[Dict[str, object]]) -> str:
    """The turn-by-turn log as text, with what the action order said about Speed after each turn."""
    out = []
    clues = speed_clues(log)
    for t in log:
        if not t["events"]:
            continue
        out.append(f"Turn {t['turn']}" if t["turn"] else "Leads")
        for e in t["events"]:  # type: ignore[union-attr]
            who = ("the opposing " if e.get("foe") else "") + str(e.get("actor", ""))
            if e["type"] == "ability" and e.get("targets"):
                hit = " and ".join(("the opposing " if x["foe"] else "") + x["actor"] for x in e["targets"])  # type: ignore[union-attr]
                out.append(f"  {who}'s {e.get('ability')}: {hit}" if str(e.get("ability")).lower() != "intimidate"
                           else f"  {who} Intimidated {hit}")
                continue
            if e["type"] == "stat":
                hit = " and ".join(("the opposing " if x["foe"] else "") + x["actor"] for x in e["targets"])  # type: ignore[union-attr]
                ch = int(e["change"])  # type: ignore[arg-type]
                out.append(f"  {hit}: {' and '.join(e['stats'])} {'+' if ch > 0 else ''}{ch}")  # type: ignore[arg-type]
                continue
            text = {
                "move_used": f"{who} used {e.get('move')}", "fainted": f"{who} fainted",
                "switch_in": f"{who} came in", "switch_out": f"{who} went out", "mega": f"{who} Mega Evolved",
                "hp": f"{who}: {e.get('from')}% → {e.get('hp')}%", "ability": f"{who}'s {e.get('ability')}",
                "recoil": f"{who} was hurt by recoil", "hp_lost": f"{who} lost HP (Life Orb)",
                "healed": f"{who} had its HP restored", "protected": f"{who} protected itself",
                "effective": f"it's {e.get('how')} on {who}", "immune": f"it doesn't affect {who}",
                "crit": f"a critical hit{' on ' + who if e.get('actor') else ''}", "flinch": f"{who} flinched",
                "failed": "but it failed", "avoided": f"{who} avoided the attack",
                "status": f"{who} is {e.get('status')}", "terrain_end": f"the {e.get('terrain')} terrain ended",
                "item": f"{who}'s {e.get('item')}", "forfeit": "the battle ended by forfeit",
                "tailwind": f"{'their' if e.get('foe') else 'your'} Tailwind", "tailwind_end": f"{'their' if e.get('foe') else 'your'} Tailwind ended",
            }.get(str(e["type"]), str(e["type"]).replace("_", " ") + ": " + str(next(iter(v for k, v in e.items() if k != "type"), "")))
            out.append(f"  {text}")
        out += [f"  {describe_clue(c)}" for c in clues if c["turn"] == t["turn"]]
    return "\n".join(out)
