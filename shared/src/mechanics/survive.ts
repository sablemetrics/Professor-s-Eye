import type { StatKey } from '../types';
import { MAX_SP_PER_STAT, MAX_SP_TOTAL } from './stats';
import { calculateDamage, type CalcInput } from './damage';

/**
 * Defense thresholds and the no-OHKO stat-point optimizer.
 *
 * Damage is (up to rounding) `K / Defense`, where `K = 0.44 × power × Atk × modifiers` — the
 * attack, the move power and every multiplier (STAB, weather, screens, spread, type, …) fold
 * into a single constant. The damage cut from one more point of defense at value D is
 * `K/(D·(D+1))`, which shrinks as D grows, so **not every point into defense is created equal**:
 *
 *   - below the **defense threshold**, one defense point removes *more* than 1 HP of damage;
 *   - above it, one defense point removes *less* than 1 HP — and one HP point removes exactly 1,
 *     so the excess belongs in HP, not defense.
 *
 * `surviveDamage` uses that split to find the **fewest stat points** (defense + HP) that keep the
 * defender from being OHKO'd by a given move: defense up to the threshold, then HP. The split is
 * evaluated against the real engine (natures, items, abilities, boosts all included), so the
 * result is exact for the "defense + HP" space — the threshold is what tells us where that
 * minimum sits.
 */

/**
 * The defense threshold for a given `K` (attack × power × modifiers): the first defense value D
 * at which a point of defense is worth *no more* than 1 HP of damage, i.e. `K/(D·(D+1)) ≤ 1`.
 * Defense below this value cuts more than 1 HP per point; at/above it, less.
 *
 * Worked example (the reference sheet's scenario: 164 Atk, 120 power, ×2 modifiers → K ≈ 17318):
 * the threshold is 132 — 131×132 = 17292 < K while 132×133 = 17556 ≥ K.
 */
export function defenseThreshold(k: number): number {
  if (k <= 0) return 1;
  return Math.max(1, Math.ceil((-1 + Math.sqrt(1 + 4 * k)) / 2));
}

/** One point of defense: the HP of damage it removes at defense value D for constant K. */
export function reductionPerDefense(k: number, d: number): number {
  return k / (d * (d + 1));
}

export interface SurviveResult {
  /** The defense stat the move reads: `def` (physical) or `spd` (special). */
  stat: 'def' | 'spd';
  /** The threshold for this attack — defense below it is worth more than 1 HP per point. */
  threshold: number;
  /** The defender's defense before / after the recommendation (effective, engine values). */
  defenseBefore: number;
  defenseAfter: number;
  /** Max HP and max damage before / after. */
  maxHpBefore: number;
  maxDamageBefore: number;
  maxHpAfter: number;
  maxDamageAfter: number;
  /** Max damage as a % of max HP before / after (one decimal). */
  percentBefore: number;
  percentAfter: number;
  /**
   * The recommended **total** allocation (absolute values, not deltas) for the two stats, e.g.
   * `{ hp: 12, spd: 20 }` means set the defender to 12 HP SP and 20 SpD SP.
   */
  sp: Partial<Record<'hp' | 'def' | 'spd', number>>;
  /** The points this recommendation adds on top of the defender's current allocation. */
  delta: Partial<Record<'hp' | 'def' | 'spd', number>>;
  /** Total stat points the recommendation adds. */
  added: number;
  /** True when the move already fails to OHKO and no points are needed. */
  already: boolean;
  /** False when no allocation within the 66/32 limits stops the OHKO. */
  possible: boolean;
  /** Short summary for the UI, e.g. "+8 SpD + 5 HP → 51% (no OHKO)". */
  note: string;
}

const LABEL: Record<'def' | 'spd', string> = { def: 'Def', spd: 'SpD' };
const pct = (damage: number, maxHp: number): number =>
  maxHp > 0 ? Math.min(999, Math.round((damage / maxHp) * 1000) / 10) : 0;
/**
 * Find the fewest stat points (the move's defense stat + HP) that stop it from OHKO'ing the
 * defender, applying the defense-threshold rule: every defense point up to the threshold cuts
 * more than 1 HP of damage, so they come first; past it, HP (exactly 1 HP per point) is cheaper.
 *
 * Exact by construction: each defense candidate is run through the real engine (natures, items,
 * abilities, boosts included), the HP part is derived from the exact max damage (HP SP adds
 * exactly +1 HP each — no nature, no rounding), and the winner is re-verified against the engine.
 * Only the defender's `def`/`spd` and `hp` stat points change; nothing is ever removed.
 */
