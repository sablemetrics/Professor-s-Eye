import { moveFactsOf } from './moveTags';
import type {
  MoveBreakdown,
  MoveComponentKind,
  MoveInfo,
} from '../types';

/**
 * Move analysis: a move is more than its damage line. This registry decomposes any move
 * into four components — offense (how it hits), defense (how it protects/buffs the user's
 * side), accuracy (its miss chance), and secondary (the status/flinch/stat effects it can
 * add) — purely from the move's structured fields (shared/src/types.ts `MoveInfo`).
 *
 * Each effect also carries a short key (`burn`, `drain`, `stat-drop`, …) that the server's
 * SQL predicates (server/src/analysis/moveEffects.ts) match on, so the same key links a
 * single move's decomposition to the full set of meta moves that deliver the same effect.
 *
 * Note: PokeAPI records a move's stat change with a sign but not the side it applies to. In
 * practice a positive change always raises the *user's* stat (Swords Dance) and a negative
 * one always drops the *target's* (Growl), so `statStage`'s sign is used as that proxy.
 */

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const STAT_LABELS: Record<string, string> = {
  atk: 'Attack',
  def: 'Defense',
  spatk: 'Sp. Atk',
  spd: 'Sp. Def',
  spe: 'Speed',
  acc: 'Accuracy',
  eva: 'Evasion',
};

const statLabel = (m: MoveInfo) => (m.statName ? STAT_LABELS[m.statName] ?? cap(m.statName) : 'a stat');

/** Blocks damage to the user (Protect family) or its side (Wide Guard, Mat Block…): moveTags. */
const protects = (m: MoveInfo) => !!moveFactsOf(m.name)?.tags.some((t) => t === 'protect' || t === 'guard');

/** A field stored as a 0..100 percent (or null) → a 0..1 chance; null/0 means guaranteed. */
const chanceOf = (v: number | null) => (v === null || v === 0 ? 1 : Math.min(1, v / 100));

const pct = (n: number) => `${Math.round(n * 100)}%`;

export interface EffectDef {
  key: string;
  /** Short name (e.g. "Burn") — the effect's identity across the app. */
  label: string;
  component: MoveComponentKind;
  /** Does this move deliver the effect? */
  present: (m: MoveInfo) => boolean;
  /** The move's chance to deliver it, 0..1 (1 = guaranteed). */
  chance: (m: MoveInfo) => number;
  /** Full human description for this move's instance, e.g. "Burns the target (80%)". */
  describe: (m: MoveInfo) => string;
}

