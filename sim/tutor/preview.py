"""Team preview's two sixes, read from the screen.

Theirs (the right column, icons only: the game shows no names there): each row's two type badges give the typing
(the standard palette, as the game draws it), the symbol beside the icon its gender, and the icon is matched against
reference icons with that typing: PokeAPI's Pokémon HOME renders (sim/icons, `npm run icons`: the same 3D models the
game draws), ranked by the OCR helper's feature prints (Apple Vision on a Mac, a thumbprint elsewhere) together with a
shape-and-colour match (numpy, every OS). Each row keeps its ranked options: the tracker settles a row by the
Pokémon that come out in battle (a name in the battle text that's one of the row's options).

Yours (the left column): each card's name when it's a Pokémon's name, else (a nickname) its icon, matched the same
way against every Pokémon.

ponytail: row geometry is from 1080p recordings (frames are scaled to 1920×1080 first). Upgrade path: learn the
game's own icons from the Pokémon that come out.
"""
from __future__ import annotations

import json
import os
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

from .ocr import BIN, feature_prints

IMAGES = Path(os.environ.get("PROFEYE_ICONS") or Path(__file__).resolve().parents[1] / "icons")  # npm run icons
ROW_TOP, ROW_PITCH, ROW_H = 156, 126.8, 122  # px at 1920×1080
SPRITE_X, SPRITE_W = 1595, 150
BADGES_X = (1748, 1798)  # left / right badge (a single type sits in the right one)
BADGE = 44
TYPES = {"normal": "9fa19f", "fire": "e62829", "water": "2980ef", "grass": "3fa129", "electric": "fac000",
         "ice": "3dcef3", "fighting": "e48c35", "poison": "9141cb", "ground": "915121", "flying": "81b9ef",
         "psychic": "ef4179", "bug": "91a119", "rock": "afa981", "ghost": "704170", "dragon": "5060e1",
         "dark": "624d4e", "steel": "60a1b8", "fairy": "ef70ef"}
_RGB = {k: np.array([int(v[i:i + 2], 16) for i in (0, 2, 4)]) for k, v in TYPES.items()}
_EMPTY = 60  # a badge slot further than this from every type colour is the panel (no second type; the panel is 85+ away)


def _frame(image: Path) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(image), "-vf", "scale=1920:1080",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(1080, 1920, 3)


def badge_types(im: np.ndarray) -> List[List[str]]:
    """Each row's typing from its badges' colours (the white symbol left out)."""
    out = []
    for i in range(6):
        top = int(ROW_TOP + ROW_PITCH * i)
        types = []
        for x0 in BADGES_X:
            p = im[top + 14:top + 14 + 42, x0 + 2:x0 + BADGE].reshape(-1, 3).astype(int)
            p = p[p.min(axis=1) < 190]
            if not len(p):
                continue
            # The badge's own colour: its strongly coloured pixels (the white symbol and its blended edges pull a
            # plain median toward white: Fighting's orange read as nothing); grey badges (Normal, Steel) have none.
            vivid = p[(p.max(axis=1) - p.min(axis=1)) >= 90]
            c = np.median(vivid if len(vivid) >= len(p) // 4 else p, axis=0)
            best = min(_RGB, key=lambda k: np.linalg.norm(_RGB[k] - c))
            if np.linalg.norm(_RGB[best] - c) <= _EMPTY:
                types.append(best)
        out.append(types)
    return out


def _refs() -> Dict[str, np.ndarray]:
    """Feature prints of the reference images (base forms), cached next to the OCR helper."""
    files = sorted(p for p in IMAGES.glob("*.png") if "-mega" not in p.stem)
    cache = BIN.parent / f"refprints-{len(files)}-{int(max((p.stat().st_mtime for p in files), default=0))}.json"
    if cache.exists():
        return {k: np.array(v) for k, v in json.loads(cache.read_text()).items()}
    prints = feature_prints(files)
    cache.parent.mkdir(exist_ok=True)
    cache.write_text(json.dumps({p.stem: v for p, v in zip(files, prints)}))
    return {p.stem: np.array(v) for p, v in zip(files, prints)}


YOUR_X, YOUR_W = 500, 100  # your cards' icons
_N = 40  # the shape-and-colour match's grid
Option = Tuple[str, str]  # (the Pokémon as Sablemetrics names it, "Indeedee-F"; its species name, "Indeedee")


@lru_cache(maxsize=1)
def _info() -> Dict[str, Tuple[str, str, frozenset]]:
    """slug → (display name, species name, typing) for every Pokémon that isn't a Mega."""
    from .. import db
    conn = db.connect()
    try:
        rows = conn.execute("SELECT slug, name, form, type1, type2 FROM pokemon WHERE is_mega = 0").fetchall()
    finally:
        conn.close()
    return {r["slug"]: (f"{r['name']}-{r['form']}" if r["form"] else r["name"], r["name"],
                        frozenset(str(t).lower() for t in (r["type1"], r["type2"]) if t)) for r in rows}


def _fit(rgb: np.ndarray, mask: np.ndarray):
    """The masked figure, cropped to its box and resampled onto a _N × _N grid: (mask, colours); None if empty."""
    ys, xs = np.nonzero(mask)
    if len(ys) < 20:
        return None
    s = max(ys.max() - ys.min(), xs.max() - xs.min()) + 1
    cy, cx = (ys.min() + ys.max() + 1) / 2, (xs.min() + xs.max() + 1) / 2
    grid = (np.arange(_N) + 0.5) * s / _N - s / 2
    yy = np.clip((cy + grid).astype(int), 0, mask.shape[0] - 1)
    xx = np.clip((cx + grid).astype(int), 0, mask.shape[1] - 1)
    return mask[np.ix_(yy, xx)], rgb[np.ix_(yy, xx)].astype(float)


def _figure(crop: np.ndarray):
    """An icon cut from the screen: what differs from the panel behind it (the crop's border colour)."""
    c = crop.astype(int)
    border = np.concatenate([c[:4].reshape(-1, 3), c[-4:].reshape(-1, 3), c[:, :4].reshape(-1, 3), c[:, -4:].reshape(-1, 3)])
    return _fit(crop, np.linalg.norm(c - np.median(border, axis=0), axis=-1) > 55)


@lru_cache(maxsize=1)
def _figures() -> Dict[str, tuple]:
    """Each reference icon as a figure (its transparency is the mask)."""
    out = {}
    for p in sorted(IMAGES.glob("*.png")):
        raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(p), "-vf", "scale=128:128", "-f", "rawvideo",
                              "-pix_fmt", "rgba", "-"], capture_output=True, check=True).stdout
        a = np.frombuffer(raw, np.uint8).reshape(128, 128, 4)
        f = _fit(a[..., :3], a[..., 3] > 128)
        if f is not None:
            out[p.stem] = f
    return out