export function surviveDamage(input: CalcInput): SurviveResult {
  const base = calculateDamage(input);
  const stat: 'def' | 'spd' = base.move.category === 'Physical' ? 'def' : 'spd';
  const maxHpBefore = base.defender.maxHp;
  const maxDamageBefore = base.max;
  const defenseBefore = base.defender.stats[stat];
  const label = LABEL[stat];
  const percentBefore = pct(maxDamageBefore, maxHpBefore);

  const resultBase = {
    stat,
    // K = damage × defense at the current state (damage is K/Defense, so K is constant across
    // defense changes and already includes every active modifier).
    threshold: defenseThreshold(maxDamageBefore * defenseBefore),
    defenseBefore,
    maxHpBefore,
    maxDamageBefore,
    percentBefore,
  };
  const finish = (over: Partial<SurviveResult> & Pick<SurviveResult, 'note'>): SurviveResult =>
    ({ ...resultBase, ...over } as SurviveResult);

  const current = {
    hp: input.defender.sp?.hp ?? 0,
    stat: input.defender.sp?.[stat] ?? 0,
  };
  const usedTotal = Object.values(input.defender.sp ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  const budget = Math.max(0, MAX_SP_TOTAL - usedTotal);
  const headroom = (statKey: StatKey) => MAX_SP_PER_STAT - (input.defender.sp?.[statKey] ?? 0);

  // No damage (status/healing move, 0 power, …) or already safe: nothing to do.
  if (maxDamageBefore === 0 || maxDamageBefore < maxHpBefore) {
    return finish({
      already: true,
      possible: true,
      defenseAfter: defenseBefore,
      maxHpAfter: maxHpBefore,
      maxDamageAfter: maxDamageBefore,
      percentAfter: percentBefore,
      sp: { hp: current.hp, [stat]: current.stat },
      delta: {},
      added: 0,
      note:
        maxDamageBefore === 0
          ? 'Deals no damage — nothing to survive.'
          : 'Already survives — no stat points needed.',
    });
  }
  // Scan every legal amount of extra defense SP (0 → per-stat and total caps). The total needed
  // is convex in d, and once the HP part hits 0 only the defense count keeps growing, so the
  // first d with h = 0 is the last candidate worth testing.
  const dMax = Math.min(headroom(stat), budget);
  let best: { d: number; h: number; total: number } | null = null;
  for (let d = 0; d <= dMax; d++) {
    const r = calculateDamage({
      ...input,
      defender: { ...input.defender, sp: { ...input.defender.sp, [stat]: current.stat + d } },
    });
    const h = Math.max(0, r.max + 1 - maxHpBefore);
    if (h <= headroom('hp') && h <= budget - d) {
      const total = d + h;
      if (!best || total < best.total || (total === best.total && d > best.d)) {
        best = { d, h, total };
      }
      if (h === 0) break;
    }
  }

  if (!best) {
    return finish({
      already: false,
      possible: false,
      defenseAfter: defenseBefore,
      maxHpAfter: maxHpBefore,
      maxDamageAfter: maxDamageBefore,
      percentAfter: percentBefore,
      sp: {},
      delta: {},
      added: 0,
      note: `Can't stop this hit with the remaining ${budget} stat points (max ${MAX_SP_TOTAL} total, ${MAX_SP_PER_STAT} per stat).`,
    });
  }
  // Final check through the engine (also catches edge cases where HP points can't outrun the hit).
  const final = calculateDamage({
    ...input,
    defender: {
      ...input.defender,
      sp: { ...input.defender.sp, [stat]: current.stat + best.d, hp: current.hp + best.h },
    },
  });
  if (final.max >= final.defender.maxHp) {
    return finish({
      already: false,
      possible: false,
      defenseAfter: defenseBefore,
      maxHpAfter: maxHpBefore,
      maxDamageAfter: maxDamageBefore,
      percentAfter: percentBefore,
      sp: {},
      delta: {},
      added: 0,
      note: `+${best.d} ${label} + ${best.h} HP is not enough — this hit is too strong to survive with stat points alone.`,
    });
  }

  const percentAfter = pct(final.max, final.defender.maxHp);
  const parts = [
    best.d > 0 ? `+${best.d} ${label}` : null,
    best.h > 0 ? `+${best.h} HP` : null,
  ].filter(Boolean);
  let note = `${parts.join(' + ')} → ${percentAfter}% (no OHKO)`;
  if (best.d > 0 && best.h > 0) {
    note += ` — ${label} ${final.defender.stats[stat]} is past this hit's threshold (≈${resultBase.threshold}), where points are worth less than 1 HP each, so the rest went into HP`;
  } else if (best.d > 0) {
    note += ` — below the threshold (≈${resultBase.threshold}), every ${label} point cut more than 1 HP`;
  } else {
    note += ` — the threshold (≈${resultBase.threshold}) is already below ${label} ${defenseBefore}, so every point went into HP`;
  }

  return finish({
    already: false,
    possible: true,
    defenseAfter: final.defender.stats[stat],
    maxHpAfter: final.defender.maxHp,
    maxDamageAfter: final.max,
    percentAfter,
    sp: { hp: current.hp + best.h, [stat]: current.stat + best.d },
    delta: { hp: best.h, [stat]: best.d },
    added: best.total,
    note,
  });
}
export interface OptimizeDefenseResult {
  stat: 'def' | 'spd';
  /** The attacker's moves of the matching category that the spread was optimized against. */
  moves: string[];
  /** The worst max roll as % of max HP (one decimal) before / after, and the move dealing it. */
  percentBefore: number;
  percentAfter: number;
  worstMove: string | null;
  /** Recommended **total** HP and Def/SpD stat points (absolute values), and the change. */
  sp: Partial<Record<'hp' | 'def' | 'spd', number>>;
  delta: Partial<Record<'hp' | 'def' | 'spd', number>>;
  /** False when nothing better than the current spread exists (or there's nothing to optimize). */
  changed: boolean;
  note: string;
}

/**
 * Re-split the defender's HP and Def (or SpD) stat points — plus any of the 66 left unspent — to
 * minimize the worst max-roll damage, as a % of max HP, from the given attacks (an attacker's
 * moves into this defender). Only moves whose category hits `stat` count; other stats are never
 * touched.
 *
 * Every split is run through the real engine, so it captures what the shortcuts approximate:
 * the defense threshold (past it, HP is worth more than defense; see `defenseThreshold`) and the
 * rounding of the modifier chain, where some defense values land on a base damage that rounds a
 * whole point lower (the damage-rounding calculator's "favorable base damages"). Ties go to the
 * lower total damage across the moves, then the spread with fewer points.
 */
export function optimizeDefense(inputs: CalcInput[], stat: 'def' | 'spd'): OptimizeDefenseResult {
  const category = stat === 'def' ? 'Physical' : 'Special';
  const relevant = inputs.filter((i) => {
    const r = calculateDamage(i);
    return r.move.category === category && r.max > 0;
  });
  const sp = inputs[0]?.defender.sp ?? {};
  const current = { hp: sp.hp ?? 0, stat: sp[stat] ?? 0 };
  const label = LABEL[stat];
  const base = {
    stat,
    moves: relevant.map((i) => i.move.name),
    sp: { hp: current.hp, [stat]: current.stat },
    delta: {},
    changed: false,
  };
  if (relevant.length === 0) {
    return {
      ...base,
      percentBefore: 0,
      percentAfter: 0,
      worstMove: null,
      note: `No ${category.toLowerCase()} damaging moves to optimize ${label} against.`,
    };
  }

  // The worst max roll (as a fraction of max HP), the damage summed over moves, and the move.
  const score = (hp: number, d: number) => {
    let worst = -1;
    let sum = 0;
    let move = '';
    for (const i of relevant) {
      const r = calculateDamage({ ...i, defender: { ...i.defender, sp: { ...sp, hp, [stat]: d } } });
      const f = r.max / r.defender.maxHp;
      sum += f;
      if (f > worst) [worst, move] = [f, i.move.name];
    }
    return { worst, sum, move };
  };

  const others = Object.entries(sp).reduce(
    (a, [k, v]) => (k === 'hp' || k === stat ? a : a + (v ?? 0)),
    0,
  );
  const pool = Math.min(MAX_SP_TOTAL - others, 2 * MAX_SP_PER_STAT);
  const before = score(current.hp, current.stat);
  let best = { hp: current.hp, d: current.stat, ...before };
  // ponytail: brute force over every legal split (≤ 33×33 × moves engine calls, ~100 ms for 4 moves); the
  // search is tiny because Champions caps a stat at 32 points.
  for (let hp = 0; hp <= Math.min(MAX_SP_PER_STAT, pool); hp++) {
    for (let d = 0; d <= Math.min(MAX_SP_PER_STAT, pool - hp); d++) {
      const s = score(hp, d);
      const better =
        s.worst < best.worst - 1e-12 ||
        (Math.abs(s.worst - best.worst) <= 1e-12 &&
          (s.sum < best.sum - 1e-12 ||
            (Math.abs(s.sum - best.sum) <= 1e-12 && hp + d < best.hp + best.d)));
      if (better) best = { hp, d, ...s };
    }
  }

  const percentBefore = Math.round(before.worst * 1000) / 10;
  const percentAfter = Math.round(best.worst * 1000) / 10;
  const delta = { hp: best.hp - current.hp, [stat]: best.d - current.stat };
  const changed = delta.hp !== 0 || delta[stat] !== 0;
  const fmt = (n: number, l: string) => (n === 0 ? null : `${n > 0 ? '+' : ''}${n} ${l}`);
  return {
    ...base,
    percentBefore,
    percentAfter,
    worstMove: best.move,
    sp: { hp: best.hp, [stat]: best.d },
    delta: changed ? delta : {},
    changed,
    note: changed
      ? `${[fmt(delta.hp, 'HP'), fmt(delta[stat]!, label)].filter(Boolean).join(', ')} → ` +
        `${best.hp} HP / ${best.d} ${label}: worst hit (${best.move}) ${percentBefore}% → ${percentAfter}%`
      : `${current.hp} HP / ${current.stat} ${label} is already the best split against ` +
        `${base.moves.join(', ')} (worst hit ${percentAfter}%).`,
  };
}

export interface OhkoResult {
  /** The attacking stat the move reads: `atk` (physical) or `spa` (special). */
  stat: 'atk' | 'spa';
  /** Min/max roll as % of the defender's max HP before / after (one decimal). */
  percentBefore: [number, number];
  percentAfter: [number, number];
  /** Recommended **total** stat points for the attacking stat, and the points added. */
  sp: Partial<Record<'atk' | 'spa', number>>;
  delta: Partial<Record<'atk' | 'spa', number>>;
  added: number;
  /** True when every roll already KOs and no points are needed. */
  already: boolean;
  /** False when no allocation within the 66/32 limits makes every roll a KO. */
  possible: boolean;
  note: string;
}

/**
 * The fewest extra points in the move's attacking stat (Atk for physical, SpA for special) that make
 * **every** damage roll KO the defender from full HP (a guaranteed OHKO), within the per-stat and
 * total stat-point limits. Exact: each candidate runs through the engine (natures, items, abilities,
 * boosts, field, multi-hit totals), and damage only grows with the stat, so the first allocation that
 * works is the minimum. Only the attacker's attacking stat changes; nothing is removed.
 */
export function ohkoDamage(input: CalcInput): OhkoResult {
  const base = calculateDamage(input);
  const stat: 'atk' | 'spa' = base.move.category === 'Physical' ? 'atk' : 'spa';
  const label = stat === 'atk' ? 'Atk' : 'SpA';
  const span = (r: ReturnType<typeof calculateDamage>): [number, number] => [
    pct(r.min, r.defender.maxHp),
    pct(r.max, r.defender.maxHp),
  ];
  const current = input.attacker.sp?.[stat] ?? 0;
  const used = Object.values(input.attacker.sp ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  const most = Math.min(MAX_SP_PER_STAT - current, Math.max(0, MAX_SP_TOTAL - used));
  const result = (over: Partial<OhkoResult> & Pick<OhkoResult, 'note'>): OhkoResult => ({
    stat,
    percentBefore: span(base),
    percentAfter: span(base),
    sp: { [stat]: current },
    delta: {},
    added: 0,
    already: false,
    possible: false,
    ...over,
  });

  if (base.max === 0) return result({ note: 'This move deals no damage here, so no points can make it OHKO.' });
  if (base.move.category === 'Status')
    return result({ note: 'A status move has no attacking stat to invest in.' });
  if (base.min >= base.defender.maxHp)
    return result({ already: true, possible: true, note: 'Already a guaranteed OHKO; no stat points needed.' });

  let last = base;
  for (let a = 1; a <= most; a++) {
    const r = calculateDamage({ ...input, attacker: { ...input.attacker, sp: { ...input.attacker.sp, [stat]: current + a } } });
    last = r;
    if (r.min >= r.defender.maxHp) {
      return result({
        possible: true,
        percentAfter: span(r),
        sp: { [stat]: current + a },
        delta: { [stat]: a },
        added: a,
        note: `+${a} ${label} (${current + a} total) → ${pct(r.min, r.defender.maxHp)}–${pct(r.max, r.defender.maxHp)}%: a guaranteed OHKO`,
      });
    }
  }
  return result({
    percentAfter: span(last),
    note:
      most === 0
        ? `No set found: ${label} has no stat points left to add (${MAX_SP_PER_STAT} per stat, ${MAX_SP_TOTAL} total).`
        : `No set found: even +${most} ${label} only reaches ${pct(last.min, last.defender.maxHp)}–${pct(last.max, last.defender.maxHp)}% (${last.ko.text}), not a guaranteed OHKO.`,
  });
}
