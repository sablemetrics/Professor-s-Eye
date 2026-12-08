import type { AbilityInfo, ItemInfo, MoveInfo, PokemonUsageDetail } from '../types';
import { moveFactsOf } from './moveTags';
import { calcStat, MAX_SP_PER_STAT } from './stats';

/** What a speed-control tool does: raise Speed, lower Speed, or change who moves first. */
export type SpeedCategory = 'boost' | 'lower' | 'order';

export const SPEED_CATEGORIES: { key: SpeedCategory; label: string }[] = [
  { key: 'boost', label: 'Boost Speed' },
  { key: 'lower', label: 'Lower Speed' },
  { key: 'order', label: 'Change move order' },
];

/**
 * Speed/move-order tools that carry no statName / ailment / priority signal (field and
 * switching moves), matched by exact name as stored in the `moves` table.
 */
const MOVE_NAME_CATEGORY: Record<string, SpeedCategory> = {
  Tailwind: 'boost',
  'Trick Room': 'order',
  Quash: 'order',
  'Parting Shot': 'order',
};

/**
 * Classify a move from its structured data first — priority, the ailment it can inflict, and
 * whether it changes the Speed stat — falling back to a name list for field/switching moves.
 * `null` when the move doesn't affect Speed or move order.
 */
export function classifyMove(m: MoveInfo): SpeedCategory | null {
  if (m.priority > 0) return 'order';
  // Every stat change, not only the first (Dragon Dance, Quiver Dance raise Speed second): moveTable.ts.
  const f = moveFactsOf(m.name);
  if (f?.speedTool === 'paralyze' || f?.speedTool === 'slow' || m.ailment === 'paralyze') return 'lower';
  if ((f?.self?.spe ?? 0) > 0) return 'boost';
  const stage = m.statStage ?? 0;
  if (m.statName === 'spe' && stage > 0) return 'boost';
  if (m.statName === 'spe' && stage < 0) return 'lower';
  return MOVE_NAME_CATEGORY[m.name] ?? null;
}

/** Abilities that change Speed or move order, by name (ability data has no structured flags). */
const ABILITY_CATEGORY: Record<string, SpeedCategory> = {
  'Sand Rush': 'boost',
  'Swift Swim': 'boost',
  Prankster: 'order',
};
export function classifyAbility(a: AbilityInfo): SpeedCategory | null {
  return ABILITY_CATEGORY[a.name] ?? null;
}

/** Hold items that change Speed, by name (item data has no structured flags). */
const ITEM_CATEGORY: Record<string, SpeedCategory> = {
  'Choice Scarf': 'boost',
  'Iron Ball': 'lower',
};
export function classifyItem(i: ItemInfo): SpeedCategory | null {
  return ITEM_CATEGORY[i.name] ?? null;
}

/**
 * Max possible Speed — the "fastest" ceiling: best nature for Speed (Jolly, ×1.1) with the max
 * 32 SP in Speed. Always available from base stats; the fallback when no spread data exists.
 */
export function maxSpeed(baseSpeed: number): number {
  return calcStat('spe', baseSpeed, MAX_SP_PER_STAT, 'Jolly');
}

/**
 * Most common Speed — the archetypal build's Speed: its most common ranked spread's Speed SP
 * under its most common nature. `null` when the Pokémon has no spread data (caller falls back
 * to {@link maxSpeed}).
 */
export function commonSpeed(
  baseSpeed: number,
  detail: Pick<PokemonUsageDetail, 'spreads' | 'natures'>,
): number | null {
  const spread = detail.spreads[0];
  if (!spread) return null;
  return calcStat('spe', baseSpeed, spread.sp.spe, detail.natures[0]?.name);
}
/**
 * The Speeds a Pokémon can have at level 50, for a range where its build isn't known: from no Speed points with a
 * Speed-lowering nature (the slowest legal build, not just "uninvested") to 32 points with a Speed-raising one. `common`
 * is its most common build's Speed (null: no spread data); `scarf` where that build (or, with no data, the fastest) lands
 * holding a Choice Scarf: null for a Mega, which holds its Mega Stone.
 */
export interface SpeedRange {
  min: number;
  max: number;
  common: number | null;
  scarf: number | null;
}
export function speedRange(baseSpeed: number, common: number | null = null, mega = false): SpeedRange {
  const max = maxSpeed(baseSpeed);
  return {
    min: calcStat('spe', baseSpeed, 0, 'Brave'),
    max,
    common,
    scarf: mega ? null : Math.floor((common ?? max) * 1.5),
  };
}
/** A Mega form, by its reference (a Mega can't hold a Choice Scarf). */
export const isMegaRef = (p: { slug: string; form?: string | null }): boolean =>
  /^mega\b/i.test(p.form ?? '') || /-mega(-|$)/.test(p.slug);
/**
 * Where your exact Speed stands against a range: 'faster' than every build, 'slower' than every one, or 'contested' when
 * the range crosses it (a tie counts as contested: a coin flip).
 */
export function againstRange(yours: number, r: Pick<SpeedRange, 'min' | 'max'>): 'faster' | 'slower' | 'contested' {
  if (yours > r.max) return 'faster';
  if (yours < r.min) return 'slower';
  return 'contested';
}