/** The effect registry, ordered by component (offense, defense, secondary). */
export const MOVE_EFFECTS: EffectDef[] = [
  // ── Offense: how the move hits ─────────────────────────────────────────────
  {
    key: 'damage',
    label: 'Damage',
    component: 'offense',
    present: (m) => m.power != null && m.power > 0,
    chance: () => 1,
    describe: (m) => `${cap(m.type)} damage ${m.power}`,
  },
  {
    key: 'drain',
    label: 'Life drain',
    component: 'defense',
    present: (m) => m.drain != null && m.drain > 0,
    chance: () => 1,
    describe: (m) => `drains ${m.drain}% of the damage dealt`,
  },
  {
    key: 'crit',
    label: 'Critical hit',
    component: 'offense',
    present: (m) => m.critRate != null && m.critRate > 0,
    chance: () => 1,
    describe: (m) => (m.critRate === 2 ? 'always lands a critical hit' : 'has a high critical-hit rate'),
  },
  {
    key: 'multi-hit',
    label: 'Multi-hit',
    component: 'offense',
    present: (m) => m.maxHits != null && m.maxHits > 1,
    chance: () => 1,
    describe: (m) => `hits ${m.minHits}–${m.maxHits} times`,
  },
  // ── Defense: protects or buffs the user's side ────────────────────────────
  {
    key: 'self-heal',
    label: 'Heal',
    component: 'defense',
    present: (m) => m.healing != null && m.healing > 0,
    chance: () => 1,
    describe: (m) => `restores ${m.healing}% of max HP`,
  },
  {
    key: 'ally-heal',
    label: 'Ally heal',
    component: 'defense',
    present: (m) => m.allyHeal != null && m.allyHeal > 0,
    chance: () => 1,
    describe: (m) => `heals an ally for ${m.allyHeal}% of their max HP (doubles)`,
  },
  {
    key: 'stat-raise',
    label: 'Stat raise',
    component: 'offense',
    present: (m) => m.statStage != null && m.statStage > 0,
    chance: (m) => chanceOf(m.statChance),
    describe: (m) => `raises the user's ${statLabel(m)} by ${Math.abs(m.statStage ?? 0)}`,
  },
  {
    key: 'protect',
    label: 'Protect',
    component: 'defense',
    present: protects,
    chance: () => 1,
    describe: () => 'blocks damage to the user (priority +4)',
  },
  // ── Secondary: effects applied to the target ───────────────────────────────
  {
    key: 'burn',
    label: 'Burn',
    component: 'secondary',
    present: (m) => m.ailment === 'burn',
    chance: (m) => chanceOf(m.ailmentChance),
    describe: (m) => `burns the target (${pct(chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'paralyze',
    label: 'Paralysis',
    component: 'secondary',
    present: (m) => m.ailment === 'paralyze',
    chance: (m) => chanceOf(m.ailmentChance),
    describe: (m) => `paralyzes the target (${pct(chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'poison',
    label: 'Poison',
    component: 'secondary',
    present: (m) => m.ailment === 'poison',
    chance: (m) => chanceOf(m.ailmentChance),
    describe: (m) => `poisons the target (${pct(chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'tox',
    label: 'Toxic',
    component: 'secondary',
    present: (m) => m.ailment === 'tox',
    chance: (m) => chanceOf(m.ailmentChance),
    describe: (m) => `poisons the target badly (${pct(chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'confuse',
    label: 'Confusion',
    component: 'secondary',
    present: (m) => m.ailment === 'confuse',
    chance: (m) => chanceOf(m.ailmentChance),
    describe: (m) => `confuses the target (${pct(chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'flee',
    label: 'Trap',
    component: 'secondary',
    present: (m) => m.ailment === 'flee',
    chance: (m) => chanceOf(m.ailmentChance),
    describe: (m) => `prevents the target from switching (${pct(chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'flinch',
    label: 'Flinch',
    component: 'secondary',
    present: (m) => (m.flinchChance != null && m.flinchChance > 0) || m.ailment === 'flinch',
    chance: (m) =>
      Math.max(
        m.flinchChance != null ? m.flinchChance / 100 : 0,
        m.ailment === 'flinch' ? chanceOf(m.ailmentChance) : 0,
      ),
    describe: (m) =>
      `makes the target flinch (${pct(m.flinchChance != null ? m.flinchChance / 100 : chanceOf(m.ailmentChance))})`,
  },
  {
    key: 'stat-drop',
    label: 'Stat drop',
    component: 'offense',
    present: (m) => m.statStage != null && m.statStage < 0,
    chance: (m) => chanceOf(m.statChance),
    describe: (m) => `lowers the target's ${statLabel(m)} by ${Math.abs(m.statStage ?? 0)}`,
  },
];

const byKey = new Map(MOVE_EFFECTS.map((e) => [e.key, e]));

/** Look up an effect definition by its key. */
export function effectByKey(key: string): EffectDef {
  const e = byKey.get(key);
  if (!e) throw new Error(`Unknown move effect: ${key}`);
  return e;
}

/**
 * Decompose a move into its four components. Every move gets exactly one accuracy
 * component; the rest are whatever effects its structured fields describe.
 */
export function decompose(m: MoveInfo): MoveBreakdown {
  const b: MoveBreakdown = { offense: [], defense: [], accuracy: [], secondary: [] };
  for (const e of MOVE_EFFECTS) {
    if (e.present(m)) {
      b[e.component].push({ kind: e.component, key: e.key, label: e.describe(m), chance: e.chance(m) });
    }
  }
  b.accuracy.push({
    kind: 'accuracy',
    key: 'accuracy',
    label: m.accuracy == null ? 'never misses' : `${m.accuracy}% accuracy`,
    chance: m.accuracy == null ? 1 : m.accuracy / 100,
  });
  return b;
}

/** All component kinds, in display order (offense, defense, accuracy, secondary). */
export const COMPONENT_ORDER: MoveComponentKind[] = ['offense', 'defense', 'accuracy', 'secondary'];

/** A component's human title, for headings. */
export const COMPONENT_LABELS: Record<MoveComponentKind, string> = {
  offense: 'Offense',
  defense: 'Defense',
  accuracy: 'Accuracy',
  secondary: 'Secondary effects',
};