def _shape_score(a, b) -> float:
    """Lower is closer: outline overlap, colour (as proportions: the game tints its icons) and light pattern."""
    (ma, ca), (mb, cb) = a, b
    iou = (ma & mb).sum() / max((ma | mb).sum(), 1)
    both = ma & mb
    if both.sum() < 6:
        return 3.0
    chroma = lambda c: c / (c.sum(axis=-1, keepdims=True) + 1)
    col = np.abs(chroma(ca)[both] - chroma(cb)[both]).sum(axis=-1).mean()
    la, lb = ca.sum(-1)[both], cb.sum(-1)[both]
    lum = np.abs((la - la.mean()) / (la.std() + 1) - (lb - lb.mean()) / (lb.std() + 1)).mean()
    return float((1 - iou) + 2 * col + 0.5 * lum)


def gender(im: np.ndarray, row: int) -> Optional[str]:
    """The symbol beside their icon: "m" (blue ♂), "f" (red ♀) or None (none shown)."""
    top = int(ROW_TOP + ROW_PITCH * row)
    reg = im[top + 60:top + 110, 1748:1790].reshape(-1, 3).astype(int)
    blue = int(((reg[:, 2] > 180) & (reg[:, 0] < 120)).sum())
    red = int(((reg[:, 0] > 200) & (reg[:, 1] < 90) & (reg[:, 2] < 120)).sum())
    return "m" if blue >= 40 and blue > red else "f" if red >= 40 else None


def _rank(crops: List[np.ndarray], pools: List[List[str]], keep: int = 5) -> List[List[Option]]:
    """Each crop's pool ranked by the feature prints and the shape-and-colour match together (their ranks summed)."""
    from .ocr import feature_prints
    info, figs = _info(), _figures()
    prints: List[Optional[np.ndarray]] = [None] * len(crops)
    refs: Dict[str, np.ndarray] = {}
    try:
        refs = _refs()
        with tempfile.TemporaryDirectory() as tmp:
            paths = []
            for i, crop in enumerate(crops):
                h, w = crop.shape[:2]
                path = Path(tmp) / f"r{i}.png"
                subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-i", "-",
                                str(path)], input=np.ascontiguousarray(crop).tobytes(), check=True)
                paths.append(path)
            prints = [np.array(fp) for fp in feature_prints(paths)]
    except Exception:
        pass  # no helper / no references: the shape match alone
    out: List[List[Option]] = []
    for crop, pool, fp in zip(crops, pools, prints):
        fig = _figure(crop)
        cands = [s for s in pool if s in figs or s in refs]
        orders = []
        if fp is not None and refs:
            orders.append(sorted((s for s in cands if s in refs), key=lambda s: float(np.linalg.norm(refs[s] - fp))))
        if fig is not None:
            orders.append(sorted((s for s in cands if s in figs), key=lambda s: _shape_score(fig, figs[s])))
        rank = {s: sum(o.index(s) if s in o else len(cands) for o in orders) for s in cands}
        best = sorted(cands, key=lambda s: (rank[s], s))[:keep]
        out.append([(info[s][0], info[s][1]) for s in best])
    return out


def read_foe_options(image: Path) -> List[List[Option]]:
    """Their six, top to bottom: each row's likeliest Pokémon first; [] when the frame isn't team preview."""
    im = _frame(image)
    types = badge_types(im)
    if sum(1 for t in types if t) < 4:
        return []  # not the team preview layout after all
    info = _info()
    crops, pools = [], []
    for i in range(6):
        top = int(ROW_TOP + ROW_PITCH * i)
        crops.append(im[top:top + ROW_H, SPRITE_X:SPRITE_X + SPRITE_W])
        pool = [s for s, v in info.items() if v[2] == frozenset(types[i])] or list(info)
        g = gender(im, i)
        # A species with a female form ("indeedee-f") shows ♀ only as that form, and its plain slug is the male.
        if g == "f":
            pool = [s for s in pool if f"{s}-f" not in pool]
        elif g == "m":
            pool = [s for s in pool if not s.endswith("-f")]
        pools.append(pool)
    return _rank(crops, pools)


def read_foe_team(image: Path) -> List[str]:
    """Their six's names (as Sablemetrics names them), top to bottom; [] when the frame can't be read."""
    return [opts[0][0] for opts in read_foe_options(image) if opts]


def read_your_rows(image: Path, texts: list, guess: bool = True) -> List[Tuple[Optional[str], bool]]:
    """Your six cards, top to bottom: (Pokémon, read from its name) — the card's name when it's a Pokémon's name,
    else (a nickname, or text not read on this frame) its icon's match when ``guess``."""
    from .frames import fix_name, known_names
    names = known_names() or set()
    out: List[Tuple[Optional[str], bool]] = []
    for i in range(6):
        top = int(ROW_TOP + ROW_PITCH * i)
        on_card = [fix_name(t["text"]) for t in texts if t["x"] + t["w"] / 2 < 0.33 and top <= (t["y"] + t["h"] / 2) * 1080 < top + ROW_H]
        name = next((n for n in on_card if n.strip().lower() in names), None)
        out.append((name, name is not None))
    if guess and any(n is None for n, _ in out):
        im = _frame(image)
        rows = [i for i, (n, _) in enumerate(out) if n is None]
        crops = [im[int(ROW_TOP + ROW_PITCH * i) + 4:int(ROW_TOP + ROW_PITCH * i) + ROW_H - 4, YOUR_X:YOUR_X + YOUR_W] for i in rows]
        for i, opts in zip(rows, _rank(crops, [list(_info())] * len(crops), keep=1)):
            out[i] = (opts[0][0] if opts else None, False)
    return out


def read_your_team(image: Path, texts: list) -> List[str]:
    """Your six's names, top to bottom (read_your_rows)."""
    return [n for n, _ in read_your_rows(image, texts) if n]


_memo: Dict[str, object] = {"t": None, "options": []}


def foe_options_cached(image: Path, t: Optional[float], every: float = 4.0) -> List[List[Option]]:
    """read_foe_options at most every ``every`` seconds of frame time (team preview lasts ~90 s)."""
    if _memo["t"] is not None and t is not None and 0 <= t - float(_memo["t"]) < every and _memo["options"]:  # type: ignore[arg-type]
        return list(_memo["options"])  # type: ignore[arg-type]
    try:
        options = read_foe_options(image)
    except Exception:
        options = []
    _memo.update(t=t, options=options)
    return options


def foe_team_cached(image: Path, t: Optional[float], every: float = 4.0) -> List[str]:
    """Their six's likeliest names (foe_options_cached's first choices)."""
    return [o[0][0] for o in foe_options_cached(image, t, every) if o]


_mine: Dict[str, object] = {"t": None, "rows": [(None, False)] * 6}


def your_team_cached(image: Path, texts: list, t: Optional[float]) -> List[str]:
    """Your six over team preview, row by row: a name read from a card stays; a row whose name was never read
    (a nickname) takes its icon's match. A new team preview (over two minutes later) starts afresh."""
    if _mine["t"] is None or t is None or not 0 <= t - float(_mine["t"]) < 120:  # type: ignore[arg-type]
        _mine.update(rows=[(None, False)] * 6)
    _mine["t"] = t if _mine["t"] is None or t is None or not 0 <= t - float(_mine["t"]) < 120 else _mine["t"]  # type: ignore[arg-type]
    rows: List[Tuple[Optional[str], bool]] = list(_mine["rows"])  # type: ignore[arg-type]
    need_guess = any(n is None for n, _ in rows)
    try:
        now = read_your_rows(image, texts, guess=need_guess)
    except Exception:
        now = [(None, False)] * 6
    for i, (n, by_name) in enumerate(now):
        if n and (by_name or rows[i][0] is None):
            rows[i] = (n, by_name)
    _mine["rows"] = rows
    return [n for n, _ in rows if n]
